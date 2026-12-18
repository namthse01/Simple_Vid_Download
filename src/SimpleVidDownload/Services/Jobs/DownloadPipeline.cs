using System.IO;

namespace SimpleVidDownload.Services.Jobs;

/// <summary>Đầu vào của một lần tải — dùng chung cho cửa sổ chính và agent.</summary>
public record PipelineRequest
{
    public string Url { get; init; } = "";
    public string Folder { get; init; } = "";
    /// <summary>0 tốt nhất … 5 = MP3.</summary>
    public int Quality { get; init; }
    public bool Playlist { get; init; }

    /// <summary>Ứng dụng máy tính: --cookies-from-browser &lt;Browser&gt;.</summary>
    public bool UseCookieFromBrowser { get; init; }
    public string Browser { get; init; } = "edge";

    /// <summary>Agent: file cookie Netscape tạm (CookieFile) — thay cho header Cookie.</summary>
    public string? CookieFile { get; init; }

    /// <summary>Link bắt từ trình duyệt kèm header của phiên (Referer / User-Agent / Cookie).</summary>
    public CapturedLink? Captured { get; init; }
    /// <summary>Luồng tiếng đi cặp (hình–tiếng tách đôi) — có thì tải hai luồng rồi ghép.</summary>
    public CapturedLink? CapturedAudio { get; init; }

    /// <summary>Tên file (không đuôi). Rỗng thì yt-dlp đặt theo tiêu đề video.</summary>
    public string? TitleForFile { get; init; }
    /// <summary>0 = không nâng AI; 1080 / 1440 / 2160 = đích.</summary>
    public int UpscaleTarget { get; init; }
    /// <summary>Tên log theo tác vụ (logs\&lt;LogName&gt;.out.log). Null = tên theo giờ.</summary>
    public string? LogName { get; init; }
    /// <summary>Livestream: ghi MPEG-TS, dừng bằng StopLive() (research R13).</summary>
    public bool Live { get; init; }
    /// <summary>Tải về điện thoại (FR-030): ưu tiên H.264 + AAC ở mọi mức chất lượng.</summary>
    public bool ForPhone { get; init; }
}

/// <summary>Kết quả cuối của một lần tải.</summary>
public record PipelineResult
{
    public bool Success { get; init; }
    public bool Cancelled { get; init; }
    /// <summary>Mã lỗi theo contracts (UNSUPPORTED_URL, FRAGMENT_ONLY, MERGE_FAILED...); null khi thành công.</summary>
    public string? ErrorCode { get; init; }
    public string OutputPath { get; init; } = "";
    public string UpscaledPath { get; init; } = "";
    public string StdErr { get; init; } = "";
    /// <summary>Log ffmpeg khi ghép lỗi — cửa sổ chính hiện ra nhật ký.</summary>
    public string MergeLog { get; init; } = "";
    /// <summary>Chiều cao xin theo ô chất lượng (0 với MP3).</summary>
    public int RequestedHeight { get; init; }
    /// <summary>Chiều cao thật của file (ffprobe); 0 nếu không đọc được.</summary>
    public int ActualHeight { get; init; }
    /// <summary>Kết cục khâu AI: "" (không chạy), "upSkip", "upDone", "upFail".</summary>
    public string UpscaleOutcome { get; init; } = "";
}

/// <summary>
/// Luồng tải tách ra khỏi MainWindow (research R7) — một nguồn sự thật cho cả ứng dụng máy tính
/// lẫn agent của tiện ích trình duyệt:
///  - bật AI thì dò nguồn trước (ProbeMaxHeightAsync): nguồn có sẵn đích thì tải thẳng, khỏi AI;
///  - hình–tiếng tách đôi (Facebook): tải hai luồng vào file tạm rồi ghép bằng ffmpeg;
///  - file ra chỉ là mảnh rời (IsBareFragment) thì xoá và báo FRAGMENT_ONLY;
///  - hủy giữa chừng thì dọn .part / .hinh.* / .tieng.* của lần này.
/// Không phụ thuộc giao diện: chỉ phát sự kiện, nơi gọi tự hiển thị.
/// </summary>
public sealed class DownloadPipeline
{
    /// <summary>Mã giai đoạn (probing, fetching, dlVideo, dlAudio, merging, mergeAv, upscaling,
    /// upSplit, upJoin, recording, srcHasIt, srcNeedsAi, upSkip) kèm tham số cho chữ.</summary>
    public event Action<string, object[]>? Stage;
    /// <summary>Phần trăm (null = không xác định), tốc độ byte/s, giây còn lại.</summary>
    public event Action<double?, long?, int?>? Progress;
    /// <summary>Từng dòng log của yt-dlp.</summary>
    public event Action<string>? Line;
    /// <summary>Dòng trạng thái thô yt-dlp vừa in (cửa sổ chính hiện ở thanh trạng thái như trước).</summary>
    public event Action<string>? StatusText;

