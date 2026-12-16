using Microsoft.Win32;

namespace SimpleVidDownload.Services.Companion;

/// <summary>
/// Tiện ích trên Chrome Web Store / Edge Add-ons. Dùng chung cho app (đăng ký host, ghi khoá cài tiện
/// ích) và bộ cài (mở trang Store) — bộ cài link file này vào (DCDownloadSetup.csproj).
///
/// Store cấp ID riêng (khác ID cố định của bản Load unpacked, Protocol.ExtensionId). Để trống = chưa
/// đưa lên Store: không ghi khoá, bộ cài quay về hướng dẫn Load unpacked. Điền ID khi Store duyệt xong.
/// </summary>
public static class StoreListing
{
    /// <summary>ID trên Chrome Web Store (32 chữ a–p). Dùng được cho Chrome, Cốc Cốc, Brave.</summary>
    public const string ChromeWebStoreId = "";

    /// <summary>ID trên Microsoft Edge Add-ons.</summary>
    public const string EdgeAddonsId = "";

    public const string ChromeUpdateUrl = "https://clients2.google.com/service/update2/crx";
    public const string EdgeUpdateUrl = "https://edge.microsoft.com/extensionwebstorebase/v1/crx";

    public static bool IsValidId(string id) =>
        id.Length == 32 && id.All(c => c >= 'a' && c <= 'p');

    public static string? ChromeStorePage =>
        IsValidId(ChromeWebStoreId) ? "https://chromewebstore.google.com/detail/" + ChromeWebStoreId : null;

    public static string? EdgeStorePage =>
        IsValidId(EdgeAddonsId) ? "https://microsoftedge.microsoft.com/addons/detail/" + EdgeAddonsId : null;

    /// <summary>
    /// "Cài tiện ích từ bên ngoài" kiểu chính thức của Chrome / Edge: khoá HKCU\Software\...\Extensions\&lt;id&gt;
    /// với update_url của Store. Lần mở trình duyệt kế tiếp, trình duyệt hỏi người dùng có bật tiện ích
    /// không (chỉ hoạt động với tiện ích có trên Store). Không cần quyền admin.
    /// </summary>
    public static void WriteExternalInstallKeys()
    {
        if (IsValidId(ChromeWebStoreId))
            SetUpdateUrl(@"Software\Google\Chrome\Extensions\" + ChromeWebStoreId, ChromeUpdateUrl);
        if (IsValidId(EdgeAddonsId))
            SetUpdateUrl(@"Software\Microsoft\Edge\Extensions\" + EdgeAddonsId, EdgeUpdateUrl);
    }

    private static void SetUpdateUrl(string keyPath, string url)
    {
        try
        {
            using var k = Registry.CurrentUser.CreateSubKey(keyPath);
            k?.SetValue("update_url", url);
        }
        catch { /* không ghi được registry: người dùng vẫn cài tay từ trang Store */ }
    }

    /// <summary>
    /// Trang Store hợp với trình duyệt mặc định (Edge → Edge Add-ons, còn lại → Chrome Web Store);
    /// null nếu tiện ích chưa lên Store nào.
    /// </summary>
    public static string? StorePageForDefaultBrowser()
    {
        string progId = "";
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice");
            progId = k?.GetValue("ProgId") as string ?? "";
        }
        catch { }
        bool edge = progId.StartsWith("MSEdge", StringComparison.OrdinalIgnoreCase);
        return edge ? EdgeStorePage ?? ChromeStorePage : ChromeStorePage ?? EdgeStorePage;
    }
}
