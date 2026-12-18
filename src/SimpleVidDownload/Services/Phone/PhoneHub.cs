using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Threading;

namespace SimpleVidDownload.Services.Phone;

/// <summary>
/// Các phiên gửi của tiến trình này. Cửa sổ chính, agent và --send cùng đi qua đây (research R13):
///  - ứng dụng / --send: cửa sổ gửi chạy trên luồng giao diện của App;
///  - agent: không có App → một luồng STA "PhoneUi" (Dispatcher.Run) dùng chung cho mọi phiên.
///    Phiên của agent chạy NGẦM (không cửa sổ): tiện ích tự hiện mã QR (phone.state); cửa sổ chỉ mở
///    khi tiện ích xin (phone.window — Wi-Fi tạm, USB, Giữ lại...).
/// Lo luôn tự dừng sau 15 phút rảnh (FR-011), chống ngủ khi điện thoại đang tải (FR-015) và
/// logs\phone.log (chỉ số lượng, dung lượng, lỗi — không mã, SSID, mật khẩu: FR-025).
/// </summary>
public static class PhoneHub
{
    private static readonly TimeSpan IdleEnd = TimeSpan.FromMinutes(15);

    private static readonly object Lock = new();
    private static readonly Dictionary<PhoneSession, SendWindow?> Windows = [];   // null = phiên ngầm
    private static Dispatcher? _agentUi;
    private static DispatcherTimer? _idleTimer;
    private static DispatcherTimer? _awakeTimer;
    private static bool _awake;

    /// <summary>Phiên vừa kết thúc (agent phát phone.ended).</summary>
    public static event Action<PhoneSession>? SessionEnded;

    /// <summary>--print-url (chỉ bản Debug): in URL trang ra stdout khi phiên đầu tiên mở.</summary>
    public static bool PrintUrl { get; set; }

    public static List<PhoneSession> ActiveSessions
    {
        get { lock (Lock) return Windows.Keys.ToList(); }
    }

    public static bool HasOpenSessions
    {
        get { lock (Lock) return Windows.Count > 0; }
    }

    /// <summary>Luồng giao diện: của App nếu có, không thì luồng PhoneUi riêng (agent).</summary>
    public static Dispatcher Ui
    {
        get
        {
            var app = Application.Current?.Dispatcher;
            if (app is not null) return app;
            lock (Lock)
            {
                if (_agentUi is not null) return _agentUi;
                using var ready = new ManualResetEventSlim();
                Dispatcher? d = null;
                var th = new Thread(() =>
                {
                    d = Dispatcher.CurrentDispatcher;
                    ready.Set();
                    Dispatcher.Run();
                }) { Name = "PhoneUi", IsBackground = true };
                th.SetApartmentState(ApartmentState.STA);
                th.Start();
                ready.Wait();
                _agentUi = d!;
                return _agentUi;
            }
        }
    }

    /// <summary>Phiên đang mở của tiến trình (agent thêm mục vào đây thay vì mở cửa sổ mới).</summary>
    public static PhoneSession? OpenSession(SessionOrigin origin)
    {
        lock (Lock) return Windows.Keys.LastOrDefault(s => s.Origin == origin && s.State != SessionState.Ended);
    }

    public static PhoneSession? Find(string sessionId)
    {
        lock (Lock) return Windows.Keys.FirstOrDefault(s => s.Id == sessionId);
    }

    /// <summary>
    /// Mở phiên mới: máy chủ nghe cổng, chọn mạng, fill() thêm mục, rồi hiện cửa sổ gửi (mã QR ngay).
    /// Chạy trên luồng giao diện; trả phiên khi cửa sổ đã hiện.
    /// </summary>
    public static Task<PhoneSession> OpenAsync(SessionOrigin origin, Action<PhoneSession> fill, bool topmost = false,
                                               bool window = true)
    {
        return Ui.InvokeAsync(() =>
        {
            var s = new PhoneSession { Origin = origin };
            s.EnsureTempDir();
            s.ItemReady += item => _ = MediaCompat.AnalyzeAsync(s, item);
            s.Network = LanPicker.Candidates().FirstOrDefault();

            var server = new PhoneServer(s);
            s.Server = server;
            if (server.Start())
            {
                s.Port = server.Port;
                s.SetState(SessionState.Sharing);
            }
            else
            {
                s.SetState(SessionState.Failed);
                Log($"phiên {s.Id}: không mở được cổng {PhoneServer.FirstPort}-{PhoneServer.LastPort}");
            }

            fill(s);

            var win = window ? new SendWindow(s, topmost) : null;
            lock (Lock) Windows[s] = win;
            s.Ended += OnEnded;
            win?.Show();
            EnsureTimers();

            int n;
            long bytes;
            lock (s.Sync) { n = s.Items.Count; bytes = s.Items.Sum(i => i.Size); }
            Log($"mở phiên {s.Id} ({origin}): {n} mục, {bytes / 1048576.0:0.0} MB, cổng {s.Port}, mạng {s.Network?.Kind.ToString() ?? "không có"}");

            if (PrintUrl && s.Url.Length > 0)
            {
                Console.Out.WriteLine(s.Url);
                Console.Out.Flush();
            }
            return s;
        }).Task;
    }

