using System.Diagnostics;
using System.IO;
using Microsoft.Win32;

namespace SimpleVidDownload.Services.Companion;

/// <summary>
/// Mở thẳng trang quản lý tiện ích (chrome://extensions) của trình duyệt nhân Chromium, để người
/// dùng khỏi phải tự gõ. Dùng chung cho app (nút "Cài tiện ích trình duyệt") và bộ cài — bộ cài link
/// file này vào (DCDownloadSetup.csproj).
///
/// Thứ tự: trình duyệt mặc định nếu là Chromium; không thì Chrome, Edge, Cốc Cốc, Brave, Vivaldi
/// (cái nào cài trước thấy trước). Trang chrome:// không mở được qua ShellExecute như link web, nên
/// phải chạy thẳng exe của trình duyệt với URL làm tham số (trình duyệt đang mở thì thêm một tab).
/// </summary>
public static class BrowserLauncher
{
    private sealed record Browser(string Name, string Exe, string Page);

    // tên exe → (tên hiển thị, trang tiện ích)
    private static readonly (string Exe, string Name, string Page)[] Known =
    [
        ("chrome.exe", "Chrome", "chrome://extensions/"),
        ("msedge.exe", "Edge", "edge://extensions/"),
        ("browser.exe", "Cốc Cốc", "chrome://extensions/"),   // Cốc Cốc
        ("brave.exe", "Brave", "brave://extensions/"),
        ("vivaldi.exe", "Vivaldi", "vivaldi://extensions/"),
        ("chromium.exe", "Chromium", "chrome://extensions/"),
    ];

    /// <summary>Mở trang tiện ích; trả về tên trình duyệt đã mở, hoặc null nếu không tìm thấy trình duyệt nào.</summary>
    public static string? OpenExtensionsPage()
    {
        foreach (var b in Candidates())
        {
            try
            {
                Process.Start(new ProcessStartInfo(b.Exe, b.Page) { UseShellExecute = false });
                return b.Name;
            }
            catch { /* thử trình duyệt kế */ }
        }
        return null;
    }

    // thư mục User Data (trong %LOCALAPPDATA%) của các trình duyệt nhân Chromium
    private static readonly string[] UserDataDirs =
    [
        @"Google\Chrome\User Data", @"Microsoft\Edge\User Data", @"CocCoc\Browser\User Data",
        @"BraveSoftware\Brave-Browser\User Data", @"Vivaldi\User Data", @"Chromium\User Data",
    ];

    /// <summary>
    /// Tiện ích có ID này đã được nạp ở hồ sơ nào đó của một trình duyệt chưa (tìm ID trong file
    /// Preferences / Secure Preferences). Dùng để cài lại / cập nhật thì khỏi mở trình duyệt lần nữa.
    /// </summary>
    public static bool IsExtensionLoaded(string extensionId)
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach (var rel in UserDataDirs)
        {
            var root = Path.Combine(local, rel);
            if (!Directory.Exists(root)) continue;
            IEnumerable<string> profiles;
            try { profiles = Directory.EnumerateDirectories(root); } catch { continue; }
            foreach (var p in profiles)
            {
                var name = Path.GetFileName(p);
                if (name != "Default" && !name.StartsWith("Profile ", StringComparison.Ordinal)) continue;
                foreach (var f in new[] { "Secure Preferences", "Preferences" })
                {
                    try
                    {
                        var file = Path.Combine(p, f);
                        if (File.Exists(file) && File.ReadAllText(file).Contains(extensionId, StringComparison.Ordinal))
                            return true;
                    }
                    catch { /* trình duyệt đang khoá file — bỏ qua */ }
                }
            }
        }
        return false;
    }

    private static IEnumerable<Browser> Candidates()
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var def = DefaultBrowserExe();
        if (def is not null && Describe(def) is { } d && seen.Add(d.Exe)) yield return d;
        foreach (var k in Known)
        {
            var exe = AppPathOf(k.Exe);
            if (exe is not null && seen.Add(exe)) yield return new Browser(k.Name, exe, k.Page);
        }
    }

    private static Browser? Describe(string exe)
    {
        var file = Path.GetFileName(exe);
        foreach (var k in Known)
        {
            if (!file.Equals(k.Exe, StringComparison.OrdinalIgnoreCase)) continue;
            // browser.exe là tên chung, chỉ nhận khi nằm trong thư mục Cốc Cốc
            if (k.Exe == "browser.exe" && !exe.Contains("CocCoc", StringComparison.OrdinalIgnoreCase)) return null;
            return new Browser(k.Name, exe, k.Page);
        }
        return null;
    }

    /// <summary>Exe của trình duyệt mặc định (theo UserChoice của http), null nếu không đọc được.</summary>
    private static string? DefaultBrowserExe()
    {
        try
        {
            using var uc = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice");
            if (uc?.GetValue("ProgId") is not string progId) return null;
            using var cmd = Registry.ClassesRoot.OpenSubKey(progId + @"\shell\open\command");
            return ExeFromCommand(cmd?.GetValue("") as string);
        }
        catch { return null; }
    }

    /// <summary>Đường dẫn exe trong "App Paths" (Chrome, Edge… đều tự ghi khi cài).</summary>
    private static string? AppPathOf(string exeName)
    {
        foreach (var root in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            try
            {
                using var k = root.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\" + exeName);
                if (k?.GetValue("") is string p && File.Exists(p.Trim('"'))) return p.Trim('"');
            }
            catch { }
        }
        return null;
    }

    private static string? ExeFromCommand(string? cmd)
    {
        if (string.IsNullOrWhiteSpace(cmd)) return null;
        cmd = cmd.Trim();
        string exe;
        if (cmd.StartsWith('"'))
        {
            int end = cmd.IndexOf('"', 1);
            if (end < 0) return null;
            exe = cmd[1..end];
        }
        else
        {
            int i = cmd.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            if (i < 0) return null;
            exe = cmd[..(i + 4)];
        }
        return File.Exists(exe) ? exe : null;
    }
}
