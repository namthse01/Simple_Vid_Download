using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

namespace SimpleVidDownload.Services.Jobs;

/// <summary>
/// File cookie tạm cho từng tác vụ, định dạng Netscape mà yt-dlp đọc bằng --cookies (research R10).
/// Vì sao không dùng --add-header Cookie: dòng lệnh của tiến trình thì tiến trình khác đọc được.
/// File chỉ người dùng hiện tại đọc được, và bị xoá ngay khi tác vụ kết thúc (kể cả lỗi/hủy)
/// cũng như mỗi lần agent khởi động (dọn file sót khi agent chết giữa chừng).
/// </summary>
public static class CookieFile
{
    public static string Dir => Path.Combine(Path.GetTempPath(), "DCDownload");

    private static string PathFor(string jobId) => Path.Combine(Dir, jobId + ".cookies.txt");

    /// <summary>Ghi file cookie, trả đường dẫn. Không có cookie nào thì trả null.</summary>
    public static string? Write(string jobId, IReadOnlyCollection<CookieItem>? cookies)
    {
        if (cookies is null || cookies.Count == 0) return null;
        Directory.CreateDirectory(Dir);

        var sb = new StringBuilder();
        sb.Append("# Netscape HTTP Cookie File\n");
        foreach (var c in cookies)
        {
            if (string.IsNullOrEmpty(c.Name) || string.IsNullOrEmpty(c.Domain)) continue;

            // yt-dlp (http.cookiejar) đòi: domain có dấu chấm đầu  <=>  cột thứ hai là TRUE.
            var domain = c.Domain.Trim();
            bool subdomains = !c.HostOnly;
            if (subdomains && !domain.StartsWith('.')) domain = "." + domain;
            if (!subdomains && domain.StartsWith('.')) domain = domain.TrimStart('.');

            long expiry = c.ExpirationDate is double d && d > 0 ? (long)d : 0;   // 0 = cookie phiên
            sb.Append(Clean(domain)).Append('\t')
              .Append(subdomains ? "TRUE" : "FALSE").Append('\t')
              .Append(Clean(string.IsNullOrEmpty(c.Path) ? "/" : c.Path)).Append('\t')
              .Append(c.Secure ? "TRUE" : "FALSE").Append('\t')
              .Append(expiry).Append('\t')
              .Append(Clean(c.Name)).Append('\t')
              .Append(Clean(c.Value)).Append('\n');
        }

        var path = PathFor(jobId);
        try { File.Delete(path); } catch { }

        // tạo file KÈM ACL ngay từ đầu — không có khoảnh khắc nào file mang quyền mặc định
        var sec = new FileSecurity();
        sec.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        var me = WindowsIdentity.GetCurrent().User!;
        sec.AddAccessRule(new FileSystemAccessRule(me, FileSystemRights.FullControl, AccessControlType.Allow));

        using (var fs = new FileInfo(path).Create(FileMode.CreateNew, FileSystemRights.FullControl,
                   FileShare.Read, 4096, FileOptions.None, sec))
        {
            var bytes = new UTF8Encoding(false).GetBytes(sb.ToString());
            fs.Write(bytes);
        }
        return path;
    }

    /// <summary>Tab / xuống dòng trong giá trị sẽ làm hỏng dòng của định dạng Netscape.</summary>
    private static string Clean(string s) => s.Replace("\t", "").Replace("\r", "").Replace("\n", "");

    public static void Delete(string jobId)
    {
        try { File.Delete(PathFor(jobId)); } catch { }
    }

    public static void DeleteAll()
    {
        try
        {
            if (!Directory.Exists(Dir)) return;
            foreach (var f in Directory.GetFiles(Dir, "*.cookies.txt"))
                try { File.Delete(f); } catch { }
        }
        catch { }
    }
}
