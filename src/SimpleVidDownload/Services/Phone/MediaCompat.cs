using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;

namespace SimpleVidDownload.Services.Phone;

/// <summary>Kết quả ffprobe cho một file (research R10).</summary>
public sealed record MediaProbe(bool HasVideo, string VCodec, string ACodec, double Duration, bool IosOk, bool AndroidOk,
    bool VideoOkEverywhere);

/// <summary>
/// Định dạng phát được trên điện thoại (FR-022) và ảnh thu nhỏ cho trang điện thoại:
///  - ffprobe → IosOk / AndroidOk;
///  - ffmpeg chụp một khung ở 10 % thời lượng làm ảnh thu nhỏ;
///  - chuyển sang H.264/AAC (.mp4, faststart) thành file mới, file gốc giữ nguyên.
/// </summary>
public static class MediaCompat
{
    private static string FfprobeExe => Path.Combine(AppPaths.EngineDir, "ffprobe.exe");

    private static readonly string[] IosContainers = [".mp4", ".mov", ".m4v"];
    private static readonly string[] AndroidContainers = [".mp4", ".m4v", ".mov", ".webm", ".mkv", ".3gp"];
    private static readonly string[] IosVideo = ["h264", "hevc"];
    private static readonly string[] AndroidVideo = ["h264", "hevc", "vp8", "vp9", "av1"];
    private static readonly string[] IosAudio = ["aac", "mp3", "alac", "ac3", "eac3"];
    private static readonly string[] AndroidAudio = ["aac", "mp3", "opus", "vorbis", "flac"];

    /// <summary>Mục vừa Ready: dò định dạng + chụp ảnh thu nhỏ ở nền, xong thì báo cửa sổ vẽ lại.</summary>
    public static async Task AnalyzeAsync(PhoneSession s, PhoneItem item)
    {
        string? path;
        string id;
        lock (s.Sync) { path = item.Path; id = item.Id; }
        if (path is null) return;
        try
        {
            var info = await ProbeAsync(path);
            if (info is not null)
            {
                lock (s.Sync)
                {
                    item.IosOk = info.IosOk;
                    item.AndroidOk = info.AndroidOk;
                }
                s.Notify();
                if (info.HasVideo)
                {
                    var dir = s.TempDir ?? s.EnsureTempDir();
                    var jpg = await MakeThumbAsync(path, info.Duration, Path.Combine(dir, id + ".jpg"));
                    if (jpg is not null)
                    {
                        lock (s.Sync) item.Thumb = jpg;
                        s.Notify();
                    }
                }
            }
        }
        catch (Exception ex) { PhoneHub.Log("phân tích mục: " + ex.GetType().Name); }
    }

    /// <summary>ffprobe -show_entries format=format_name:stream=codec_type,codec_name -of json (+ duration).</summary>
    public static async Task<MediaProbe?> ProbeAsync(string path, CancellationToken ct = default)
    {
        if (!File.Exists(FfprobeExe)) return null;
        var (code, stdout) = await RunAsync(FfprobeExe,
        [
            "-v", "error", "-show_entries", "format=format_name,duration:stream=codec_type,codec_name",
            "-of", "json", path,
        ], null, ct);
        if (code != 0 || stdout.Length == 0) return null;

        try
        {
            using var doc = JsonDocument.Parse(stdout);
            var root = doc.RootElement;
            string v = "", a = "";
            if (root.TryGetProperty("streams", out var streams))
            {
                foreach (var st in streams.EnumerateArray())
                {
                    var type = st.TryGetProperty("codec_type", out var t) ? t.GetString() : "";
                    var name = st.TryGetProperty("codec_name", out var n) ? n.GetString() ?? "" : "";
                    // ảnh bìa (mjpeg/png) trong file nhạc không phải hình video
                    if (type == "video" && v.Length == 0 && name is not ("mjpeg" or "png")) v = name;
                    if (type == "audio" && a.Length == 0) a = name;
                }
            }
            double dur = 0;
            if (root.TryGetProperty("format", out var fmt) && fmt.TryGetProperty("duration", out var d))
                double.TryParse(d.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out dur);

            var ext = Path.GetExtension(path).ToLowerInvariant();
            bool hasVideo = v.Length > 0;
            bool iosAudio = a.Length == 0 || IosAudio.Contains(a) || a.StartsWith("pcm_");
            bool androidAudio = a.Length == 0 || AndroidAudio.Contains(a) || a.StartsWith("pcm_");
            bool ios, android;
            if (hasVideo)
            {
                ios = IosContainers.Contains(ext) && IosVideo.Contains(v) && iosAudio;
                android = AndroidContainers.Contains(ext) && AndroidVideo.Contains(v) && androidAudio;
            }
            else
            {
                // file chỉ có tiếng: iPhone đọc mp3 / m4a / aac / wav / flac, Android đọc gần như hết
                ios = (iosAudio || a == "flac") && a.Length > 0;
                android = androidAudio && a.Length > 0;
            }
            return new MediaProbe(hasVideo, v, a, dur, ios, android, hasVideo && IosVideo.Contains(v));
        }
        catch { return null; }
    }

