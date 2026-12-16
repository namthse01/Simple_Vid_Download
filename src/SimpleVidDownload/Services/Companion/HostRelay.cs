using System.ComponentModel;
using System.IO;
using System.IO.Pipes;
using System.Management;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace SimpleVidDownload.Services.Companion;

/// <summary>
/// Chế độ host: trình duyệt khởi chạy DCDownload.exe với stdio là kênh native messaging.
/// Host không làm gì nặng — chỉ nối named pipe tới agent nền (khởi chạy agent nếu chưa có)
/// và chép khung hai chiều. Trình duyệt giết host khi đóng, nhưng agent thì sống tiếp
/// (FR-033c), vì agent được khởi chạy ra NGOÀI job object của trình duyệt (research R6).
///
/// Tuyệt đối không ghi gì khác ra stdout — mọi byte ở đó trình duyệt đọc như một khung.
/// </summary>
public static class HostRelay
{
    private const int FirstTryMs = 300;
    private const int RetryEveryMs = 200;
    private const int GiveUpAfterMs = 5000;

    public static int Run()
    {
        try { return RunAsync().GetAwaiter().GetResult(); }
        catch (Exception ex)
        {
            HostLog("host lỗi: " + ex);
            return 1;
        }
    }

    private static async Task<int> RunAsync()
    {
        using var stdin = Console.OpenStandardInput();
        using var stdout = Console.OpenStandardOutput();

        var pipe = TryConnect(FirstTryMs);
        if (pipe is null)
        {
            StartAgent();
            var until = Environment.TickCount64 + GiveUpAfterMs;
            while (pipe is null && Environment.TickCount64 < until)
            {
                await Task.Delay(RetryEveryMs);
                pipe = TryConnect(RetryEveryMs);
            }
        }

        if (pipe is null)
        {
            HostLog("không nối được agent sau " + GiveUpAfterMs + " ms");
            // trả lời đúng cái hello đầu tiên bằng mã lỗi, để tiện ích biết mà báo người dùng
            await ReplyStartFailedAsync(stdin, stdout);
            return 1;
        }

        using (pipe)
        {
            using var cts = new CancellationTokenSource();
            var up = PumpAsync(stdin, pipe, NativeFraming.MaxReadBytes, cts.Token);    // trình duyệt → agent
            var down = PumpAsync(pipe, stdout, NativeFraming.MaxWriteBytes, cts.Token); // agent → trình duyệt
            await Task.WhenAny(up, down);
            cts.Cancel();
        }
        return 0;
    }

    /// <summary>Chép từng khung nguyên vẹn cho tới khi một đầu đóng.</summary>
    private static async Task PumpAsync(Stream from, Stream to, int maxBytes, CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var msg = await NativeFraming.ReadAsync(from, ct);
                if (msg is null) return;
                await NativeFraming.WriteAsync(to, msg, ct, maxBytes);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            if (ex is not IOException and not ObjectDisposedException) HostLog("relay: " + ex.GetType().Name + ": " + ex.Message);
        }
        catch { /* một đầu đã đóng — kết thúc */ }
    }

    /// <summary>Ghi chú lỗi của host vào logs\host.log — KHÔNG bao giờ ghi nội dung thông điệp (có cookie).</summary>
    private static void HostLog(string line)
    {
        try
        {
            File.AppendAllText(Path.Combine(AppPaths.LogDir, "host.log"),
                $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}  [{Environment.ProcessId}] {line}{Environment.NewLine}");
        }
        catch { }
    }

    private static NamedPipeClientStream? TryConnect(int timeoutMs)
    {
        var c = new NamedPipeClientStream(".", Protocol.PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
        try
        {
            c.Connect(timeoutMs);
            return c;
        }
        catch
        {
            c.Dispose();
            return null;
        }
    }

    private static async Task ReplyStartFailedAsync(Stream stdin, Stream stdout)
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var first = await NativeFraming.ReadAsync(stdin, cts.Token);
            string? reqId = null;
            if (!string.IsNullOrEmpty(first))
            {
                using var doc = JsonDocument.Parse(first);
                if (doc.RootElement.TryGetProperty("reqId", out var r)) reqId = r.ToString();
            }
            var reply = JsonSerializer.Serialize(new
            {
                reqId,
                ok = false,
                errorCode = ErrorCodes.AgentStartFailed,
                detail = "không nối được agent sau " + GiveUpAfterMs / 1000 + " s",
            });
            await NativeFraming.WriteAsync(stdout, reply);
        }
        catch { }
    }

    // ================= khởi chạy agent ra ngoài job của trình duyệt =================

    /// <summary>
    /// Trình duyệt đặt tiến trình host vào một job object; con của host mặc định chết theo job.
    /// Cách 1: CreateProcess với CREATE_BREAKAWAY_FROM_JOB (Process.Start không đặt được cờ này).
    /// Cách 2 (job không cho breakaway → ERROR_ACCESS_DENIED): nhờ WMI tạo tiến trình — con
    /// của WmiPrvSE, nằm ngoài hẳn cây tiến trình trình duyệt.
    /// </summary>
    private static void StartAgent()
    {
        var exe = Environment.ProcessPath;
        if (string.IsNullOrEmpty(exe)) return;
        var cmd = $"\"{exe}\" --agent";
        var dir = Path.GetDirectoryName(exe);

        try
        {
            if (CreateDetached(cmd, dir)) return;
        }
        catch (Win32Exception ex) { HostLog("CreateProcess breakaway lỗi " + ex.NativeErrorCode + " — thử WMI"); }

        try
        {
            using var cls = new ManagementClass("Win32_Process");
            using var startup = new ManagementClass("Win32_ProcessStartup").CreateInstance();
            startup["ShowWindow"] = (ushort)0;   // SW_HIDE
            using var inParams = cls.GetMethodParameters("Create");
            inParams["CommandLine"] = cmd;
            inParams["CurrentDirectory"] = dir;
            inParams["ProcessStartupInformation"] = startup;
            using var outParams = cls.InvokeMethod("Create", inParams, null);
            HostLog("khởi chạy agent qua WMI, ReturnValue=" + outParams?["ReturnValue"]);
        }
        catch (Exception ex) { HostLog("WMI lỗi: " + ex.Message); /* RunAsync sẽ trả AGENT_START_FAILED */ }
    }

    private const uint CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
    private const uint DETACHED_PROCESS = 0x00000008;
    private const uint CREATE_NO_WINDOW = 0x08000000;
    private const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;

    private static bool CreateDetached(string commandLine, string? workDir)
    {
        var si = new STARTUPINFO { cb = Marshal.SizeOf<STARTUPINFO>() };
        // bInheritHandles = false: agent KHÔNG được giữ stdio của host, kẻo trình duyệt
        // tưởng host còn sống chừng nào agent còn chạy.
        // CreateProcessW được phép sửa bộ đệm dòng lệnh -> phải là bộ đệm ghi được, không phải string
        bool ok = CreateProcessW(null, new System.Text.StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, false,
            CREATE_BREAKAWAY_FROM_JOB | DETACHED_PROCESS | CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP,
            IntPtr.Zero, workDir, ref si, out var pi);
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
        CloseHandle(pi.hProcess);
        CloseHandle(pi.hThread);
        return true;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string? lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(string? app, System.Text.StringBuilder cmd, IntPtr procAttr, IntPtr threadAttr,
        bool inherit, uint flags, IntPtr env, string? cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr h);
}