    private YtDlpRunner? _runner;
    private volatile bool _stopLive;
    private readonly List<string> _tempFiles = [];

    /// <summary>Dừng ghi livestream: kết thúc yt-dlp và giữ phần đã ghi (đổi sang .mp4).</summary>
    public void StopLive()
    {
        _stopLive = true;
        _runner?.Cancel();
    }

    /// <summary>Chiều cao xin theo ô chất lượng: 0→2160, 1→1440, 2→1080, 3→720, 4→480, 5 (MP3)→0.</summary>
    public static int RequestedHeightFor(int quality) => quality switch
    {
        0 => 2160, 1 => 1440, 2 => 1080, 3 => 720, 4 => 480, _ => 0
    };

    public async Task<PipelineResult> RunAsync(PipelineRequest req, CancellationToken ct)
    {
        var folder = req.Folder;
        Directory.CreateDirectory(folder);
        int requested = RequestedHeightFor(req.Quality);

        // Bật nâng cấp AI thì dò nguồn TRƯỚC: nếu nguồn vốn đã có sẵn độ phân giải đích thì
        // tải thẳng bản gốc — vừa nhanh vừa nét thật, hơn hẳn bản AI dựng lại.
        int? overrideHeight = null;
        int pendingUpscale = 0;
        if (req.UpscaleTarget > 0 && req.Quality != 5 && !req.Live)
        {
            Stage?.Invoke("probing", []);
            int maxH = await YtDlpRunner.ProbeMaxHeightAsync(
                req.Url, req.UseCookieFromBrowser, req.Browser, req.Captured, ct, req.CookieFile);
            if (ct.IsCancellationRequested) return new PipelineResult { Cancelled = true };

            if (maxH >= req.UpscaleTarget)
            {
                overrideHeight = req.UpscaleTarget;                       // có sẵn -> lấy thẳng
                requested = req.UpscaleTarget;
                Stage?.Invoke("srcHasIt", [req.UpscaleTarget]);
            }
            else
            {
                // không đủ (hoặc không dò được) -> tải bản tốt nhất rồi nâng
                pendingUpscale = req.UpscaleTarget;
                if (maxH > 0) Stage?.Invoke("srcNeedsAi", [maxH, req.UpscaleTarget]);
            }
        }

        var url = req.Url;
        var captured = req.Captured;
        var title = req.TitleForFile ?? "";

        PipelineResult result;
        if (req.CapturedAudio is not null && req.Quality != 5)
        {
            // Facebook tách hình và tiếng thành hai stream: tải cả hai rồi ghép lại
            result = await DownloadSplitAsync(req, url, req.CapturedAudio, folder, title, ct);
        }
        else
        {
            if (req.CapturedAudio is not null)
            {
                // chỉ lấy MP3 thì tải thẳng stream tiếng, khỏi động vào phần hình
                captured = req.CapturedAudio;
                url = captured.Url;
            }
            result = await DownloadSingleAsync(req, url, captured, folder, title, overrideHeight, ct);
        }

        result = result with { RequestedHeight = req.Quality == 5 ? 0 : requested };
        if (!result.Success) return result;

        // chiều cao thật để tiện ích báo "nguồn không có chất lượng này" (US2-AS2)
        if (!string.IsNullOrEmpty(result.OutputPath) && req.Quality != 5)
        {
            var info = await Upscaler.ProbeVideoAsync(result.OutputPath, CancellationToken.None);
            if (info is not null) result = result with { ActualHeight = info.Height };
        }

        // chỉ chạy AI khi bước dò nguồn đã kết luận là cần
        if (pendingUpscale > 0 && !string.IsNullOrEmpty(result.OutputPath))
            result = await RunUpscaleAsync(result, pendingUpscale, ct);

        return result;
    }

