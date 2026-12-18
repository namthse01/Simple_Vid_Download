using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace SimpleVidDownload.Services;

public class YtDlpResult
{
    public bool Cancelled { get; init; }
    public bool Success { get; init; }
    public int ExitCode { get; init; }
    public string StdErr { get; init; } = "";
    /// <summary>Tên file cuối cùng lấy được từ log (chỉ tên, để hiện cho người dùng).</summary>
    public string SavedFile { get; init; } = "";
    /// <summary>Đường dẫn đầy đủ tới file đã lưu — dùng cho nút "Mở video".</summary>
    public string SavedPath { get; init; } = "";
}

/// <summary>
/// Chạy yt-dlp và đọc tiến trình theo thời gian thực.
/// Hai chỗ dễ sập đã xử lý sẵn:
///  - Phải truyền --encoding utf-8 VÀ đọc luồng ra bằng UTF-8, nếu không tên tiếng Việt
///    trong log sẽ rụng hết dấu (yt-dlp mặc định ghi theo bảng mã ANSI của Windows).
///  - Tên file cuối phải lấy từ dòng "[Merger] Merging formats into", vì dòng
///    "Destination:" cuối cùng trỏ vào file tạm (.f251.webm) chứ không phải file cuối.
/// </summary>
public class YtDlpRunner
{
    private Process? _proc;
    private bool _cancelled;
    private readonly StringBuilder _out = new();
    private readonly StringBuilder _err = new();

    public event Action<string>? LineReceived;
    public event Action<double>? ProgressChanged;
    public event Action<string>? StageChanged;
    /// <summary>Tiến trình kèm tốc độ (byte/s) và thời gian còn lại (giây) — null nếu yt-dlp chưa biết.</summary>
    public event Action<double, long?, int?>? ProgressDetail;
    /// <summary>Mã giai đoạn (không phải chữ) cho agent: hiện chỉ có "merging".</summary>
    public event Action<string>? StageCode;

    private readonly List<string> _destinations = [];
    /// <summary>Mọi file đích yt-dlp đã báo trong lần chạy này — để dọn .part khi bị hủy.</summary>
    public IReadOnlyList<string> Destinations { get { lock (_destinations) return _destinations.ToList(); } }

    public bool IsRunning => _proc is { HasExited: false };

    private static readonly Regex RxPercent = new(@"\[download\]\s+([0-9.]+)%", RegexOptions.Compiled);
    // "[download]  42.5% of ~ 120.00MiB at    3.00MiB/s ETA 00:37"
    private static readonly Regex RxSpeed = new(@"\bat\s+([0-9.]+)\s*([KMGT]?)i?B/s", RegexOptions.Compiled);
    private static readonly Regex RxEta = new(@"\bETA\s+(\d+(?::\d+){1,2})", RegexOptions.Compiled);
    private static readonly Regex RxDestLine = new(@"^\[[^\]]+\] Destination:\s*(.+?)\s*$", RegexOptions.Compiled);
    private static readonly Regex RxStage = new(@"^\[(Merger|ExtractAudio|VideoConvertor|FixupM3u8)\]", RegexOptions.Compiled);
    // Multiline là bắt buộc: log có nhiều dòng, không có nó thì ^ $ chỉ khớp đầu/cuối cả chuỗi
    private static readonly Regex RxDestination = new(@"^\[[^\]]+\] Destination:\s*(.+?)\s*$",
        RegexOptions.Compiled | RegexOptions.Multiline);
    private static readonly Regex RxMerging = new(@"^\[Merger\] Merging formats into\s+""(.+?)""\s*$",
        RegexOptions.Compiled | RegexOptions.Multiline);
    private static readonly Regex RxAlready = new(@"^\[download\]\s+(.+?)\s+has already been downloaded",
        RegexOptions.Compiled | RegexOptions.Multiline);

