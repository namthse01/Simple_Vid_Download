using System.IO;
using System.Text.Json;
using Microsoft.Win32;

namespace SimpleVidDownload.Services.Companion;

/// <summary>
/// Đăng ký DCDownload.exe làm native messaging host cho các trình duyệt nhân Chromium
/// (chỉ HKCU, không cần quyền admin). Trình duyệt đọc đường dẫn file json từ registry,
/// trong json có đường dẫn exe và extension ID được phép gọi.
/// </summary>
public static class HostRegistration
{
    /// <summary>Gốc registry của từng trình duyệt, dưới HKCU\Software.</summary>
    private static readonly string[] Browsers =
    [
        @"Google\Chrome",
        @"Microsoft\Edge",
        "Chromium",
        @"BraveSoftware\Brave-Browser",
        @"CocCoc\Browser",
        "Vivaldi",
    ];

    private static string KeyPath(string browser) =>
        $@"Software\{browser}\NativeMessagingHosts\{Protocol.HostName}";

    private static string ExePath => Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "DCDownload.exe");

    /// <summary>File json nằm cạnh exe; thư mục exe không ghi được thì để trong LocalAppData.</summary>
    private static string ManifestPathNextToExe =>
        Path.Combine(Path.GetDirectoryName(ExePath) ?? AppContext.BaseDirectory, "dcdownload-host.json");

    private static string ManifestPathFallback =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                     "DCDownload", "dcdownload-host.json");

    public static bool Register()
    {
        try
        {
            var json = JsonSerializer.Serialize(new
            {
                name = Protocol.HostName,
                description = "DCDownload companion",
                path = ExePath,
                type = "stdio",
                // bản Load unpacked (ID cố định) + bản trên Chrome Web Store / Edge Add-ons nếu đã có
                allowed_origins = new[] { Protocol.ExtensionId, StoreListing.ChromeWebStoreId, StoreListing.EdgeAddonsId }
                    .Where(StoreListing.IsValidId).Distinct()
                    .Select(id => $"chrome-extension://{id}/").ToArray(),
            }, new JsonSerializerOptions { WriteIndented = true });

            string manifest = ManifestPathNextToExe;
            try { File.WriteAllText(manifest, json); }
            catch
            {
                manifest = ManifestPathFallback;
                Directory.CreateDirectory(Path.GetDirectoryName(manifest)!);
                File.WriteAllText(manifest, json);
            }

            foreach (var b in Browsers)
            {
                using var k = Registry.CurrentUser.CreateSubKey(KeyPath(b));
                k?.SetValue("", manifest);
            }

            // tiện ích đã lên Store: lần mở Chrome / Edge tới, trình duyệt tự đề nghị bật tiện ích.
            // Không gỡ các khoá này khi --unregister-host: tiện ích vẫn chạy được không cần app,
            // gỡ khoá sẽ khiến trình duyệt gỡ luôn tiện ích của người dùng.
            StoreListing.WriteExternalInstallKeys();
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static bool Unregister()
    {
        bool ok = true;
        foreach (var b in Browsers)
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(KeyPath(b), false); }
            catch { ok = false; }
        }
        foreach (var f in new[] { ManifestPathNextToExe, ManifestPathFallback })
        {
            try { if (File.Exists(f)) File.Delete(f); } catch { ok = false; }
        }
        return ok;
    }

    /// <summary>Khoá Chrome có trỏ tới file json mà trong đó path là đúng exe đang chạy không.</summary>
    public static bool IsRegistered()
    {
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(KeyPath(@"Google\Chrome"));
            if (k?.GetValue("") is not string manifest || !File.Exists(manifest)) return false;
            using var doc = JsonDocument.Parse(File.ReadAllText(manifest));
            var path = doc.RootElement.GetProperty("path").GetString();
            return string.Equals(Path.GetFullPath(path ?? ""), Path.GetFullPath(ExePath),
                                 StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }
}
