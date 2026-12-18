using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Microsoft.Win32;
using SimpleVidDownload.Services;
using SimpleVidDownload.Services.Jobs;
using SimpleVidDownload.Services.Phone;
using SimpleVidDownload.Services.Companion;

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

    /// <summary>File vừa tải xong — cho nút "Mở video". Rỗng nghĩa là chưa có gì để mở.</summary>
    private string _lastSavedPath = "";

    /// <summary>Lần tải đang chạy (tải / ghép / nâng cấp AI) — Cancel() là nút Hủy.</summary>
    private CancellationTokenSource? _pipelineCts;

    /// <summary>Pipeline đang ở khâu nâng cấp AI — thanh trạng thái hiện % và thời gian còn lại.</summary>
    private bool _upscaling;

    /// <summary>Link vừa tải hỏng — để nút cứu cánh mở thẳng trang đó.</summary>
    private string _rescueUrl = "";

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
            _pipelineCts?.Cancel();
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
        BtnExtension.Content = Loc.T("extInstall");
        BtnExtension.ToolTip = Loc.T("extInstallTip");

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

        if (_pipelineCts is null && _runner is not { IsRunning: true }) BtnDownload.Content = Loc.T("download");
        BtnCapture.Content = Loc.T("capture");
        BtnCapture.ToolTip = Loc.T("captureTip");

        BtnRescue.Content = Loc.T("rescueBtn");
        BtnOpenVideo.Content = Loc.T("openVideo");
        BtnOpenVideo.ToolTip = Loc.T("openVideoTip");
        BtnSendPhone.Content = Loc.T("sendToPhone");
        BtnSendPhone.ToolTip = Loc.T("sendToPhoneTip");
        BtnDownloadPhone.Content = Loc.T("downloadToPhone");
        BtnDownloadPhone.ToolTip = Loc.T("downloadToPhoneTip");
        PhoneHub.ApplyTexts();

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
        BtnDownloadPhone.IsEnabled = !busy;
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

    /// <summary>📱 Gửi sang điện thoại: file vừa tải → cửa sổ gửi (đã mở thì thêm vào phiên đó).</summary>
    private async void BtnSendPhone_Click(object sender, RoutedEventArgs e)
    {
        var path = _lastSavedPath;
        if (string.IsNullOrEmpty(path)) return;
        if (!File.Exists(path))
        {
            BtnOpenVideo.IsEnabled = false;
            MessageBox.Show(string.Format(Loc.T("msgFileGone"), path),
                Loc.T("appName"), MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        void Fill(PhoneSession s)
        {
            var skipped = SendWindow.AddFiles(s, [path]);
            if (skipped.Count > 0) s.Notice = Loc.T("sndSkipped", string.Join(", ", skipped));
        }

        var open = PhoneHub.OpenSession(SessionOrigin.App);
        if (open is not null) await PhoneHub.AddAsync(open, Fill);
        else await PhoneHub.OpenAsync(SessionOrigin.App, Fill);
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
        bool notSupported = YtDlpRunner.LooksUnsupported(stdErr);
        var variant = fragment ? "3" : notSupported ? "" : "2";
        LblRescueTitle.Text = Loc.T("rescueTitle" + variant);
        LblRescueBody.Text = Loc.T("rescueBody" + variant);
        PanelRescue.Visibility = Visibility.Visible;
        GrowToFit(remember: true);
    }

    private void SetStatus(string text)
    {
        LblStatus.Text = text;
        _statusDirty = true;
    }

    /// <summary>
    /// Cài tiện ích trình duyệt: đăng ký cầu nối native messaging (HKCU) cho các trình duyệt nhân
    /// Chromium, mở sẵn trang chrome://extensions, chép sẵn đường dẫn thư mục extension và hiện 2 bước còn lại.
    /// </summary>
    private void BtnExtension_Click(object sender, RoutedEventArgs e)
    {
        var extDir = AppPaths.ExtensionDir;
        if (extDir is null)
        {
            MessageBox.Show(Loc.T("extNoFolder"), Loc.T("appName"), MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        if (!Services.Companion.HostRegistration.Register())
        {
            MessageBox.Show(Loc.T("extRegFail"), Loc.T("appName"), MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }
        try { Clipboard.SetText(extDir); } catch { /* clipboard đang bị app khác giữ */ }
        var browser = Services.Companion.BrowserLauncher.OpenExtensionsPage();
        var opened = browser is null ? Loc.T("extOpenSelf") : string.Format(Loc.T("extOpened"), browser);
        MessageBox.Show(string.Format(Loc.T("extInstallSteps"), extDir, opened), Loc.T("appName"),
            MessageBoxButton.OK, MessageBoxImage.Information);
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
        // đang tải / ghép / nâng cấp AI -> nút này là nút Hủy
        if (_pipelineCts is not null)
        {
            if (!_pipelineCts.IsCancellationRequested)
            {
                _pipelineCts.Cancel();
                SetStatus(Loc.T("cancelling"));
            }
            return;
        }

        // đang cập nhật engine -> nút này là nút Hủy
        if (_runner is { IsRunning: true })
        {
            _runner.Cancel();
            SetStatus(Loc.T("cancelling"));
            return;
        }

        await StartDownloadAsync(toPhone: false);
    }

    /// <summary>
    /// 📱 Tải về điện thoại (US2): mã QR hiện ngay, video tải vào thư mục tạm của phiên (ưu tiên
    /// H.264/AAC), tải xong thì điện thoại lấy được. Hủy vẫn bằng nút TẢI XUỐNG (đang là nút Hủy).
    /// </summary>
    private async void BtnDownloadPhone_Click(object sender, RoutedEventArgs e)
    {
        if (_pipelineCts is not null || _runner is { IsRunning: true }) return;
        await StartDownloadAsync(toPhone: true);
    }

    private async Task StartDownloadAsync(bool toPhone)
    {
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

        // Bật nâng cấp AI: pipeline dò nguồn trước, nguồn có sẵn đích thì tải thẳng khỏi AI
        int upscaleTarget = 0;
        bool wantUpscale = ChkUpscale.IsEnabled && ChkUpscale.IsChecked == true
                           && CboQuality.SelectedIndex != 5;   // chế độ MP3 thì không nâng gì cả
        if (wantUpscale)
        {
            int[] targets = [1080, 1440, 2160];
            upscaleTarget = targets[Math.Clamp(CboUpscale.SelectedIndex, 0, targets.Length - 1)];
        }

        bool fromCapture = _captured != null && _captured.Url == url;
        var req = new PipelineRequest
        {
            Url = url,
            Folder = folder,
            Quality = CboQuality.SelectedIndex,
            Playlist = ChkPlaylist.IsChecked == true,
            UseCookieFromBrowser = ChkCookie.IsChecked == true,
            Browser = SelectedBrowser,
            Captured = _captured,
            CapturedAudio = fromCapture ? _capturedAudio : null,
            TitleForFile = fromCapture ? _capturedTitle : "",
            UpscaleTarget = upscaleTarget,
        };

        if (!toPhone)
        {
            await RunPipelineAsync(req, url);
            return;
        }

        // mục "đang chuẩn bị" + mã QR hiện ngay (FR-027); đang có cửa sổ gửi thì thêm vào đó
        var key = "dl-" + Guid.NewGuid().ToString("N")[..10];
        var pendingName = !string.IsNullOrWhiteSpace(req.TitleForFile) ? req.TitleForFile! : HostOf(url);
        if (req.Playlist) pendingName = "▤ " + pendingName;   // playlist: mỗi video xong thành một mục riêng
        void Fill(PhoneSession s)
        {
            var it = s.AddPending(key, pendingName, temp: true, ItemOwner.App);
            lock (s.Sync) it.KeepFolder = folder;   // Giữ lại → thư mục ở ô Lưu vào
        }
        var session = PhoneHub.OpenSession(SessionOrigin.App);
        if (session is not null) await PhoneHub.AddAsync(session, Fill);
        else session = await PhoneHub.OpenAsync(SessionOrigin.App, Fill);

        req = req with { Folder = session.EnsureTempDir(), ForPhone = true };
        await RunPipelineAsync(req, url, session, key);
    }

    private static string HostOf(string url)
    {
        try { return new Uri(url).Host; } catch { return "video"; }
    }

    /// <summary>Chạy DownloadPipeline (dùng chung với agent của tiện ích), cập nhật giao diện theo sự kiện.</summary>
    /// <param name="phone">Tải về điện thoại: phiên gửi nhận tiến độ và file kết quả (mục <paramref name="phoneKey"/>).</param>
    private async Task RunPipelineAsync(PipelineRequest req, string url, PhoneSession? phone = null, string? phoneKey = null)
    {
        _log.Clear();
        TxtLog.Text = "";
        // lần tải mới -> file cũ không còn liên quan nữa
        _lastSavedPath = "";
        BtnOpenVideo.IsEnabled = false;
        HideRescue();
        Pb.IsIndeterminate = true;
        Pb.Value = 0;
        _upscaling = false;
        SetStatus(Loc.T("fetching"));

        var cts = new CancellationTokenSource();
        _pipelineCts = cts;
        SetBusy(true);

        var pipe = new DownloadPipeline();
        pipe.Line += l => Dispatcher.Invoke(() => AppendLog(l));
        pipe.StatusText += t => Dispatcher.Invoke(() => { if (!_upscaling) SetStatus(t); });
        pipe.Stage += (code, args) => Dispatcher.Invoke(() => OnStage(code, args));
        pipe.Progress += (pct, _, eta) => Dispatcher.Invoke(() => OnProgress(pct, eta));

        // Tải về điện thoại: tiến độ sang trang điện thoại; người dùng đóng cửa sổ gửi = hủy luôn
        // (thư mục tạm của phiên đã bị xoá, tải tiếp cũng chẳng để làm gì)
        bool phoneEnded = false;
        void OnPhoneEnded(PhoneSession _) => Dispatcher.BeginInvoke(() =>
        {
            phoneEnded = true;
            try { if (!cts.IsCancellationRequested) cts.Cancel(); } catch (ObjectDisposedException) { }
        });
        System.Windows.Threading.DispatcherTimer? playlistScan = null;
        int playlistAdded = 0;
        if (phone is not null && phoneKey is not null)
        {
            pipe.Progress += (pct, _, _) => phone.SetProgress(phoneKey, pct is double p ? p / 100 : null);
            phone.Ended += OnPhoneEnded;
            if (req.Playlist)
            {
                // playlist (T048): video nào xong là điện thoại lấy được ngay, khỏi chờ cả danh sách
                playlistScan = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
                playlistScan.Tick += (_, _) => playlistAdded += ScanPhoneFolder(phone, phoneKey);
                playlistScan.Start();
            }
        }

        PipelineResult r;
        try
        {
            r = await pipe.RunAsync(req, cts.Token);
        }
        catch (Exception ex)
        {
            SetStatus(Loc.T("cantRun") + ex.Message);
            if (phone is not null && phoneKey is not null) phone.SetFailed(phoneKey, ErrorCodes.DownloadFailed);
            return;
        }
        finally
        {
            playlistScan?.Stop();
            if (phone is not null) phone.Ended -= OnPhoneEnded;
            _pipelineCts = null;
            cts.Dispose();
            _upscaling = false;
            Pb.IsIndeterminate = false;
            SetBusy(false);
        }

        ShowResult(r, url);
        if (phone is not null && phoneKey is not null)
        {
            if (req.Playlist && !phoneEnded && phone.State != SessionState.Ended)
            {
                playlistAdded += ScanPhoneFolder(phone, phoneKey);
                if (playlistAdded > 0)
                {
                    phone.Remove(phoneKey);   // mục "▤ playlist" đã thành các mục riêng
                    _lastSavedPath = "";
                    BtnOpenVideo.IsEnabled = false;
                    return;
                }
            }
            FinishPhone(r, phone, phoneKey, phoneEnded);
        }
    }

    /// <summary>File đang ghi dở của yt-dlp / ffmpeg (chưa phải video hoàn chỉnh).</summary>
    private static readonly System.Text.RegularExpressions.Regex PartialName = new(
        @"\.(f\d+|temp|part|hinh|tieng)\.|\.part$|\.ytdl$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>
    /// Tải playlist về điện thoại: video mới xong trong thư mục tạm của phiên → mục Ready (bản tạm,
    /// Giữ lại thì về thư mục ở ô Lưu vào). Trả số mục vừa thêm.
    /// </summary>
    private static int ScanPhoneFolder(PhoneSession phone, string key)
    {
        var dir = phone.TempDir;
        if (dir is null || phone.State == SessionState.Ended || !Directory.Exists(dir)) return 0;
        string? keep;
        lock (phone.Sync) keep = phone.Items.FirstOrDefault(i => i.Key == key)?.KeepFolder;
        int n = 0;
        foreach (var f in Directory.EnumerateFiles(dir))
        {
            var name = Path.GetFileName(f);
            if (!PhoneSession.MediaExtensions.Contains(Path.GetExtension(f))) continue;
            if (PartialName.IsMatch(name) || name.EndsWith(" (điện thoại).mp4", StringComparison.OrdinalIgnoreCase)) continue;
            lock (phone.Sync)
                if (phone.Items.Any(i => string.Equals(i.Path, f, StringComparison.OrdinalIgnoreCase))) continue;
            try
            {
                var it = phone.AddFile(f, null, temp: true, ItemOwner.App);
                lock (phone.Sync) it.KeepFolder = keep;
                n++;
            }
            catch { /* file đang bị khoá / vừa đổi tên — lần quét sau */ }
        }
        return n;
    }

    /// <summary>
    /// Kết quả của lần Tải về điện thoại → mục trong phiên gửi. File nằm trong thư mục tạm của phiên
    /// (tự xoá khi đóng) nên nút Mở video / Gửi sang điện thoại không trỏ vào nó.
    /// </summary>
    private void FinishPhone(PipelineResult r, PhoneSession phone, string key, bool ended)
    {
        _lastSavedPath = "";
        BtnOpenVideo.IsEnabled = false;

        if (ended || phone.State == SessionState.Ended)
        {
            // phiên đã đóng giữa chừng: dọn phần vừa tải vào thư mục tạm cũ
            var dir = phone.TempDir;
            if (dir is not null) try { Directory.Delete(dir, recursive: true); } catch { }
            return;
        }

        if (r.Success)
        {
            var path = r.UpscaleOutcome == "upDone" && File.Exists(r.UpscaledPath) ? r.UpscaledPath : r.OutputPath;
            if (string.IsNullOrEmpty(path)) { phone.SetFailed(key, ErrorCodes.DownloadFailed); return; }
            var bad = phone.SetReady(key, path);
            if (bad is not null) PhoneHub.Log($"phiên {phone.Id}: file tải về không gửi được ({bad})");
            SetStatus(Loc.T("doneNamed") + Path.GetFileName(path) + "  →  📱");
            return;
        }
        phone.SetFailed(key, r.Cancelled ? ErrorCodes.Cancelled : r.ErrorCode ?? ErrorCodes.DownloadFailed);
    }

    private void OnStage(string code, object[] args)
    {
        switch (code)
        {
            case "upscaling":
                _upscaling = true;
                Pb.IsIndeterminate = false;
                return;   // chữ do OnProgress viết (kèm % và thời gian còn lại)
            case "dlVideo":
            case "dlAudio":
            case "fetching":
            case "probing":
            case "mergeAv":
            case "merging":
                Pb.IsIndeterminate = true;
                Pb.Value = 0;
                break;
        }
        SetStatus(args.Length > 0 ? string.Format(Loc.T(code), args) : Loc.T(code));
    }

    private void OnProgress(double? pct, int? eta)
    {
        if (pct is null) { Pb.IsIndeterminate = true; return; }
        Pb.IsIndeterminate = false;
        Pb.Value = pct.Value;
        if (_upscaling)
            SetStatus(string.Format(Loc.T("upBusy"), pct.Value.ToString("0"),
                eta is int s ? FormatEta(TimeSpan.FromSeconds(s)) : "?"));
    }

    /// <summary>Báo kết quả cuối: xong / hủy / lỗi kèm bảng cứu cánh như trước.</summary>
    private void ShowResult(PipelineResult r, string url)
    {
        if (r.Cancelled)
        {
            SetStatus(Loc.T("cancelled"));
            return;
        }

        if (r.Success)
        {
            Pb.Value = 100;
            if (!string.IsNullOrEmpty(r.OutputPath))
            {
                _lastSavedPath = r.OutputPath;
                BtnOpenVideo.IsEnabled = true;
            }
            SetStatus(string.IsNullOrEmpty(r.OutputPath)
                ? Loc.T("done")
                : Loc.T("doneNamed") + Path.GetFileName(r.OutputPath));

            if (r.UpscaleOutcome == "upDone")
            {
                _lastSavedPath = r.UpscaledPath;      // nút "Mở video" trỏ sang bản đã nâng
                SetStatus(Loc.T("upDone") + Path.GetFileName(r.UpscaledPath));
            }
            else if (r.UpscaleOutcome == "upSkip")
            {
                SetStatus(Loc.T("upSkip"));
            }
            return;
        }

        switch (r.ErrorCode)
        {
            case "FRAGMENT_ONLY":
                Pb.Value = 0;
                SetStatus(Loc.T("fragOnly"));
                ShowRescue(url, "", fragment: true);
                return;
            case "MERGE_FAILED":
                // hai file tạm được giữ lại, ít ra người dùng còn phần hình
                SetStatus(Loc.T("mergeFail"));
                AppendLog(Environment.NewLine + "--- LỖI ffmpeg ---" + Environment.NewLine + r.MergeLog);
                return;
            case "UPSCALE_FAILED":
                // file tải về vẫn còn nguyên — chỉ khâu AI hỏng
                Pb.Value = 0;
                if (File.Exists(r.OutputPath))
                {
                    _lastSavedPath = r.OutputPath;
                    BtnOpenVideo.IsEnabled = true;
                }
                SetStatus(Loc.T("upFail"));
                return;
        }

        SetStatus(Loc.T("failed"));
        ShowRescue(url, r.StdErr);
        if (!string.IsNullOrWhiteSpace(r.StdErr))
            AppendLog(Environment.NewLine + "--- LỖI ---" + Environment.NewLine + r.StdErr);
    }

    // ================= chạy yt-dlp (chỉ còn dùng cho "Cập nhật engine") =================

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
