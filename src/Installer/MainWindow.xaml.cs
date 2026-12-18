using System.Diagnostics;
using System.IO;
using System.Windows;
using Microsoft.Win32;
using SimpleVidDownload.Services.Companion;

namespace DCDownloadSetup;

/// <summary>
/// Mặc định là cài MỘT CÚ NHÁY ĐÚP: mở lên là tự cài (đè lên bản cũ nếu có, không thì thư mục mặc
/// định), không hỏi gì. Muốn chọn thư mục / tuỳ chọn thì chạy với /custom. /uninstall: gỡ cài đặt.
/// </summary>
public partial class MainWindow : Window
{
    private bool _uninstallMode;
    private bool _autoMode;
    private bool _done;
    private bool _running;
    private string _installedExe = "";
    private CancellationTokenSource? _cts;

    public MainWindow()
    {
        InitializeComponent();

        var args = Environment.GetCommandLineArgs();
        bool Has(params string[] names) => args.Any(a => names.Any(n => a.Equals(n, StringComparison.OrdinalIgnoreCase)));
        _uninstallMode = Has("/uninstall", "--uninstall");
        _autoMode = !_uninstallMode && !Has("/custom", "--custom");

        if (_uninstallMode) SetUpUninstallView();
        else TxtPath.Text = Installer.InstalledDir() ?? Installer.DefaultDir;

        LblFoot.Text = "Phiên bản " + Installer.Version;
        if (_autoMode) Loaded += (_, _) => BtnGo_Click(this, new RoutedEventArgs());
    }

    private void SetUpUninstallView()
    {
        Title = "Gỡ cài đặt DCDownload";
        LblSub.Text = "Gỡ DCDownload khỏi máy";
        PanelOptions.Visibility = Visibility.Collapsed;
        PanelProgress.Visibility = Visibility.Visible;
        Pb.Visibility = Visibility.Collapsed;

        var dir = Installer.InstalledDir();
        LblStatus.Text = dir is null
            ? "Không tìm thấy bản cài nào trên máy."
            : "Sẽ xoá toàn bộ thư mục sau, gồm cả engine đã tải:";
        LblHint.Text = dir ?? "";

        BtnGo.Content = "Gỡ cài đặt";
        BtnGo.Background = (System.Windows.Media.Brush)FindResource("Bad");
        BtnGo.IsEnabled = dir is not null;
    }