    private async Task<PipelineResult> DownloadSingleAsync(PipelineRequest req, string url, CapturedLink? captured,
        string folder, string title, int? overrideHeight, CancellationToken ct)
    {
        var args = YtDlpRunner.BuildDownloadArgs(
            url, folder, req.Quality, req.Playlist,
            req.UseCookieFromBrowser, req.Browser, captured, title, overrideHeight, req.CookieFile, req.Live, req.ForPhone);

        Stage?.Invoke(req.Live ? "recording" : "fetching", []);
        var r = await RunYtDlpAsync(args, req.LogName, ct);
        if (r is null) return Fail("DOWNLOAD_FAILED", "");

        if (req.Live && _stopLive) return await FinishLiveAsync(folder);

        if (r.Cancelled) { CleanUpPartials(); return new PipelineResult { Cancelled = true }; }
        if (!r.Success) return Fail(YtDlpRunner.MapError(r.StdErr) ?? "DOWNLOAD_FAILED", r.StdErr);

        if (string.IsNullOrEmpty(r.SavedPath) || !File.Exists(r.SavedPath))
            return new PipelineResult { Success = true, StdErr = r.StdErr };   // playlist: nhiều file, không có đường dẫn đơn

        // Chộp nhầm link khúc byte thì yt-dlp vẫn báo xong, nhưng file là mảnh rời
        // không mở được — nói thẳng chứ đừng báo thành công
        if (MediaFile.IsBareFragment(r.SavedPath))
        {
            try { File.Delete(r.SavedPath); } catch { }
            return Fail("FRAGMENT_ONLY", "");
        }
        return new PipelineResult { Success = true, OutputPath = r.SavedPath, StdErr = r.StdErr };
    }

    /// <summary>
    /// Hình và tiếng nằm ở hai link riêng (Facebook): tải từng phần vào file tạm rồi ghép bằng
    /// ffmpeg. Ghép chỉ là đóng gói lại, không mã hoá lại nên vài giây là xong.
    /// </summary>
    private async Task<PipelineResult> DownloadSplitAsync(PipelineRequest req, string videoUrl, CapturedLink audio,
        string folder, string title, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(title)) title = "video_" + DateTime.Now.ToString("yyyyMMdd_HHmmss");

        // file tạm cũ (cùng tên trang, video khác) mà còn nằm đó thì yt-dlp bỏ qua không tải -> ghép nhầm
        DeleteStaleTemps(folder, title);
        lock (_tempFiles)
        {
            _tempFiles.Add(Path.Combine(folder, title + ".hinh.*"));
            _tempFiles.Add(Path.Combine(folder, title + ".tieng.*"));
        }

        Stage?.Invoke("dlVideo", []);
        var vArgs = YtDlpRunner.BuildDownloadArgs(videoUrl, folder, req.Quality, false,
            req.UseCookieFromBrowser, req.Browser, req.Captured, title + ".hinh", null, req.CookieFile, forPhone: req.ForPhone);
        var rv = await RunYtDlpAsync(vArgs, req.LogName, ct);
        if (rv is null) return Fail("DOWNLOAD_FAILED", "");
        if (rv.Cancelled) { CleanUpPartials(); return new PipelineResult { Cancelled = true }; }
        if (!Landed(rv)) return Fail(YtDlpRunner.MapError(rv.StdErr) ?? "DOWNLOAD_FAILED", rv.StdErr);

        Stage?.Invoke("dlAudio", []);
        var aArgs = YtDlpRunner.BuildDownloadArgs(audio.Url, folder, req.Quality, false,
            req.UseCookieFromBrowser, req.Browser, audio, title + ".tieng", null, req.CookieFile, forPhone: req.ForPhone);
        var ra = await RunYtDlpAsync(aArgs, req.LogName, ct);
        if (ra is null) return Fail("DOWNLOAD_FAILED", "");
        if (ra.Cancelled) { CleanUpPartials(); return new PipelineResult { Cancelled = true }; }
        if (!Landed(ra)) return Fail(YtDlpRunner.MapError(ra.StdErr) ?? "DOWNLOAD_FAILED", ra.StdErr);