    /// <param name="logName">
    /// Có thì log ghi dần vào logs\&lt;logName&gt;.out.log / .err.log (nối thêm — tác vụ tách hình/tiếng
    /// chạy hai lần vào cùng một log). Không có thì giữ tên theo giờ như cũ.
    /// </param>
    public async Task<YtDlpResult> RunAsync(IEnumerable<string> args, string? logName = null)
    {
        _cancelled = false;
        _out.Clear();
        _err.Clear();
        lock (_destinations) _destinations.Clear();

        StreamWriter? live = null;
        if (!string.IsNullOrEmpty(logName))
        {
            try
            {
                live = new StreamWriter(Path.Combine(AppPaths.LogDir, logName + ".out.log"), append: true,
                                        new UTF8Encoding(false)) { AutoFlush = true };
            }
            catch { live = null; }
        }

        var full = new List<string> { "--encoding", "utf-8" };
        full.AddRange(args);

        var psi = new ProcessStartInfo
        {
            FileName = AppPaths.YtDlp,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = AppPaths.AppRoot
        };
        foreach (var a in full) psi.ArgumentList.Add(a);
        await NetCheck.ApplyAsync(psi);   // --force-ipv4: IPv6 chập chờn làm chậm vài phút và gây 403 (NetCheck)

        // để yt-dlp thấy deno.exe + ffmpeg.exe (deno cần cho YouTube chất lượng cao)
        psi.Environment["PATH"] = AppPaths.EngineDir + ";" + Environment.GetEnvironmentVariable("PATH");

        _proc = new Process { StartInfo = psi, EnableRaisingEvents = true };

        _proc.OutputDataReceived += (_, e) =>
        {
            if (e.Data is null) return;
            lock (_out)
            {
                _out.AppendLine(e.Data);
                try { live?.WriteLine(e.Data); } catch { }
            }
            HandleLine(e.Data);
        };
        _proc.ErrorDataReceived += (_, e) =>
        {
            if (e.Data is null) return;
            lock (_err) _err.AppendLine(e.Data);
        };

        try
        {
            _proc.Start();
            _proc.BeginOutputReadLine();
            _proc.BeginErrorReadLine();
            await _proc.WaitForExitAsync();
        }
        catch
        {
            live?.Dispose();
            throw;
        }

        var exitCode = _proc.ExitCode;
        string outText, errText;
        lock (_out) outText = _out.ToString();
        lock (_err) errText = _err.ToString();

        if (live is not null)
        {
            lock (_out) live.Dispose();
            AppendErrLog(logName!, errText);
        }
        else
        {
            WriteLog(outText, errText);
        }

        var savedPath = ExtractSavedPath(outText);
        return new YtDlpResult
        {
            Cancelled = _cancelled,
            Success = !_cancelled && exitCode == 0,
            ExitCode = exitCode,
            StdErr = errText,
            SavedPath = savedPath,
            SavedFile = savedPath.Length > 0 ? Path.GetFileName(savedPath) : ""
        };
    }

    public void Cancel()
    {
        if (_proc is null || _proc.HasExited) return;
        _cancelled = true;
        try { _proc.Kill(entireProcessTree: true); }
        catch { }
    }

    private void HandleLine(string line)
    {
        LineReceived?.Invoke(line);

        var d = RxDestLine.Match(line);
        if (d.Success) lock (_destinations) _destinations.Add(d.Groups[1].Value);

        var m = RxPercent.Match(line);
        if (m.Success && double.TryParse(m.Groups[1].Value,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var pct))
        {
            ProgressChanged?.Invoke(pct);
            ProgressDetail?.Invoke(pct, ParseSpeed(line), ParseEta(line));
            return;
        }

        if (RxStage.IsMatch(line))
        {
            StageCode?.Invoke("merging");
            StageChanged?.Invoke(Loc.T("merging"));
            return;
        }

        var trimmed = line.Trim();
        if (trimmed.Length > 0)
            StageChanged?.Invoke(trimmed.Length > 110 ? trimmed[..110] + "..." : trimmed);
    }

    /// <summary>Dò đường dẫn file cuối cùng trong log. Thứ tự ưu tiên có chủ đích.</summary>
    private static string ExtractSavedPath(string log)
    {
        string saved = "";
        foreach (Match m in RxDestination.Matches(log)) saved = m.Groups[1].Value;
        // file đã có sẵn từ trước -> yt-dlp không ghi dòng Destination nào
        foreach (Match m in RxAlready.Matches(log)) saved = m.Groups[1].Value;
        // dòng Merger ghi đè: nó mới là file cuối, Destination cuối chỉ là file tạm (.f251.webm)
        foreach (Match m in RxMerging.Matches(log)) saved = m.Groups[1].Value;
        return saved;
    }