    /// <summary>ffmpeg -ss &lt;10% thời lượng&gt; -i file -frames:v 1 -vf scale=480:-2 out.jpg</summary>
    public static async Task<string?> MakeThumbAsync(string path, double duration, string outJpg)
    {
        var at = duration > 0 ? duration * 0.1 : 1;
        var (code, _) = await RunAsync(Ffmpeg.Exe,
        [
            "-y", "-hide_banner", "-loglevel", "error",
            "-ss", at.ToString("0.###", CultureInfo.InvariantCulture), "-i", path,
            "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", outJpg,
        ], null, CancellationToken.None);
        return code == 0 && File.Exists(outJpg) ? outJpg : null;
    }

    /// <summary>
    /// Chuyển sang định dạng phổ thông (FR-022): hình đã đạt (H.264/HEVC) mà tiếng chưa → chỉ mã hoá
    /// lại tiếng; còn lại → libx264 + AAC. Luôn +faststart. Ra "&lt;tên&gt; (điện thoại).mp4" cạnh file gốc
    /// (hoặc trong thư mục tạm của phiên khi là bản tạm). Trả đường dẫn file mới, null nếu lỗi.
    /// </summary>
    public static async Task<string?> ConvertAsync(string source, string outDir, IProgress<double>? progress,
        CancellationToken ct)
    {
        var info = await ProbeAsync(source, ct);
        var stem = Path.GetFileNameWithoutExtension(source);
        var dest = Jobs.DownloadPipeline.UniquePath(Path.Combine(outDir, stem + " (điện thoại).mp4"));

        var args = new List<string> { "-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-i", source };
        if (info is { VideoOkEverywhere: true })
            args.AddRange(["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k"]);
        else
            args.AddRange(["-map", "0:v:0?", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k"]);
        args.AddRange(["-movflags", "+faststart", dest]);

        double total = info?.Duration ?? 0;
        void OnLine(string line)
        {
            // -progress: out_time_us=12345678 (bản cũ ghi out_time_ms nhưng cũng là micro giây)
            if (total <= 0) return;
            int eq = line.IndexOf('=');
            if (eq < 0) return;
            var key = line[..eq];
            if (key is not ("out_time_us" or "out_time_ms")) return;
            if (long.TryParse(line[(eq + 1)..], out var us) && us >= 0)
                progress?.Report(Math.Clamp(us / 1e6 / total, 0, 1));
        }

        var (code, _) = await RunAsync(Ffmpeg.Exe, args, OnLine, ct);
        if (code == 0 && File.Exists(dest)) return dest;
        try { if (File.Exists(dest)) File.Delete(dest); } catch { }
        return null;
    }

    /// <summary>
    /// File tiện ích gửi lên (bộ máy tải trong trình duyệt ra MP4 phân mảnh — thời lượng 0, không tua được,
    /// nhiều trình phát trên điện thoại không mở — hoặc MPEG-TS thô) → MP4 thường ai cũng mở:
    /// hình H.264 8-bit chép nguyên, HEVC chép + thẻ hvc1 (iPhone không phát thẻ hev1), còn lại → libx264;
    /// tiếng AAC / MP3 chép nguyên, còn lại → AAC; luôn +faststart. Thường chỉ chép lại nên mất vài giây.
    /// Ra "&lt;destStem&gt;.mp4" (".m4a" nếu chỉ có tiếng). Null nếu không dò được hoặc ffmpeg lỗi.
    /// </summary>
    public static async Task<string?> PrepareForPhoneAsync(string source, string destStem, IProgress<double>? progress,
        CancellationToken ct)
    {
        if (!File.Exists(FfprobeExe) || !File.Exists(Ffmpeg.Exe)) return null;
        var (pc, pout) = await RunAsync(FfprobeExe,
        [
            "-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,pix_fmt", "-of", "json", source,
        ], null, ct);
        if (pc != 0 || pout.Length == 0) return null;

        string v = "", pix = "", a = "";
        double total = 0;
        try
        {
            using var doc = JsonDocument.Parse(pout);
            var root = doc.RootElement;
            if (root.TryGetProperty("streams", out var streams))
                foreach (var st in streams.EnumerateArray())
                {
                    var type = st.TryGetProperty("codec_type", out var t) ? t.GetString() : "";
                    var name = st.TryGetProperty("codec_name", out var n) ? n.GetString() ?? "" : "";
                    if (type == "video" && v.Length == 0 && name is not ("mjpeg" or "png"))
                    {
                        v = name;
                        pix = st.TryGetProperty("pix_fmt", out var pf) ? pf.GetString() ?? "" : "";
                    }
                    if (type == "audio" && a.Length == 0) a = name;
                }
            if (root.TryGetProperty("format", out var fmt) && fmt.TryGetProperty("duration", out var d))
                double.TryParse(d.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out total);
        }
        catch { return null; }
        if (v.Length == 0 && a.Length == 0) return null;

        var dest = Jobs.DownloadPipeline.UniquePath(destStem + (v.Length > 0 ? ".mp4" : ".m4a"));
        bool pix8 = pix is "" or "yuv420p" or "yuvj420p";
        var args = new List<string> { "-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-i", source };
        if (v.Length > 0) args.AddRange(["-map", "0:v:0"]);
        if (a.Length > 0) args.AddRange(["-map", "0:a:0"]);
        string how;
        if (v.Length == 0) how = "";
        else if (v == "h264" && pix8) { args.AddRange(["-c:v", "copy"]); how = "h264 chép"; }
        else if (v == "hevc" && (pix8 || pix == "yuv420p10le")) { args.AddRange(["-c:v", "copy", "-tag:v", "hvc1"]); how = "hevc chép + hvc1"; }
        else
        {
            args.AddRange(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]);
            how = v + " → h264";
        }
        if (a.Length > 0)
        {
            if (a is "aac" or "mp3") args.AddRange(["-c:a", "copy"]);
            else { args.AddRange(["-c:a", "aac", "-b:a", "192k"]); how += (how.Length > 0 ? ", " : "") + a + " → aac"; }
        }
        args.AddRange(["-movflags", "+faststart", dest]);
        PhoneHub.Log($"chuẩn hoá file gửi lên: {(v.Length > 0 ? v : "không hình")}/{(a.Length > 0 ? a : "không tiếng")}"
            + (how.Length > 0 ? " (" + how + ")" : ""));

        void OnLine(string line)
        {
            if (total <= 0) return;
            int eq = line.IndexOf('=');
            if (eq < 0) return;
            if (line[..eq] is not ("out_time_us" or "out_time_ms")) return;
            if (long.TryParse(line[(eq + 1)..], out var us) && us >= 0)
                progress?.Report(Math.Clamp(us / 1e6 / total, 0, 1));
        }

        var (code, _) = await RunAsync(Ffmpeg.Exe, args, OnLine, ct);
        if (code == 0 && File.Exists(dest) && new FileInfo(dest).Length > 0) return dest;
        try { if (File.Exists(dest)) File.Delete(dest); } catch { }
        return null;
    }

    private static async Task<(int code, string stdout)> RunAsync(string exe, IEnumerable<string> args,
        Action<string>? onLine, CancellationToken ct)
    {
        var psi = new ProcessStartInfo
        {
            FileName = exe,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = AppPaths.AppRoot,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        try
        {
            using var p = Process.Start(psi);
            if (p is null) return (-1, "");
            using var reg = ct.Register(() => { try { p.Kill(true); } catch { } });
            var err = p.StandardError.ReadToEndAsync(CancellationToken.None);
            var sb = new StringBuilder();
            string? line;
            while ((line = await p.StandardOutput.ReadLineAsync(CancellationToken.None)) is not null)
            {
                sb.AppendLine(line);
                onLine?.Invoke(line);
            }
            await p.WaitForExitAsync(CancellationToken.None);
            await err;
            return (ct.IsCancellationRequested ? -1 : p.ExitCode, sb.ToString());
        }
        catch { return (-1, ""); }
    }
}