    private void BtnBrowse_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFolderDialog { Title = "Chọn thư mục cài đặt" };
        if (Directory.Exists(TxtPath.Text)) dlg.InitialDirectory = TxtPath.Text;
        if (dlg.ShowDialog() == true)
            TxtPath.Text = Path.Combine(dlg.FolderName, Installer.AppName);
    }

    private void BtnCancel_Click(object sender, RoutedEventArgs e)
    {
        // đang cài: huỷ (file đã bung giữ nguyên, chạy lại bộ cài là cài tiếp)
        if (_running) { _cts?.Cancel(); BtnCancel.IsEnabled = false; return; }
        Close();
    }

    private async void BtnGo_Click(object sender, RoutedEventArgs e)
    {
        // đã cài xong -> nút này mở app
        if (_done)
        {
            if (File.Exists(_installedExe))
                Process.Start(new ProcessStartInfo(_installedExe) { UseShellExecute = true });
            Close();
            return;
        }

        if (_uninstallMode)
        {
            var ok = MessageBox.Show(
                "Xoá DCDownload khỏi máy?" + Environment.NewLine +
                "Video bạn đã tải về nằm ở thư mục khác nên không bị đụng tới.",
                "Gỡ cài đặt", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (ok != MessageBoxResult.Yes) return;

            Installer.Uninstall();
            MessageBox.Show("Đã gỡ xong.", "DCDownload",
                MessageBoxButton.OK, MessageBoxImage.Information);
            Close();
            return;
        }

        var target = TxtPath.Text.Trim();
        if (string.IsNullOrWhiteSpace(target))
        {
            MessageBox.Show("Hãy chọn thư mục cài đặt.", "DCDownload",
                MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        PanelOptions.Visibility = Visibility.Collapsed;
        PanelProgress.Visibility = Visibility.Visible;
        BtnGo.IsEnabled = false;
        BtnCancel.Content = "Huỷ";
        BtnCancel.IsEnabled = true;
        _running = true;
        _cts = new CancellationTokenSource();
        LblHint.Text = "Lần đầu cài sẽ tải khoảng 250 MB, tuỳ mạng có thể mất vài phút."
            + (_autoMode ? "\nCài vào: " + target : "");

        var reporter = new Progress<Step>(s =>
        {
            LblStatus.Text = s.Text;
            Pb.Value = s.Percent;
        });

        try
        {
            await Installer.InstallAsync(target, ChkDesktop.IsChecked == true,
                ChkAi.IsChecked == true, reporter, _cts.Token);

            _done = true;
            _installedExe = Path.Combine(target, "DCDownload.exe");
            LblStatus.Text = "Cài đặt xong!";
            LblHint.Text = "Đã tạo shortcut trong Start Menu"
                + (ChkDesktop.IsChecked == true ? " và ngoài Desktop." : ".");
            ShowExtensionSteps(target);
            Pb.Value = 100;
            BtnGo.Content = "Mở DCDownload";
            BtnGo.IsEnabled = true;
            BtnCancel.Content = "Đóng";
            BtnCancel.IsEnabled = true;
        }
        catch (OperationCanceledException) when (_cts.IsCancellationRequested)
        {
            LblStatus.Text = "Đã huỷ cài đặt.";
            LblHint.Text = "Chạy lại file cài đặt bất cứ lúc nào để cài tiếp.";
            BtnCancel.IsEnabled = true;
            BtnCancel.Content = "Đóng";
        }
        catch (Exception ex)
        {
            LblStatus.Text = "Cài đặt thất bại.";
            LblHint.Text = ex.Message;
            BtnCancel.IsEnabled = true;
            BtnCancel.Content = "Đóng";
        }
        finally
        {
            _running = false;
        }
    }

    /// <summary>ID cố định của tiện ích (trường "key" trong manifest) — trùng Protocol.ExtensionId của app.</summary>
    private const string ExtensionId = "pgjaikajpfomgjechjjdfgmoooimeplb";

    /// <summary>
    /// Bước cuối — tiện ích trình duyệt. Chrome không cho chương trình ngoài tự cài tiện ích không nằm
    /// trên Web Store, nên còn đúng 2 cú bấm của người dùng; bộ cài làm sẵn mọi thứ còn lại: mở trang
    /// chrome://extensions của trình duyệt, chép sẵn đường dẫn thư mục tiện ích. Cầu nối cho YouTube
    /// (--register-host) đã được đăng ký trong lúc cài. Tiện ích đã nạp từ trước (cài lại / cập nhật)
    /// thì không mở gì: trình duyệt tự đọc bản mới từ thư mục ở lần mở tới.
    /// </summary>
    private void ShowExtensionSteps(string target)
    {
        var extDir = Installer.ExtensionDir(target);
        if (!Directory.Exists(extDir)) return;

        if (BrowserLauncher.IsExtensionLoaded(ExtensionId))
        {
            LblHint.Text += "\n\nTiện ích trình duyệt đã có sẵn và vừa được cập nhật — khởi động lại trình duyệt để dùng bản mới.";
            return;
        }

        try { Clipboard.SetText(extDir); } catch { }
        var browser = BrowserLauncher.OpenExtensionsPage();
        LblHint.Text += "\n\nBước cuối — bật tiện ích để bấm tải ngay trên trang web (kể cả YouTube):\n"
            + (browser is null
                ? "0. Mở Chrome / Edge / Cốc Cốc, gõ chrome://extensions vào thanh địa chỉ.\n"
                : "Đã mở trang tiện ích của " + browser + ".\n")
            + "1. Bật \"Developer mode\" (Chế độ dành cho nhà phát triển).\n"
            + "2. Bấm \"Load unpacked\" (Tải tiện ích đã giải nén) → bấm Ctrl+V → Select Folder.\n"
            + "(Đường dẫn đã copy sẵn: " + extDir + ")\n"
            + "Không muốn dùng tiện ích? Bỏ qua — dán link vào DCDownload vẫn tải được YouTube và các trang khác.";
    }
}
