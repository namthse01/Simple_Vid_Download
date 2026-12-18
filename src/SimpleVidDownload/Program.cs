using SimpleVidDownload.Services.Companion;

namespace SimpleVidDownload;

/// <summary>
/// Điểm vào duy nhất của DCDownload.exe. Rẽ nhánh chế độ TRƯỚC khi WPF khởi động:
///  - trình duyệt gọi host (tham số đầu là chrome-extension://...) → chỉ chuyển tiếp, stdio phải sạch;
///  - --agent → tiến trình nền giữ hàng đợi tải;
///  - --register-host / --unregister-host → ghi/gỡ đăng ký native messaging rồi thoát;
///  - còn lại → ứng dụng máy tính như cũ (App.OnStartup vẫn đặt biến WebView2 trước WebView2 đầu tiên).
/// Hai chế độ host/agent không tạo WebView2 hay cửa sổ chính.
/// </summary>
public static class Program
{
    [STAThread]
    public static int Main(string[] args)
    {
        var first = args.Length > 0 ? args[0] : "";

        if (first.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase))
            return HostRelay.Run();

        switch (first.ToLowerInvariant())
        {
            case "--agent":
                Services.NetCheck.Start();
                return AgentServer.Run();
            case "--register-host":
                return HostRegistration.Register() ? 0 : 1;
            case "--unregister-host":
                return HostRegistration.Unregister() ? 0 : 1;
            case "--send":
                return RunSend(args.Skip(1).ToArray());
        }

        Services.NetCheck.Start();
        var app = new App();
        app.InitializeComponent();
        app.Startup += (_, _) => Task.Run(Services.Phone.PhoneSession.SweepStale);
        return app.Run();
    }

    /// <summary>
    /// --send &lt;file…&gt;: chỉ mở cửa sổ gửi (không có cửa sổ chính), đóng cửa sổ là thoát.
    /// Bản Debug có thêm --print-url để tools\phone-check.ps1 lấy địa chỉ trang.
    /// </summary>
    private static int RunSend(string[] rest)
    {
        var files = new List<string>();
        foreach (var a in rest)
        {
#if DEBUG
            if (a.Equals("--print-url", StringComparison.OrdinalIgnoreCase)) { Services.Phone.PhoneHub.PrintUrl = true; continue; }
#endif
            files.Add(a);
        }

        var settings = Services.Settings.Load();
        Services.Loc.Current = settings.Language == "en" ? Services.Lang.En : Services.Lang.Vi;
        Services.Phone.PhoneSession.SweepStale();

        // không gọi InitializeComponent: App.xaml có StartupUri = MainWindow. Chỉ cần Theme.xaml.
        var app = new App();
        app.Resources.MergedDictionaries.Add(new System.Windows.ResourceDictionary
        {
            Source = new Uri("pack://application:,,,/DCDownload;component/Theme.xaml", UriKind.Absolute),
        });
        app.ShutdownMode = System.Windows.ShutdownMode.OnLastWindowClose;
        app.Startup += async (_, _) =>
        {
            await Services.Phone.PhoneHub.OpenAsync(Services.Phone.SessionOrigin.App, s =>
            {
                var skipped = SendWindow.AddFiles(s, files);
                if (skipped.Count > 0) s.Notice = Services.Loc.T("sndSkipped", string.Join(", ", skipped));
            }, topmost: true);
        };
        return app.Run();
    }
}