    /// <summary>Thêm mục vào phiên đang mở (trên luồng giao diện) rồi đưa cửa sổ lên trên.</summary>
    public static Task AddAsync(PhoneSession s, Action<PhoneSession> fill, bool bringToFront = true)
    {
        return Ui.InvokeAsync(() =>
        {
            fill(s);
            SendWindow? win;
            lock (Lock) Windows.TryGetValue(s, out win);
            if (bringToFront) win?.BringToFront();
        }).Task;
    }

    /// <summary>Phiên ngầm → mở cửa sổ gửi đầy đủ (phone.window); đã có cửa sổ thì đưa lên trên.</summary>
    public static Task ShowWindowAsync(PhoneSession s)
    {
        return Ui.InvokeAsync(() =>
        {
            if (s.State == SessionState.Ended) return;
            SendWindow? win;
            lock (Lock)
            {
                if (!Windows.TryGetValue(s, out win)) return;
                if (win is null) Windows[s] = win = new SendWindow(s, topmost: true);
            }
            if (win.IsVisible) win.BringToFront();
            else win.Show();
        }).Task;
    }

    /// <summary>Kết thúc phiên (phone.close): có cửa sổ thì đóng cửa sổ, không thì kết thúc thẳng.</summary>
    public static Task CloseAsync(PhoneSession s)
    {
        return Ui.InvokeAsync(() =>
        {
            SendWindow? win;
            lock (Lock) Windows.TryGetValue(s, out win);
            if (win is not null) win.Close();   // OnClosed → s.End()
            else s.End();
        }).Task;
    }

    /// <summary>Đổi ngôn ngữ: vẽ lại chữ của mọi cửa sổ gửi đang mở.</summary>
    public static void ApplyTexts()
    {
        List<SendWindow> wins;
        lock (Lock) wins = Windows.Values.OfType<SendWindow>().ToList();
        foreach (var w in wins) w.Dispatcher.BeginInvoke(w.ApplyTexts);
    }

    private static void OnEnded(PhoneSession s)
    {
        lock (Lock) Windows.Remove(s);
        int n, got, phones;
        long bytes;
        List<PhoneItem> items;
        lock (s.Sync)
        {
            items = s.Items.ToList();
            n = items.Count;
            bytes = items.Sum(i => i.Size);
            phones = s.Receivers.Count;
        }
        got = items.Count(s.ReceivedByAnyone);
        Log($"đóng phiên {s.Id}: {n} mục, {bytes / 1048576.0:0.0} MB, {phones} máy đã vào, {got} mục đã được nhận đủ");
        try { SessionEnded?.Invoke(s); } catch { }
        UpdateAwake();
    }

    // ================= tự dừng + chống ngủ =================

    private static void EnsureTimers()
    {
        if (_idleTimer is not null) return;
        _idleTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(30) };
        _idleTimer.Tick += (_, _) => IdleCheck();
        _idleTimer.Start();
        _awakeTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _awakeTimer.Tick += (_, _) => UpdateAwake();
        _awakeTimer.Start();
    }

    /// <summary>
    /// FR-011: phiên đang chia sẻ mà không có kết nối mở, không còn mục đang chuẩn bị, và 15 phút
    /// không có hoạt động → đóng cửa sổ (đóng cửa sổ là kết thúc phiên).
    /// </summary>
    private static void IdleCheck()
    {
        List<(PhoneSession s, SendWindow? w)> idle = [];
        lock (Lock)
        {
            foreach (var (s, w) in Windows)
            {
                if (s.State != SessionState.Sharing) continue;
                if ((s.Server?.OpenConnections ?? 0) > 0 || s.AnyBusyItems) { s.Touch(); continue; }
                if (Environment.TickCount64 - s.LastActivity >= IdleEnd.TotalMilliseconds) idle.Add((s, w));
            }
        }
        foreach (var (s, w) in idle)
        {
            Log($"phiên {s.Id}: 15 phút không có điện thoại nào — tự dừng");
            if (w is not null) w.Close();
            else s.End();
        }
    }

    [Flags]
    private enum ExecutionState : uint
    {
        Continuous = 0x80000000,
        SystemRequired = 0x00000001,
    }

    [DllImport("kernel32.dll")]
    private static extern ExecutionState SetThreadExecutionState(ExecutionState flags);

    /// <summary>FR-015: còn điện thoại đang tải dở thì máy không được ngủ. Gọi trên luồng giao diện.</summary>
    private static void UpdateAwake()
    {
        bool need = ActiveSessions.Any(s => s.AnyOpenConnections);
        if (need == _awake) return;
        _awake = need;
        SetThreadExecutionState(need
            ? ExecutionState.Continuous | ExecutionState.SystemRequired
            : ExecutionState.Continuous);
    }

    // ================= log =================

    private static readonly object LogLock = new();
    private static string LogPath => Path.Combine(AppPaths.LogDir, "phone.log");

    /// <summary>logs\phone.log — KHÔNG ghi mã bí mật, URL, SSID, mật khẩu (FR-025).</summary>
    public static void Log(string line)
    {
        lock (LogLock)
        {
            try
            {
                var fi = new FileInfo(LogPath);
                if (fi.Exists && fi.Length > 1024 * 1024) File.Move(LogPath, LogPath + ".old", overwrite: true);
                File.AppendAllText(LogPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  [{Environment.ProcessId}] {line}{Environment.NewLine}",
                    new UTF8Encoding(false));
            }
            catch { }
        }
    }
}