    private static long? ParseSpeed(string line)
    {
        var m = RxSpeed.Match(line);
        if (!m.Success || !double.TryParse(m.Groups[1].Value, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var v)) return null;
        double mul = m.Groups[2].Value switch
        {
            "K" => 1024, "M" => 1024d * 1024, "G" => 1024d * 1024 * 1024, "T" => 1024d * 1024 * 1024 * 1024, _ => 1
        };
        return (long)(v * mul);
    }

    private static int? ParseEta(string line)
    {
        var m = RxEta.Match(line);
        if (!m.Success) return null;
        int total = 0;
        foreach (var part in m.Groups[1].Value.Split(':'))
            total = total * 60 + int.Parse(part);
        return total;
    }

    private static void AppendErrLog(string logName, string errText)
    {
        if (errText.Length == 0) return;
        try { File.AppendAllText(Path.Combine(AppPaths.LogDir, logName + ".err.log"), errText, new UTF8Encoding(false)); }
        catch { }
    }

    /// <summary>Lỗi do yt-dlp không đọc được trang, chứ không phải mạng má gì.</summary>
    public static bool LooksUnsupported(string err) =>
        err.Contains("Unsupported URL", StringComparison.OrdinalIgnoreCase)
        || err.Contains("Unable to extract", StringComparison.OrdinalIgnoreCase)
        || err.Contains("No video formats", StringComparison.OrdinalIgnoreCase)
        || err.Contains("no suitable formats", StringComparison.OrdinalIgnoreCase)
        || err.Contains("There's no video", StringComparison.OrdinalIgnoreCase);

    private static readonly Regex RxHttpAuth = new(@"HTTP Error (401|403)\b", RegexOptions.Compiled);

    /// <summary>
    /// Đổi stderr của yt-dlp thành mã lỗi gửi cho tiện ích (contracts: bảng Mã lỗi).
    /// Không khớp gì thì null — nơi gọi tự dùng DOWNLOAD_FAILED.
    /// </summary>
    public static string? MapError(string stdErr)
    {
        if (string.IsNullOrEmpty(stdErr)) return null;
        if (stdErr.Contains("DRM", StringComparison.Ordinal)) return "DRM";
        if (stdErr.Contains("No space left", StringComparison.OrdinalIgnoreCase)
            || stdErr.Contains("[Errno 28]", StringComparison.Ordinal)
            || stdErr.Contains("Permission denied", StringComparison.OrdinalIgnoreCase)
            || stdErr.Contains("[Errno 13]", StringComparison.Ordinal)) return "DISK";
        if (LooksUnsupported(stdErr)) return "UNSUPPORTED_URL";
        if (RxHttpAuth.IsMatch(stdErr)) return "SESSION_EXPIRED";
        return null;
    }

    /// <summary>YouTube đòi xác nhận không phải robot (yt-dlp: "Sign in to confirm you’re not a bot").</summary>
    public static bool LooksLikeBotCheck(string stdErr) =>
        !string.IsNullOrEmpty(stdErr) && stdErr.Contains("not a bot", StringComparison.OrdinalIgnoreCase);

    private static void WriteLog(string outText, string errText)
    {
        try
        {
            var stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");
            File.WriteAllText(Path.Combine(AppPaths.LogDir, $"out_{stamp}.log"), outText, Encoding.UTF8);
            if (errText.Length > 0)
                File.WriteAllText(Path.Combine(AppPaths.LogDir, $"err_{stamp}.log"), errText, Encoding.UTF8);
        }
        catch { }
    }

    /// <summary>
    /// Hỏi nguồn xem có sẵn độ phân giải cao nhất là bao nhiêu (không tải gì cả).
    /// Trả về 0 nếu không xác định được.
    /// Dùng để khỏi phải nâng bằng AI khi nguồn vốn đã có sẵn bản nét hơn.
    /// </summary>
    public static async Task<int> ProbeMaxHeightAsync(
        string url, bool useCookie, string browser, CapturedLink? captured,
        CancellationToken ct = default, string? cookieFile = null)
        => (await ProbeAsync(url, useCookie, browser, captured, ct, cookieFile)).MaxHeight;

    /// <summary>Kết quả dò nguồn: chiều cao cao nhất, có phải phát trực tiếp không, tiêu đề.</summary>
    public record ProbeInfo(int MaxHeight, bool Live, string Title);

