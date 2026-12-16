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
                return AgentServer.Run();
            case "--register-host":
                return HostRegistration.Register() ? 0 : 1;
            case "--unregister-host":
                return HostRegistration.Unregister() ? 0 : 1;
        }

        var app = new App();
        app.InitializeComponent();
        return app.Run();
    }
}
