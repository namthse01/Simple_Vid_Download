using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Microsoft.Win32;
using SimpleVidDownload.Services;

namespace SimpleVidDownload;

public partial class MainWindow : Window
{
    private readonly Settings _settings;
    private YtDlpRunner? _runner;
    private readonly StringBuilder _log = new();

    /// <summary>Link vừa bắt từ trình duyệt nhúng, kèm header của phiên đó.</summary>
    private CapturedLink? _captured;
    /// <summary>Stream tiếng đi cặp với _captured (Facebook tách hình/tiếng) — null nếu không có.</summary>
    private CapturedLink? _capturedAudio;
    /// <summary>Tiêu đề trang lúc bắt link — dùng làm tên file, vì link stream không mang tên.</summary>
    private string _capturedTitle = "";

    /// <summary>Đang ghép hình + tiếng bằng ffmpeg (vài giây, không hủy được).</summary>
    private bool _merging;

    /// <summary>File vừa tải xong — cho nút "Mở video". Rỗng nghĩa là chưa có gì để mở.</summary>
    private string _lastSavedPath = "";

    /// <summary>Cho phép hủy khâu nâng cấp AI (khâu này có thể chạy rất lâu).</summary>
    private CancellationTokenSource? _upscaleCts;

    /// <summary>Link vừa tải hỏng — để nút cứu cánh mở thẳng trang đó.</summary>
    private string _rescueUrl = "";

    /// <summary>Quyết định sau khi dò nguồn: có cần chạy AI sau khi tải xong không, và lên bao nhiêu.</summary>
    private bool _pendingUpscale;
    private int _pendingUpscaleTarget;

    private static readonly SolidColorBrush GoBrush = new((Color)ColorConverter.ConvertFromString("#A6E3A1"));
    private static readonly SolidColorBrush BadBrush = new((Color)ColorConverter.ConvertFromString("#F38BA8"));