        Stage?.Invoke("mergeAv", []);
        Progress?.Invoke(null, null, null);
        var outPath = UniquePath(Path.Combine(folder, title + ".mp4"));
        var (ok, log) = await Ffmpeg.MergeAsync(rv.SavedPath, ra.SavedPath, outPath);
        if (!ok)
        {
            // giữ lại hai file tạm, ít ra người dùng còn phần hình
            return new PipelineResult { ErrorCode = "MERGE_FAILED", MergeLog = log };
        }

        try { File.Delete(rv.SavedPath); } catch { }
        try { File.Delete(ra.SavedPath); } catch { }
        lock (_tempFiles) _tempFiles.Clear();

        // bị hủy đúng lúc đang ghép (ffmpeg không hủy được) thì file đã ghép xong vẫn giữ
        return new PipelineResult { Success = true, OutputPath = outPath };
    }

    private async Task<PipelineResult> RunUpscaleAsync(PipelineResult done, int target, CancellationToken ct)
    {
        var path = done.OutputPath;
        var info = await Upscaler.ProbeVideoAsync(path, CancellationToken.None);
        if (info is not null && info.Height >= target)
        {
            Stage?.Invoke("upSkip", []);
            return done with { UpscaleOutcome = "upSkip" };
        }

        Stage?.Invoke("upscaling", []);
        Progress?.Invoke(0, null, null);
        var reporter = new Progress<UpscaleProgress>(p =>
        {
            if (p.Stage is "split" or "join") Stage?.Invoke(p.Stage == "split" ? "upSplit" : "upJoin", []);
            else if (p.Stage == "ai") Stage?.Invoke("upscaling", []);
            Progress?.Invoke(p.Percent, null, p.Eta is TimeSpan e ? (int)e.TotalSeconds : null);
        });

        string? outPath = null;
        try { outPath = await Upscaler.UpscaleAsync(path, target, reporter, ct); }
        catch { }

        if (outPath is not null && File.Exists(outPath))
            return done with { UpscaledPath = outPath, UpscaleOutcome = "upDone" };

        if (ct.IsCancellationRequested)
            return done with { Success = false, Cancelled = true, UpscaleOutcome = "" };

        // file tải về vẫn còn nguyên — chỉ khâu AI hỏng
        return done with { Success = false, ErrorCode = "UPSCALE_FAILED", UpscaleOutcome = "upFail" };
    }

    // ================= livestream =================

    /// <summary>
    /// Người dùng bấm Dừng: yt-dlp đã bị kết thúc, phần đã ghi nằm trong &lt;đích&gt;.part dạng MPEG-TS.
    /// Đổi sang .ts rồi đóng gói lại thành .mp4 (không mã hoá lại), xoá .ts.
    /// </summary>
    private async Task<PipelineResult> FinishLiveAsync(string folder)
    {
        Stage?.Invoke("merging", []);
        Progress?.Invoke(null, null, null);

        var dest = _runner?.Destinations.LastOrDefault();
        string? part = null;
        if (!string.IsNullOrEmpty(dest))
        {
            if (File.Exists(dest + ".part")) part = dest + ".part";
            else if (File.Exists(dest)) part = dest;
        }
        if (part is null) return Fail("DOWNLOAD_FAILED", "không thấy phần đã ghi");

        var stem = Path.Combine(Path.GetDirectoryName(dest!) ?? folder, Path.GetFileNameWithoutExtension(dest!));
        var ts = UniquePath(stem + ".ts");
        try { File.Move(part, ts); }
        catch (Exception ex) { return Fail("DOWNLOAD_FAILED", ex.Message); }

        var mp4 = UniquePath(stem + ".mp4");
        var (ok, log) = await Ffmpeg.RemuxAsync(ts, mp4);
        if (!ok) return new PipelineResult { Success = true, OutputPath = ts, MergeLog = log };   // ít ra còn file .ts phát được

        try { File.Delete(ts); } catch { }
        return new PipelineResult { Success = true, OutputPath = mp4 };
    }

    // ================= chạy yt-dlp =================

    /// <summary>
    /// Chạy yt-dlp; YouTube thỉnh thoảng hỏi "có phải robot không" với một lượt gọi lẻ (gặp thật:
    /// lần sau vài giây lại qua) → thử lại MỘT lần. Không lách gì cả: cùng lệnh, cùng mạng.
    /// </summary>
    private async Task<YtDlpResult?> RunYtDlpAsync(List<string> args, string? logName, CancellationToken ct)
    {
        var r = await RunYtDlpOnceAsync(args, logName, ct);
        if (r is { Success: false, Cancelled: false } && !ct.IsCancellationRequested && YtDlpRunner.LooksLikeBotCheck(r.StdErr))
        {
            Line?.Invoke("↻ YouTube: \"Sign in to confirm you're not a bot\" — thử lại sau 5 giây");
            try { await Task.Delay(5000, ct); } catch (OperationCanceledException) { return r; }
            r = await RunYtDlpOnceAsync(args, logName, ct);
        }
        return r;
    }

    private async Task<YtDlpResult?> RunYtDlpOnceAsync(List<string> args, string? logName, CancellationToken ct)
    {
        _runner = new YtDlpRunner();
        _runner.LineReceived += l => Line?.Invoke(l);
        _runner.ProgressDetail += (pct, speed, eta) => Progress?.Invoke(pct, speed, eta);
        _runner.StageCode += code => { Stage?.Invoke(code, []); Progress?.Invoke(null, null, null); };
        _runner.StageChanged += s => StatusText?.Invoke(s);

        using var reg = ct.Register(() => _runner?.Cancel());
        try
        {
            var r = await _runner.RunAsync(args, logName);
            lock (_tempFiles)
                foreach (var d in _runner.Destinations) _tempFiles.Add(d);
            return r;
        }
        catch (Exception ex)
        {
            Line?.Invoke("❌ " + ex.Message);
            return null;
        }
    }

    /// <summary>Dọn file dở dang của lần tải bị hủy: .part, .ytdl, mảnh HLS, file tạm hình/tiếng.</summary>
    private void CleanUpPartials()
    {
        List<string> items;
        lock (_tempFiles) items = _tempFiles.ToList();
        if (_runner is not null) items.AddRange(_runner.Destinations);

        foreach (var item in items.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                var dir = Path.GetDirectoryName(item);
                var name = Path.GetFileName(item);
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;

                if (name.Contains('*'))
                {
                    foreach (var f in Directory.GetFiles(dir, name)) TryDelete(f);
                    continue;
                }
                TryDelete(item + ".part");
                TryDelete(item + ".ytdl");
                foreach (var f in Directory.GetFiles(dir, name + ".part-Frag*")) TryDelete(f);
                // file tạm định dạng riêng của yt-dlp (.f137.mp4...) còn dở thì cũng là rác
                if (File.Exists(item) && System.Text.RegularExpressions.Regex.IsMatch(name, @"\.f\d+\.\w+$"))
                    TryDelete(item);
            }
            catch { }
        }
    }

    private static void TryDelete(string f)
    {
        try { if (File.Exists(f)) File.Delete(f); } catch { }
    }

    private static void DeleteStaleTemps(string folder, string title)
    {
        try
        {
            foreach (var stale in Directory.GetFiles(folder, title + ".hinh.*")
                         .Concat(Directory.GetFiles(folder, title + ".tieng.*")))
                TryDelete(stale);
        }
        catch { }
    }

    private static PipelineResult Fail(string code, string stdErr) =>
        new() { ErrorCode = code, StdErr = stdErr };

    /// <summary>yt-dlp báo xong VÀ file thật sự nằm trên đĩa.</summary>
    private static bool Landed(YtDlpResult r) =>
        r.Success && !string.IsNullOrEmpty(r.SavedPath) && File.Exists(r.SavedPath);

    /// <summary>Đã có file trùng tên thì thêm (2), (3)... chứ không ghi đè.</summary>
    public static string UniquePath(string path)
    {
        if (!File.Exists(path)) return path;
        var dir = Path.GetDirectoryName(path) ?? "";
        var stem = Path.GetFileNameWithoutExtension(path);
        var ext = Path.GetExtension(path);
        for (int i = 2; ; i++)
        {
            var p = Path.Combine(dir, $"{stem} ({i}){ext}");
            if (!File.Exists(p)) return p;
        }
    }
}