    public static async Task<ProbeInfo> ProbeAsync(
        string url, bool useCookie, string browser, CapturedLink? captured,
        CancellationToken ct = default, string? cookieFile = null)
    {
        var a = new List<string>
        {
            "--encoding", "utf-8", "--no-warnings", "--simulate", "--no-playlist",
            "-f", "bestvideo/best", "--print", "%(height)s|%(is_live)s|%(title)s"
        };
        if (useCookie) { a.Add("--cookies-from-browser"); a.Add(browser); }
        if (!string.IsNullOrEmpty(cookieFile)) { a.Add("--cookies"); a.Add(cookieFile); }
        if (captured != null && captured.Url == url)
        {
            if (!string.IsNullOrEmpty(captured.Referer)) { a.Add("--referer"); a.Add(captured.Referer); }
            if (!string.IsNullOrEmpty(captured.UserAgent)) { a.Add("--user-agent"); a.Add(captured.UserAgent); }
            if (string.IsNullOrEmpty(cookieFile) && !string.IsNullOrEmpty(captured.Cookie))
            { a.Add("--add-header"); a.Add("Cookie: " + captured.Cookie); }
        }
        a.Add(url);

        var psi = new ProcessStartInfo
        {
            FileName = AppPaths.YtDlp,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = AppPaths.AppRoot
        };
        foreach (var x in a) psi.ArgumentList.Add(x);
        await NetCheck.ApplyAsync(psi);
        psi.Environment["PATH"] = AppPaths.EngineDir + ";" + Environment.GetEnvironmentVariable("PATH");

        try
        {
            using var p = Process.Start(psi);
            if (p is null) return new ProbeInfo(0, false, "");
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(90));
            _ = p.StandardError.ReadToEndAsync(cts.Token);
            string outText;
            try
            {
                outText = await p.StandardOutput.ReadToEndAsync(cts.Token);
                await p.WaitForExitAsync(cts.Token);
            }
            catch
            {
                try { p.Kill(true); } catch { }
                return new ProbeInfo(0, false, "");
            }

            foreach (var line in outText.Split('\n'))
            {
                var parts = line.Trim().Split('|', 3);
                if (parts.Length < 3) continue;
                int.TryParse(parts[0], out var h);
                bool live = parts[1].Equals("True", StringComparison.OrdinalIgnoreCase);
                return new ProbeInfo(Math.Max(0, h), live, parts[2]);
            }
        }
        catch { }
        return new ProbeInfo(0, false, "");
    }

    /// <summary>Dựng tham số tải theo lựa chọn trên giao diện.</summary>
    /// <param name="overrideHeight">Nếu có, dùng chiều cao này thay cho mục chất lượng đã chọn.</param>
    /// <summary>Khớp mọi đuôi KHÔNG phải định dạng hình/tiếng (php, aspx, unknown_video...).</summary>
    private const string NotMediaExt =
        "^(?!(?:mp4|m4v|m4a|mov|webm|weba|mkv|mka|avi|wmv|flv|f4v|3gp|3g2|ts|mts|m2ts|"
        + "mpg|mpeg|ogg|ogv|oga|opus|mp3|aac|wav|flac)$).+$";

    private static readonly int[] PhoneHeights = [2160, 1440, 1080, 720, 480];

    public static List<string> BuildDownloadArgs(
        string url, string folder, int qualityIndex, bool playlist,
        bool useCookie, string browser, CapturedLink? captured, string? titleForFile,
        int? overrideHeight = null, string? cookieFile = null, bool live = false, bool forPhone = false)
    {
        var a = new List<string>
        {
            "--newline", "--no-mtime", "--windows-filenames",
            "--ffmpeg-location", AppPaths.EngineDir
        };

        var template = !string.IsNullOrEmpty(titleForFile)
            ? Path.Combine(folder, titleForFile + ".%(ext)s")
            : Path.Combine(folder, "%(title)s.%(ext)s");
        a.Add("-o");
        a.Add(template);

        // Chọn theo độ phân giải, và ƯU TIÊN CODEC cho dễ phát:
        //  - Từ 1440p trở lên YouTube chỉ có VP9 hoặc AV1 (H.264 dừng ở 1080p).
        //    Ưu tiên VP9 vì AV1 nhiều máy chưa có bộ giải mã, tải về sẽ không phát được.
        //  - Từ 1080p trở xuống ưu tiên H.264 (avc1) vì máy nào cũng phát được.
        //  - TIẾNG phải ưu tiên m4a (AAC). "bestaudio" trần vơ luôn Opus vì Opus nhẹ hơn ở cùng
        //    chất lượng, nhưng Opus NẰM TRONG MP4 thì nhiều trình phát cũ, TV và phần mềm dựng
        //    không đọc được — hỏng đúng cái mục tiêu "máy nào cũng phát được" ở trên.
        //    Đã đo 2026-12-16: tải YouTube ra 854x480 h264 + opus. Thêm acodec:m4a là ra aac.
        //    Trang nào không có m4a thì yt-dlp vẫn tự lùi về Opus, không gãy.
        // Ghép ra MP4 chỉ là đóng gói lại, KHÔNG mã hoá lại nên rất nhanh.
        void Video(int maxHeight, string codec)
        {
            a.AddRange([
                "-f", $"bestvideo[height<={maxHeight}]+bestaudio/best[height<={maxHeight}]/best",
                "-S", $"res:{maxHeight},vcodec:{codec},acodec:m4a",
                "--merge-output-format", "mp4"
            ]);
        }

        if (overrideHeight is int oh)
        {
            // dùng khi bật nâng cấp AI: đích do người dùng chọn quyết định, không theo ô chất lượng
            Video(oh, oh >= 1440 && !forPhone ? "vp9" : "avc1");
        }
        else
        {
            // Tải về điện thoại (FR-030): mức nào cũng ưu tiên H.264 vì iPhone không phát VP9 trong
            // Tệp / Ảnh. Từ 1440p trở lên YouTube không có H.264 thì yt-dlp tự lùi về VP9; cửa sổ gửi
            // sẽ cảnh báo iPhone và đề nghị chuyển định dạng.
            if (forPhone && qualityIndex is >= 0 and <= 4)
                Video(PhoneHeights[qualityIndex], "avc1");
            else switch (qualityIndex)
            {
                case 0: Video(2160, "vp9"); break;   // 4K nếu có, không có thì tự lùi xuống
                case 1: Video(1440, "vp9"); break;
                case 2: Video(1080, "avc1"); break;
                case 3: Video(720, "avc1"); break;
                case 4: Video(480, "avc1"); break;
                case 5:
                    a.AddRange(["-x", "--audio-format", "mp3", "--audio-quality", "0"]);
                    break;
            }
        }

        if (!playlist) a.Add("--no-playlist");

        // Nhiều máy chủ phát video qua một script: ".../remote_control.php?file=abc.mp4".
        // yt-dlp suy đuôi file từ đường dẫn thành "php" rồi từ chối ghi vì lý do an toàn
        // ("extracted extension is unusual"). Đổi mọi đuôi không phải media thành mp4 ngay sau
        // khi chọn định dạng, trước khi đặt tên file. Cơ chế an toàn của yt-dlp vẫn bật
        // nguyên — thậm chí chặt hơn: link đuôi .bat giả làm video cũng chỉ ra được .mp4.
        a.AddRange(["--replace-in-metadata", "video:ext", NotMediaExt, "mp4"]);

        // Livestream: ghi dạng MPEG-TS — cắt ngang lúc nào phần đã ghi cũng phát được (research R13)
        if (live) a.Add("--hls-use-mpegts");

        if (useCookie)
        {
            a.Add("--cookies-from-browser");
            a.Add(browser);
        }

        // Cookie từ tiện ích đi qua file tạm, không lên dòng lệnh (dòng lệnh tiến trình khác đọc được)
        if (!string.IsNullOrEmpty(cookieFile))
        {
            a.Add("--cookies");
            a.Add(cookieFile);
        }

        // link bắt từ trình duyệt: gắn đúng header của phiên đó để máy chủ không chặn
        if (captured != null && captured.Url == url)
        {
            if (!string.IsNullOrEmpty(captured.Referer)) { a.Add("--referer"); a.Add(captured.Referer); }
            if (!string.IsNullOrEmpty(captured.UserAgent)) { a.Add("--user-agent"); a.Add(captured.UserAgent); }
            // đã có file cookie thì thôi gắn header Cookie (nhánh cũ chỉ còn cho ứng dụng máy tính)
            if (string.IsNullOrEmpty(cookieFile) && !string.IsNullOrEmpty(captured.Cookie))
            { a.Add("--add-header"); a.Add("Cookie: " + captured.Cookie); }
        }

        a.Add(url);
        return a;
    }
}
