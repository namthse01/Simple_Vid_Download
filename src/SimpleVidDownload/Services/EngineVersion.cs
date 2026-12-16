using System.Diagnostics;
using System.Globalization;
using System.Text.RegularExpressions;

namespace SimpleVidDownload.Services;

/// <summary>
/// Tuổi của engine yt-dlp. Đây là nguyên nhân số một khiến app "tải được mà như không tải được":
/// YouTube đổi phần giải đố JS vài tháng một lần, bản yt-dlp cũ giải không nổi nên rụng gần hết
/// định dạng tốt — log hiện "Signature solving failed" rồi lặng lẽ lùi xuống bản mờ nhất.
/// Số hiệu bản yt-dlp chính là ngày phát hành (2026.12.12), nên tính tuổi rất gọn.
/// </summary>
public static class EngineVersion
{
    /// <summary>Quá số ngày này thì nhắc người dùng cập nhật.</summary>
    public const int StaleDays = 60;

    private static readonly Regex RxVersion = new(@"^\d{4}\.\d{2}\.\d{2}", RegexOptions.Compiled);

    public record Info(string Version, int AgeDays)
    {
        public bool Stale => AgeDays > StaleDays;
    }

    /// <summary>
    /// Hỏi yt-dlp xem nó là bản nào. Trả null khi không chạy được hoặc không đọc ra ngày —
    /// lúc đó im lặng, vì đây chỉ là việc phụ lúc mở app, không được phép làm phiền.
    /// Cố tình KHÔNG truyền --no-update: bản yt-dlp quá cũ có thể chưa biết tham số đó,
    /// mà đúng bản cũ mới là bản cần bắt. Lời cảnh báo của nó đi theo stderr nên stdout vẫn sạch.
    /// </summary>
    public static async Task<Info?> ReadAsync()
    {
        if (!AppPaths.EngineReady) return null;

        string text;
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = AppPaths.YtDlp,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                WorkingDirectory = AppPaths.AppRoot
            };
            psi.ArgumentList.Add("--version");

            using var p = Process.Start(psi);
            if (p is null) return null;

            var readOut = p.StandardOutput.ReadToEndAsync();
            _ = p.StandardError.ReadToEndAsync();   // không đọc là đầy ống dẫn rồi treo

            // --version trả lời tức thì; quá 15 giây nghĩa là có gì đó chặn (phần mềm diệt virus...)
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            try
            {
                await p.WaitForExitAsync(cts.Token);
            }
            catch (OperationCanceledException)
            {
                try { p.Kill(entireProcessTree: true); } catch { }
                return null;
            }

            text = (await readOut).Trim();
        }
        catch { return null; }

        var m = RxVersion.Match(text);
        if (!m.Success) return null;
        if (!DateTime.TryParseExact(m.Value, "yyyy.MM.dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var released)) return null;

        var age = (int)(DateTime.Today - released.Date).TotalDays;
        return new Info(m.Value, age < 0 ? 0 : age);
    }
}