    public MainWindow()
    {
        InitializeComponent();

        _settings = Settings.Load();
        TxtFolder.Text = !string.IsNullOrEmpty(_settings.Folder) && Directory.Exists(_settings.Folder)
            ? _settings.Folder
            : Settings.DefaultFolder;
        if (_settings.Quality >= 0 && _settings.Quality < CboQuality.Items.Count)
            CboQuality.SelectedIndex = _settings.Quality;

        Loc.Current = _settings.Language == "en" ? Lang.En : Lang.Vi;
        ApplyTexts();

        Loaded += (_, _) =>
        {
            if (!AppPaths.EngineReady)
            {
                MessageBox.Show(
                    string.Format(Loc.T("msgNoEngine"), AppPaths.EngineDir),
                    Loc.T("appName"), MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }
            TryFillFromClipboard();
            TxtUrl.Focus();
            _ = InitUpscaleAsync();
            _ = CheckEngineAgeAsync();
            GrowToFit();   // máy cỡ chữ/DPI khác có thể cần cao hơn — nới ra chứ đừng cắt chữ
        };

        Closing += (_, _) =>
        {
            SaveSettings();
            _runner?.Cancel();
        };
    }

    // ================= tiện ích =================

    private void SaveSettings()
    {
        _settings.Folder = TxtFolder.Text.Trim();
        _settings.Quality = CboQuality.SelectedIndex;
        _settings.Language = Loc.Current == Lang.En ? "en" : "vi";
        _settings.Upscale = ChkUpscale.IsChecked == true;
        _settings.UpscaleTarget = CboUpscale.SelectedIndex;
        _settings.Save();
    }

    // ================= nâng cấp bằng AI =================

    /// <summary>
    /// Chỉ bật ô tick khi GPU thật sự chạy được. Cách chắc ăn nhất là nâng thử một ảnh 64x64:
    /// có Vulkan chưa chắc đã chạy nổi (driver cũ, GPU quá yếu).
    /// </summary>
    private async Task InitUpscaleAsync()
    {
        if (!Upscaler.ToolAvailable)
        {
            ChkUpscale.IsEnabled = false;
            CboUpscale.IsEnabled = false;
            ChkUpscale.ToolTip = Loc.T("upscaleNoTool");
            return;
        }

        ChkUpscale.ToolTip = Loc.T("upscaleCheck");
        bool ok = await Upscaler.ProbeGpuAsync();

        ChkUpscale.IsEnabled = ok;
        CboUpscale.IsEnabled = ok;
        ChkUpscale.ToolTip = ok ? Loc.T("upscaleTip") : Loc.T("upscaleNoGpu");
        CboUpscale.ToolTip = ChkUpscale.ToolTip;

        if (ok)
        {
            if (_settings.UpscaleTarget >= 0 && _settings.UpscaleTarget < CboUpscale.Items.Count)
                CboUpscale.SelectedIndex = _settings.UpscaleTarget;
            ChkUpscale.IsChecked = _settings.Upscale;
        }
    }

    private static string FormatEta(TimeSpan t) =>
        t.TotalHours >= 1 ? $"{(int)t.TotalHours}h{t.Minutes:D2}"
        : t.TotalMinutes >= 1 ? $"{(int)t.TotalMinutes} phút"
        : $"{Math.Max(1, (int)t.TotalSeconds)} giây";

    private async Task RunUpscaleAsync(string path, int target)
    {
        var info = await Upscaler.ProbeVideoAsync(path);
        if (info is not null && info.Height >= target)
        {
            SetStatus(Loc.T("upSkip"));
            return;
        }

        SetBusy(true);
        Pb.IsIndeterminate = false;
        Pb.Value = 0;
        _upscaleCts = new CancellationTokenSource();

        var reporter = new Progress<UpscaleProgress>(p =>
        {
            Pb.Value = p.Percent;
            SetStatus(p.Stage switch
            {
                "split" => Loc.T("upSplit"),
                "join" => Loc.T("upJoin"),
                _ => string.Format(Loc.T("upBusy"),
                        p.Percent.ToString("0"),
                        p.Eta.HasValue ? FormatEta(p.Eta.Value) : "?")
            });
        });

        string? outPath = null;
        try { outPath = await Upscaler.UpscaleAsync(path, target, reporter, _upscaleCts.Token); }
        catch { }

        bool cancelled = _upscaleCts.IsCancellationRequested;
        _upscaleCts.Dispose();
        _upscaleCts = null;
        SetBusy(false);

        if (outPath is not null && File.Exists(outPath))
        {
            Pb.Value = 100;
            _lastSavedPath = outPath;      // nút "Mở video" trỏ sang bản đã nâng
            BtnOpenVideo.IsEnabled = true;
            SetStatus(Loc.T("upDone") + Path.GetFileName(outPath));
        }
        else
        {
            SetStatus(cancelled ? Loc.T("cancelled") : Loc.T("upFail"));
        }
    }

    // ================= ngôn ngữ =================

    private void BtnLang_Click(object sender, RoutedEventArgs e)
    {
        var tag = (sender as Button)?.Tag?.ToString();
        Loc.Current = tag == "en" ? Lang.En : Lang.Vi;
        ApplyTexts();
        SaveSettings();
    }

    /// <summary>Đổi toàn bộ chữ trên cửa sổ sang ngôn ngữ đang chọn.</summary>
    private void ApplyTexts()
    {
        Title = Loc.T("title");
        LblAppName.Text = Loc.T("appName");
        LblTagline.Text = Loc.T("tagline");

        BtnUpdate.Content = Loc.T("update");
        BtnUpdate.ToolTip = Loc.T("updateTip");

        LblLink.Text = Loc.T("lblLink");
        LblUrlHint.Text = Loc.T("urlHint");
        BtnPaste.Content = Loc.T("paste");

        LblQuality.Text = Loc.T("lblQuality");
        CboQuality.ToolTip = Loc.T("qualityTip");
        var keep = CboQuality.SelectedIndex;
        for (int i = 0; i < CboQuality.Items.Count; i++)
            ((ComboBoxItem)CboQuality.Items[i]!).Content = Loc.T("q" + i);
        CboQuality.SelectedIndex = keep;

        ChkPlaylist.Content = Loc.T("playlist");
        ChkPlaylist.ToolTip = Loc.T("playlistTip");
        ChkCookie.Content = Loc.T("cookie");
        ChkCookie.ToolTip = Loc.T("cookieTip");

        LblUpscale.Text = Loc.T("lblUpscale");
        ChkUpscale.Content = Loc.T("upscale");
        var keepU = CboUpscale.SelectedIndex;
        for (int i = 0; i < CboUpscale.Items.Count; i++)
            ((ComboBoxItem)CboUpscale.Items[i]!).Content = Loc.T("u" + i);
        CboUpscale.SelectedIndex = keepU;
        // tooltip do InitUpscaleAsync đặt (tùy GPU có chạy được không), chỉ dịch lại khi đã biết
        if (Upscaler.GpuOk.HasValue)
        {
            ChkUpscale.ToolTip = Upscaler.GpuOk.Value ? Loc.T("upscaleTip") : Loc.T("upscaleNoGpu");
            CboUpscale.ToolTip = ChkUpscale.ToolTip;
        }

        LblFolder.Text = Loc.T("lblFolder");
        BtnFolder.Content = Loc.T("browse");
        BtnOpen.Content = Loc.T("openFolder");

        if (_runner is not { IsRunning: true }) BtnDownload.Content = Loc.T("download");
        BtnCapture.Content = Loc.T("capture");
        BtnCapture.ToolTip = Loc.T("captureTip");

        BtnRescue.Content = Loc.T("rescueBtn");
        BtnOpenVideo.Content = Loc.T("openVideo");
        BtnOpenVideo.ToolTip = Loc.T("openVideoTip");

        LblLogHeader.Text = Loc.T("logHeader");
        BtnLog.Content = Loc.T("logOpen");
        BtnLog.ToolTip = Loc.T("logOpenTip");
        LblLogHint.Text = Loc.T("logHint");

        if (!_statusDirty) LblStatus.Text = Loc.T("ready");

        // nút ngôn ngữ đang chọn thì tô sáng
        var on = (SolidColorBrush)FindResource("Accent");
        var off = (SolidColorBrush)FindResource("Line");
        var onInk = (SolidColorBrush)FindResource("Ink");
        var offText = (SolidColorBrush)FindResource("Text");
        bool vi = Loc.Current == Lang.Vi;
        BtnVi.Background = vi ? on : off;
        BtnVi.Foreground = vi ? onInk : offText;
        BtnEn.Background = vi ? off : on;
        BtnEn.Foreground = vi ? offText : onInk;
    }

    /// <summary>Đã có thông báo trạng thái riêng thì đừng ghi đè bằng câu "sẵn sàng".</summary>
    private bool _statusDirty;

    private void TryFillFromClipboard()
    {
        try
        {
            var clip = Clipboard.GetText()?.Trim();
            if (!string.IsNullOrEmpty(clip) && clip.StartsWith("http") && !clip.Contains(' '))
                TxtUrl.Text = clip;
        }
        catch { }
    }

    /// <summary>Số dòng cuối hiện ở cửa sổ chính — vừa đủ liếc, không cần cuộn.</summary>
    private const int PreviewLines = 3;

    private void AppendLog(string line)
    {
        _log.AppendLine(line);
        if (_log.Length > 40000) _log.Remove(0, _log.Length - 40000);
        TxtLog.Text = LastLines(_log.ToString(), PreviewLines);
    }

    /// <summary>Lấy vài dòng cuối, bỏ dòng trống, để ô xem nhanh luôn vừa khít.</summary>
    private static string LastLines(string text, int n)
    {
        // dung ma ky tu thay cho ky tu thoat cho chac an
        var lines = text.Split((char)10);
        var keep = new List<string>();
        for (int i = lines.Length - 1; i >= 0 && keep.Count < n; i--)
        {
            var l = lines[i].TrimEnd((char)13);
            if (l.Trim().Length > 0) keep.Insert(0, l);
        }
        return string.Join(Environment.NewLine, keep);
    }

    private string SelectedBrowser =>
        (CboBrowser.SelectedItem as ComboBoxItem)?.Content?.ToString() ?? "edge";

    private void SetBusy(bool busy)
    {
        BtnDownload.Content = busy ? Loc.T("cancel") : Loc.T("download");
        BtnDownload.Background = busy ? BadBrush : GoBrush;
        BtnCapture.IsEnabled = !busy;
        BtnUpdate.IsEnabled = !busy;
    }

    // ================= các nút =================

    private void BtnPaste_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var t = Clipboard.GetText();
            if (!string.IsNullOrWhiteSpace(t)) TxtUrl.Text = t.Trim();
        }
        catch { }
    }

    private void TxtUrl_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Return) BtnDownload_Click(sender, e);
    }

    private void BtnFolder_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFolderDialog { Title = "Chọn thư mục lưu video" };
        if (Directory.Exists(TxtFolder.Text)) dlg.InitialDirectory = TxtFolder.Text;
        if (dlg.ShowDialog() == true)
        {
            TxtFolder.Text = dlg.FolderName;
            SaveSettings();
        }
    }

    private void BtnOpen_Click(object sender, RoutedEventArgs e)
    {
        var f = TxtFolder.Text.Trim();
        if (Directory.Exists(f))
            Process.Start(new ProcessStartInfo("explorer.exe", f) { UseShellExecute = true });
    }

    private void BtnOpenVideo_Click(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrEmpty(_lastSavedPath)) return;

        if (!File.Exists(_lastSavedPath))
        {
            BtnOpenVideo.IsEnabled = false;
            MessageBox.Show(string.Format(Loc.T("msgFileGone"), _lastSavedPath),
                Loc.T("appName"), MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        // UseShellExecute = mở bằng trình phát mặc định của máy
        Process.Start(new ProcessStartInfo(_lastSavedPath) { UseShellExecute = true });
    }

    private void BtnLog_Click(object sender, RoutedEventArgs e)
    {
        new LogWindow(_log.ToString()) { Owner = this }.ShowDialog();
    }

    private void BtnCapture_Click(object sender, RoutedEventArgs e) => OpenCapture(TxtUrl.Text.Trim());

    /// <summary>Nút trên bảng cứu cánh: mở thẳng trang vừa tải hỏng.</summary>
    private void BtnRescue_Click(object sender, RoutedEventArgs e)
    {
        HideRescue();
        OpenCapture(string.IsNullOrEmpty(_rescueUrl) ? TxtUrl.Text.Trim() : _rescueUrl);
    }

    private void OpenCapture(string seedUrl)
    {
        var win = new CaptureWindow(seedUrl) { Owner = this };
        win.ShowDialog();

        if (win.Chosen != null)
        {
            _captured = win.Chosen;
            _capturedAudio = win.ChosenAudio;
            _capturedTitle = MediaSniffer.SafeFileName(win.PageTitle);
            // tiêu đề chỉ là tên trang ("Facebook") thì gắn thêm mã video, kẻo story nào cũng thành Facebook.mp4
            var vid = MediaSniffer.VideoId(win.Chosen.Url);
            if (vid.Length > 0 && _capturedTitle.Length < 16)
                _capturedTitle = (_capturedTitle + " " + vid).Trim();
            TxtUrl.Text = win.Chosen.Url;
            SetStatus(Loc.T("gotLink"));
        }
    }

    // ================= bảng cứu cánh khi tải lỗi =================

    /// <summary>Chiều cao tối thiểu lúc bình thường — đo thực tế: dưới mức này là cắt mất chữ.</summary>
    private const double MinNormalHeight = 470;

    /// <summary>Chiều cao cửa sổ trước khi phình ra vì bảng cứu cánh, để còn trả lại.</summary>
    private double _heightBeforeRescue;

    private void HideRescue()
    {
        PanelRescue.Visibility = Visibility.Collapsed;
        if (_heightBeforeRescue > 0 && WindowState == WindowState.Normal)
        {
            MinHeight = MinNormalHeight;        // nới trần trước, không thì Height bị chặn lại
            Height = _heightBeforeRescue;
            _heightBeforeRescue = 0;
        }
    }

    /// <summary>
    /// Nội dung cao hơn khung nhìn thì nới cửa sổ ra cho vừa, chứ không hiện thanh cuộn —
    /// thanh cuộn ở màn hình chính trông rất chướng.
    /// </summary>
    /// <param name="remember">Có nhớ chiều cao cũ để lát nữa thu lại không (chỉ bảng cứu cánh cần).</param>
    private void GrowToFit(bool remember = false)
    {
        if (WindowState != WindowState.Normal) return;

        // đợi WPF bố trí lại xong mới đo được phần thiếu
        Dispatcher.BeginInvoke(new Action(() =>
        {
            Scroller.UpdateLayout();
            double thieu = Scroller.ExtentHeight - Scroller.ViewportHeight;
            if (thieu <= 0.5) return;

            if (remember && _heightBeforeRescue <= 0) _heightBeforeRescue = Height;

            var man = SystemParameters.WorkArea;
            Height = Math.Min(Height + thieu + 2, man.Height);
            if (Top + Height > man.Bottom) Top = Math.Max(man.Top, man.Bottom - Height);

            // chặn luôn chiều cao tối thiểu, kẻo kéo nhỏ lại là bảng cứu cánh bị cắt cụt
            if (remember) MinHeight = Math.Min(Height, man.Height);
        }), System.Windows.Threading.DispatcherPriority.Loaded);
    }

    /// <summary>
    /// Hiện bảng vàng kèm nút to. Lỗi kiểu "trang không hỗ trợ" thì nói thẳng là chế độ bắt video
    /// sẽ giải quyết được; lỗi khác thì gợi ý thử cách đó.
    /// </summary>
    /// <param name="fragment">File tải về chỉ là mảnh rời (chộp nhầm link khúc byte) — lời khuyên khác hẳn.</param>
    private void ShowRescue(string url, string stdErr, bool fragment = false)
    {
        _rescueUrl = url;
        bool notSupported = LooksUnsupported(stdErr);
        var variant = fragment ? "3" : notSupported ? "" : "2";
        LblRescueTitle.Text = Loc.T("rescueTitle" + variant);
        LblRescueBody.Text = Loc.T("rescueBody" + variant);
        PanelRescue.Visibility = Visibility.Visible;
        GrowToFit(remember: true);
    }

    /// <summary>Lỗi do yt-dlp không đọc được trang, chứ không phải mạng má gì.</summary>
    private static bool LooksUnsupported(string err) =>
        err.Contains("Unsupported URL", StringComparison.OrdinalIgnoreCase)
        || err.Contains("Unable to extract", StringComparison.OrdinalIgnoreCase)
        || err.Contains("No video formats", StringComparison.OrdinalIgnoreCase)
        || err.Contains("no suitable formats", StringComparison.OrdinalIgnoreCase)
        || err.Contains("There's no video", StringComparison.OrdinalIgnoreCase);

    private void SetStatus(string text)
    {
        LblStatus.Text = text;
        _statusDirty = true;
    }

    private async void BtnUpdate_Click(object sender, RoutedEventArgs e)
    {
        if (_runner is { IsRunning: true }) return;
        await RunAsync(["-U"], Loc.T("updating"));
    }

    /// <summary>
    /// Mở app là ngó tuổi engine một cái. Quá <see cref="EngineVersion.StaleDays"/> ngày thì hỏi
    /// một câu rồi tự chạy -U nếu người dùng đồng ý — đây là thứ cứu được hầu hết ca "tự nhiên
    /// không tải được trang nào". Không tự ý cập nhật ngầm: đó là một lần tải ~25 MB, phải hỏi.
    /// </summary>
    private async Task CheckEngineAgeAsync()
    {
        var info = await EngineVersion.ReadAsync();
        if (info is null || !info.Stale) return;
        if (_runner is { IsRunning: true }) return;   // đang tải dở thì để lần mở sau

        // đã hỏi tuần này rồi -> chỉ nhắc nhẹ ở dòng trạng thái, không chặn đường
        if (NaggedRecently())
        {
            SetStatus(string.Format(Loc.T("engineOldSt"), info.AgeDays));
            return;
        }

        var answer = MessageBox.Show(
            string.Format(Loc.T("engineOld"), info.Version, info.AgeDays),
            Loc.T("appName"), MessageBoxButton.YesNo, MessageBoxImage.Warning);

        _settings.LastEngineNag = DateTime.Today.ToString("yyyy-MM-dd");
        _settings.Save();

        if (answer == MessageBoxResult.Yes)
            await RunAsync(["-U"], Loc.T("updating"));
        else
            SetStatus(string.Format(Loc.T("engineOldSt"), info.AgeDays));
    }

    private bool NaggedRecently() =>
        DateTime.TryParseExact(_settings.LastEngineNag, "yyyy-MM-dd",
            System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.None, out var last)
        && (DateTime.Today - last).TotalDays < 7;

    private async void BtnDownload_Click(object sender, RoutedEventArgs e)
    {
        // đang nâng cấp AI -> nút này là nút Hủy
        if (_upscaleCts is { IsCancellationRequested: false })
        {
            _upscaleCts.Cancel();
            SetStatus(Loc.T("cancelling"));
            return;
        }

        // đang tải -> nút này là nút Hủy
        if (_runner is { IsRunning: true })
        {
            _runner.Cancel();
            SetStatus(Loc.T("cancelling"));
            return;
        }

        // đang ghép hình + tiếng (vài giây) -> không nhận lệnh mới
        if (_merging) return;

        var url = TxtUrl.Text.Trim();
        if (string.IsNullOrEmpty(url) || !url.StartsWith("http"))
        {
            MessageBox.Show(Loc.T("msgNeedUrl"), Loc.T("appName"),
                MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        // Link nhúng (Blogger...) yt-dlp không đọc được -> mở player lấy link thật trước
        if (MediaSniffer.IsEmbedPage(url))
        {
            SetStatus(Loc.T("embedBusy"));
            var resolver = new ResolveWindow(url) { Owner = this };
            resolver.ShowDialog();

            if (resolver.Result is null)
            {
                SetStatus(Loc.T("embedFail"));
                MessageBox.Show(Loc.T("msgEmbedFail"), Loc.T("appName"),
                    MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            _captured = resolver.Result;
            _capturedAudio = null;
            if (string.IsNullOrEmpty(_capturedTitle))
                _capturedTitle = "video_" + DateTime.Now.ToString("yyyyMMdd_HHmmss");
            url = _captured.Url;
            TxtUrl.Text = url;
            SetStatus(Loc.T("embedOk"));
        }

        var folder = TxtFolder.Text.Trim();
        if (string.IsNullOrEmpty(folder)) folder = Settings.DefaultFolder;
        Directory.CreateDirectory(folder);
        TxtFolder.Text = folder;
        SaveSettings();

        // Bật nâng cấp AI thì dò nguồn TRƯỚC: nếu nguồn vốn đã có sẵn độ phân giải đích thì
        // tải thẳng bản gốc — vừa nhanh vừa nét thật, hơn hẳn bản AI dựng lại.
        _pendingUpscale = false;
        _pendingUpscaleTarget = 0;
        int? overrideHeight = null;

        bool wantUpscale = ChkUpscale.IsEnabled && ChkUpscale.IsChecked == true
                           && CboQuality.SelectedIndex != 5;   // chế độ MP3 thì không nâng gì cả
        if (wantUpscale)
        {
            int[] targets = [1080, 1440, 2160];
            int target = targets[Math.Clamp(CboUpscale.SelectedIndex, 0, targets.Length - 1)];

            SetStatus(Loc.T("probing"));
            BtnDownload.IsEnabled = false;
            int maxH = await YtDlpRunner.ProbeMaxHeightAsync(
                url, ChkCookie.IsChecked == true, SelectedBrowser, _captured);
            BtnDownload.IsEnabled = true;

            if (maxH >= target)
            {
                overrideHeight = target;                       // có sẵn -> lấy thẳng
                SetStatus(string.Format(Loc.T("srcHasIt"), target));
            }
            else
            {
                // không đủ (hoặc không dò được) -> tải bản tốt nhất rồi nâng
                _pendingUpscale = true;
                _pendingUpscaleTarget = target;
                if (maxH > 0) SetStatus(string.Format(Loc.T("srcNeedsAi"), maxH, target));
            }
        }

        bool fromCapture = _captured != null && _captured.Url == url;
        var titleForFile = fromCapture ? _capturedTitle : "";
        var captured = _captured;

        if (fromCapture && _capturedAudio != null)
        {
            // Facebook tách hình và tiếng thành hai stream: tải cả hai rồi ghép lại
            if (CboQuality.SelectedIndex != 5)
            {
                await DownloadSplitAsync(url, _capturedAudio, folder, titleForFile);
                return;
            }
            // chỉ lấy MP3 thì tải thẳng stream tiếng, khỏi động vào phần hình
            captured = _capturedAudio;
            url = captured.Url;
        }

        var args = YtDlpRunner.BuildDownloadArgs(
            url, folder, CboQuality.SelectedIndex, ChkPlaylist.IsChecked == true,
            ChkCookie.IsChecked == true, SelectedBrowser, captured, titleForFile, overrideHeight);

        await RunAsync(args, Loc.T("fetching"));
    }

    /// <summary>
    /// Hình và tiếng nằm ở hai link riêng (Facebook): tải từng phần vào file tạm rồi ghép bằng
    /// ffmpeg. Ghép chỉ là đóng gói lại, không mã hoá lại nên vài giây là xong.
    /// </summary>
    private async Task DownloadSplitAsync(string videoUrl, CapturedLink audio, string folder, string title)
    {
        if (string.IsNullOrEmpty(title)) title = "video_" + DateTime.Now.ToString("yyyyMMdd_HHmmss");
        bool useCookie = ChkCookie.IsChecked == true;

        // file tạm cũ (cùng tên trang, video khác) mà còn nằm đó thì yt-dlp bỏ qua không tải -> ghép nhầm
        foreach (var stale in Directory.GetFiles(folder, title + ".hinh.*")
                     .Concat(Directory.GetFiles(folder, title + ".tieng.*")))
            try { File.Delete(stale); } catch { }

        var vArgs = YtDlpRunner.BuildDownloadArgs(videoUrl, folder, CboQuality.SelectedIndex, false,
            useCookie, SelectedBrowser, _captured, title + ".hinh");
        var rv = await RunCoreAsync(vArgs, Loc.T("dlVideo"));
        if (rv is null) return;
        if (!Landed(rv)) { ReportFailure(rv); return; }

        var aArgs = YtDlpRunner.BuildDownloadArgs(audio.Url, folder, CboQuality.SelectedIndex, false,
            useCookie, SelectedBrowser, audio, title + ".tieng");
        var ra = await RunCoreAsync(aArgs, Loc.T("dlAudio"), fresh: false);
        if (ra is null) return;
        if (!Landed(ra)) { ReportFailure(ra); return; }

        _merging = true;
        SetBusy(true);
        Pb.IsIndeterminate = true;
        SetStatus(Loc.T("mergeAv"));

        var outPath = UniquePath(Path.Combine(folder, title + ".mp4"));
        var (ok, log) = await Ffmpeg.MergeAsync(rv.SavedPath, ra.SavedPath, outPath);

        _merging = false;
        SetBusy(false);
        Pb.IsIndeterminate = false;

        if (!ok)
        {
            // giữ lại hai file tạm, ít ra người dùng còn phần hình
            SetStatus(Loc.T("mergeFail"));
            AppendLog(Environment.NewLine + "--- LỖI ffmpeg ---" + Environment.NewLine + log);
            return;
        }

        try { File.Delete(rv.SavedPath); } catch { }
        try { File.Delete(ra.SavedPath); } catch { }

        Pb.Value = 100;
        _lastSavedPath = outPath;
        BtnOpenVideo.IsEnabled = true;
        SetStatus(Loc.T("doneNamed") + Path.GetFileName(outPath));

        if (_pendingUpscale)
        {
            _pendingUpscale = false;
            await RunUpscaleAsync(outPath, _pendingUpscaleTarget);
        }
    }

    /// <summary>yt-dlp báo xong VÀ file thật sự nằm trên đĩa.</summary>
    private static bool Landed(YtDlpResult r) =>
        r.Success && !string.IsNullOrEmpty(r.SavedPath) && File.Exists(r.SavedPath);

    /// <summary>Đã có file trùng tên thì thêm (2), (3)... chứ không ghi đè.</summary>
    private static string UniquePath(string path)
    {
        if (!File.Exists(path)) return path;
        var dir = Path.GetDirectoryName(path) ?? "";
        var stem = Path.GetFileNameWithoutExtension(path);
        var ext = Path.GetExtension(path);
        for (int i = 2; ; i++)
        {
            var p = Path.Combine(dir, $"{stem} ({i}){ext}");
            if (!File.Exists(p)) return p;
        }
    }

    // ================= chạy yt-dlp =================

    private async Task RunAsync(IEnumerable<string> args, string startStatus)
    {
        var result = await RunCoreAsync(args, startStatus);
        if (result is null) return;

        if (result.Cancelled)
        {
            SetStatus(Loc.T("cancelled"));
        }
        else if (result.Success)
        {
            Pb.Value = 100;
            SetStatus(string.IsNullOrEmpty(result.SavedFile)
                ? Loc.T("done")
                : Loc.T("doneNamed") + result.SavedFile);

            // chỉ bật nút khi thật sự có file trên đĩa (lệnh -U chẳng hạn thì không có)
            if (!string.IsNullOrEmpty(result.SavedPath) && File.Exists(result.SavedPath))
            {
                // Chộp nhầm link khúc byte thì yt-dlp vẫn báo xong, nhưng file là mảnh rời
                // không mở được — nói thẳng chứ đừng báo thành công
                if (MediaFile.IsBareFragment(result.SavedPath))
                {
                    try { File.Delete(result.SavedPath); } catch { }
                    Pb.Value = 0;
                    SetStatus(Loc.T("fragOnly"));
                    ShowRescue(TxtUrl.Text.Trim(), "", fragment: true);
                    return;
                }

                _lastSavedPath = result.SavedPath;
                BtnOpenVideo.IsEnabled = true;

                // chỉ chạy AI khi bước dò nguồn đã kết luận là cần
                if (_pendingUpscale)
                {
                    _pendingUpscale = false;
                    await RunUpscaleAsync(result.SavedPath, _pendingUpscaleTarget);
                }
            }
        }
        else
        {
            ReportFailure(result);
        }
    }

    private void ReportFailure(YtDlpResult result)
    {
        if (result.Cancelled) { SetStatus(Loc.T("cancelled")); return; }
        SetStatus(Loc.T("failed"));
        ShowRescue(TxtUrl.Text.Trim(), result.StdErr);
        if (!string.IsNullOrWhiteSpace(result.StdErr))
            AppendLog(Environment.NewLine + "--- LỖI ---" + Environment.NewLine + result.StdErr);
    }

    /// <summary>
    /// Chạy yt-dlp kèm cập nhật giao diện (bận/tiến trình/nhật ký). Trả về null nếu không chạy
    /// được — lúc đó đã báo lỗi rồi. Phần diễn giải kết quả để nơi gọi lo.
    /// </summary>
    /// <param name="fresh">Lần tải mới: xoá nhật ký, ẩn bảng cứu cánh. Bước tiếp của cùng một lần tải thì false.</param>
    private async Task<YtDlpResult?> RunCoreAsync(IEnumerable<string> args, string startStatus, bool fresh = true)
    {
        if (fresh)
        {
            _log.Clear();
            TxtLog.Text = "";
            // lần tải mới -> file cũ không còn liên quan nữa
            _lastSavedPath = "";
            BtnOpenVideo.IsEnabled = false;
            HideRescue();
        }
        Pb.IsIndeterminate = true;
        Pb.Value = 0;
        SetStatus(startStatus);
        SetBusy(true);

        _runner = new YtDlpRunner();
        _runner.LineReceived += line => Dispatcher.Invoke(() => AppendLog(line));
        _runner.ProgressChanged += pct => Dispatcher.Invoke(() =>
        {
            Pb.IsIndeterminate = false;
            Pb.Value = pct;
        });
        _runner.StageChanged += s => Dispatcher.Invoke(() => SetStatus(s));

        YtDlpResult result;
        try
        {
            result = await _runner.RunAsync(args);
        }
        catch (Exception ex)
        {
            Pb.IsIndeterminate = false;
            SetStatus(Loc.T("cantRun") + ex.Message);
            SetBusy(false);
            return null;
        }

        Pb.IsIndeterminate = false;
        SetBusy(false);
        return result;
    }
}
