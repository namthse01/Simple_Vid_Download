using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace SimpleVidDownload.Services.Jobs;

/// <summary>
/// Hàng đợi tải của agent: chạy tối đa MaxParallel tác vụ cùng lúc, phần còn lại xếp hàng.
/// Mỗi tác vụ: ghi file cookie tạm → DownloadPipeline → luôn xoá file cookie.
///
/// Journal AppRoot\jobs.json chỉ ghi kết quả (không cookie, không header) để báo lại cho tiện ích
/// khi trình duyệt mở lại sau khi đã đóng giữa chừng (FR-033c).
/// </summary>
public sealed class JobQueue
{
    private sealed class Job
    {
        public JobRequest? Request;          // null với tác vụ nạp lại từ journal
        public JobSnapshot Snap = new();
        public CancellationTokenSource? Cts;
        public DownloadPipeline? Pipeline;
        public long LastEmit;
        public bool Running;
        public long LiveStartedAt;
    }

    private readonly object _lock = new();
    private readonly Dictionary<string, Job> _jobs = new();
    private int _maxParallel = 3;

    /// <summary>Mỗi lần trạng thái tác vụ đổi (tối đa 4 lần/giây/tác vụ; luôn phát khi đổi state).</summary>
    public event Action<JobSnapshot>? Updated;

    /// <summary>Ghi chú vận hành (không bao giờ có cookie) cho logs\agent.log.</summary>
    public event Action<string>? Log;

    public static string JournalPath => Path.Combine(AppPaths.AppRoot, "jobs.json");

    private static readonly Regex SafeId = new(@"^[A-Za-z0-9][A-Za-z0-9\-]{0,99}$", RegexOptions.Compiled);
    public static bool IsValidJobId(string id) => SafeId.IsMatch(id ?? "");

    public int MaxParallel
    {
        get => _maxParallel;
        set
        {
            _maxParallel = Math.Clamp(value, 1, 5);
            Pump();
        }
    }

    /// <summary>Còn tác vụ chưa kết thúc (agent chưa được tự thoát).</summary>
    public bool HasUnfinished
    {
        get { lock (_lock) return _jobs.Values.Any(j => !j.Snap.IsFinal); }
    }

    public List<JobSnapshot> List()
    {
        lock (_lock) return _jobs.Values.Select(j => j.Snap).OrderBy(s => s.CreatedAt).ToList();
    }

    /// <summary>Tác vụ tiện ích chưa xác nhận đã nhận kết quả — trả kèm hello.</summary>
    public List<JobSnapshot> Unacked()
    {
        lock (_lock) return _jobs.Values.Select(j => j.Snap).Where(s => !s.Acked).OrderBy(s => s.CreatedAt).ToList();
    }

    public JobSnapshot? Get(string jobId)
    {
        lock (_lock) return _jobs.TryGetValue(jobId, out var j) ? j.Snap : null;
    }

    // ================= tạo tác vụ =================

    /// <summary>
    /// Nhận yêu cầu từ tiện ích. Trùng jobId thì trả tác vụ cũ (chống gửi trùng).
    /// Playlist: bung bằng yt-dlp --flat-playlist -J thành các tác vụ con "&lt;jobId&gt;-&lt;n&gt;";
    /// tác vụ cha không tự tải và xong ngay.
    /// </summary>
    public async Task<(string jobId, List<string>? children)> CreateAsync(JobRequest req, CancellationToken ct)
    {
        lock (_lock)
        {
            if (_jobs.TryGetValue(req.JobId, out var existing))
                return (existing.Snap.JobId, ChildrenOf(req.JobId));
        }

        if (req.Playlist && req.Source.Type == "page")
        {
            var entries = await ExpandPlaylistAsync(req, ct);
            if (entries.Count > 0)
            {
                var children = new List<string>();
                lock (_lock)
                {
                    var parent = NewJob(req) with
                    {
                        State = JobState.Done,
                        Title = string.IsNullOrEmpty(req.Title) ? entries[0].playlistTitle : req.Title,
                        FinishedAt = JobJson.Now(),
                    };
                    _jobs[req.JobId] = new Job { Request = req, Snap = parent };

                    for (int i = 0; i < entries.Count; i++)
                    {
                        var (url, title, _) = entries[i];
                        var childReq = req with
                        {
                            JobId = $"{req.JobId}-{i + 1}",
                            Source = new JobSource { Type = "page", Url = url },
                            Title = title,
                            Playlist = false,
                        };
                        _jobs[childReq.JobId] = new Job
                        {
                            Request = childReq,
                            Snap = NewJob(childReq) with { ParentJobId = req.JobId },
                        };
                        children.Add(childReq.JobId);
                    }
                }
                Emit(req.JobId, force: true);
                foreach (var c in children) Emit(c, force: true);
                SaveJournal();
                Pump();
                return (req.JobId, children);
            }
            // không bung được (không phải playlist / lỗi) -> tải như một video thường
            req = req with { Playlist = false };
        }

        lock (_lock) _jobs[req.JobId] = new Job { Request = req, Snap = NewJob(req) };
        Emit(req.JobId, force: true);
        SaveJournal();
        Pump();
        return (req.JobId, null);
    }

    private List<string>? ChildrenOf(string jobId)
    {
        var kids = _jobs.Values.Where(j => j.Snap.ParentJobId == jobId).Select(j => j.Snap.JobId).ToList();
        return kids.Count > 0 ? kids : null;
    }

    private static JobSnapshot NewJob(JobRequest req) => new()
    {
        JobId = req.JobId,
        State = JobState.Queued,
        Stage = "",
        Title = req.Title,
        Url = req.Source.Url,
        RequestedHeight = DownloadPipeline.RequestedHeightFor(req.Quality),
        CreatedAt = JobJson.Now(),
        Live = req.Live,
        Incognito = req.Incognito,
    };

    private async Task<List<(string url, string title, string playlistTitle)>> ExpandPlaylistAsync(
        JobRequest req, CancellationToken ct)
    {
        var list = new List<(string, string, string)>();
        string? cookie = null;
        try
        {
            cookie = CookieFile.Write(req.JobId + "-pl", req.Session?.Cookies);
            var psi = new ProcessStartInfo
            {
                FileName = AppPaths.YtDlp,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
                WorkingDirectory = AppPaths.AppRoot,
            };
            foreach (var a in new[] { "--encoding", "utf-8", "--no-warnings", "--flat-playlist", "-J" })
                psi.ArgumentList.Add(a);
            if (cookie is not null) { psi.ArgumentList.Add("--cookies"); psi.ArgumentList.Add(cookie); }
            psi.ArgumentList.Add(req.Source.Url);
            await NetCheck.ApplyAsync(psi);
            psi.Environment["PATH"] = AppPaths.EngineDir + ";" + Environment.GetEnvironmentVariable("PATH");

            using var p = Process.Start(psi);
            if (p is null) return list;
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromMinutes(2));
            _ = p.StandardError.ReadToEndAsync(cts.Token);
            var json = await p.StandardOutput.ReadToEndAsync(cts.Token);
            await p.WaitForExitAsync(cts.Token);

            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var plTitle = root.TryGetProperty("title", out var tt) ? tt.GetString() ?? "" : "";
            if (!root.TryGetProperty("entries", out var entries) || entries.ValueKind != JsonValueKind.Array)
                return list;
            foreach (var e in entries.EnumerateArray())
            {
                string? url = e.TryGetProperty("url", out var u) ? u.GetString() : null;
                if (string.IsNullOrEmpty(url) || !url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                    url = e.TryGetProperty("webpage_url", out var w) ? w.GetString() : url;
                if (string.IsNullOrEmpty(url) || !url.StartsWith("http", StringComparison.OrdinalIgnoreCase)) continue;
                var title = e.TryGetProperty("title", out var t) ? t.GetString() ?? "" : "";
                list.Add((url, MediaSniffer.SafeFileName(title), plTitle));
            }
        }
        catch (Exception ex) { Log?.Invoke("playlist: " + ex.Message); }
        finally
        {
            if (cookie is not null) CookieFile.Delete(req.JobId + "-pl");
        }
        return list;
    }

    // ================= chạy =================

    private void Pump()
    {
        List<Job> start = [];
        lock (_lock)
        {
            int running = _jobs.Values.Count(j => j.Running);
            foreach (var j in _jobs.Values.Where(j => j.Snap.State == JobState.Queued && !j.Running)
                         .OrderBy(j => j.Snap.CreatedAt).ThenBy(j => j.Snap.JobId, StringComparer.Ordinal))
            {
                if (running >= _maxParallel) break;
                if (j.Request is null) continue;
                j.Running = true;
                running++;
                start.Add(j);
            }
        }
        foreach (var j in start) _ = RunJobAsync(j);
    }

    private async Task RunJobAsync(Job job)
    {
        var req = job.Request!;
        var cts = new CancellationTokenSource();
        var pipe = new DownloadPipeline();
        lock (_lock)
        {
            job.Cts = cts;
            job.Pipeline = pipe;
            job.LiveStartedAt = req.Live ? Environment.TickCount64 : 0;
        }
        Update(job, s => s with
        {
            State = JobState.Running, Stage = req.Live ? "recording" : "fetching",
            Progress = null, SpeedBps = null, EtaSec = null, ErrorCode = null, FinishedAt = null,
            OutputPath = "", UpscaledPath = "", ActualHeight = 0, Acked = false,
        }, force: true);
        Log?.Invoke($"start {req.JobId} ({req.Source.Type}{(req.Live ? ", live" : "")})");

        // log mới cho lần chạy này (thử lại thì không trộn log cũ)
        try { File.Delete(Path.Combine(AppPaths.LogDir, req.JobId + ".out.log")); } catch { }
        try { File.Delete(Path.Combine(AppPaths.LogDir, req.JobId + ".err.log")); } catch { }

        pipe.Stage += (code, args) =>
        {
            var state = code switch
            {
                "merging" or "mergeAv" => JobState.Merging,
                "upscaling" or "upSplit" or "upJoin" => JobState.Upscaling,
                _ => JobState.Running,
            };
            Update(job, s => s with { Stage = code, StageArgs = args.ToList(), State = state });
        };
        pipe.Progress += (pct, speed, eta) =>
            Update(job, s => s with { Progress = pct, SpeedBps = speed, EtaSec = eta });

        // livestream: đếm giây đã ghi
        using var liveTimer = req.Live
            ? new Timer(_ => Update(job, s => s with
            {
                LiveElapsedSec = (int)((Environment.TickCount64 - job.LiveStartedAt) / 1000),
                Progress = null,
            }), null, 1000, 1000)
            : null;

        // Tải về điện thoại (spec 002): phiên gửi mở ngay lúc bắt đầu chạy, mục Preparing; tải vào
        // thư mục tạm của phiên. Đóng cửa sổ gửi giữa chừng = hủy tác vụ.
        Phone.PhoneSession? phone = null;
        void OnPhoneEnded(Phone.PhoneSession _) { try { cts.Cancel(); } catch (ObjectDisposedException) { } }
        if (req.ToPhone && !req.Live)
        {
            try
            {
                phone = await OpenPhoneAsync(job, req);
                phone.Ended += OnPhoneEnded;
                pipe.Progress += (pct, _, _) => phone.SetProgress(req.JobId, pct is double p ? p / 100 : null);
            }
            catch (Exception ex)
            {
                Log?.Invoke($"lỗi mở phiên gửi {req.JobId}: {ex.GetType().Name}");
                phone = null;
            }
        }

        PipelineResult result;
        string? cookiePath = null;
        try
        {
            cookiePath = CookieFile.Write(req.JobId, req.Session?.Cookies);
            var preq = BuildPipelineRequest(req, cookiePath);
            if (phone is not null) preq = preq with { Folder = phone.EnsureTempDir(), ForPhone = true };
            result = await pipe.RunAsync(preq, cts.Token);
        }
        catch (Exception ex)
        {
            Log?.Invoke($"lỗi {req.JobId}: {ex.GetType().Name}: {ex.Message}");
            result = new PipelineResult { ErrorCode = "DOWNLOAD_FAILED", StdErr = ex.Message };
        }
        finally
        {
            CookieFile.Delete(req.JobId);
        }

        var final = result.Cancelled ? JobState.Cancelled
            : result.Success ? JobState.Done
            : JobState.Failed;
        Update(job, s => s with
        {
            State = final,
            Stage = final == JobState.Done ? "" : s.Stage,
            Progress = final == JobState.Done ? 100 : s.Progress,
            SpeedBps = null,
            EtaSec = null,
            OutputPath = result.OutputPath,
            UpscaledPath = result.UpscaledPath,
            RequestedHeight = result.RequestedHeight,
            ActualHeight = result.ActualHeight,
            ErrorCode = final == JobState.Failed ? (result.ErrorCode ?? "DOWNLOAD_FAILED")
                      : final == JobState.Cancelled ? "CANCELLED" : null,
            FinishedAt = JobJson.Now(),
        }, force: true);
        Log?.Invoke($"end {req.JobId}: {final} {result.ErrorCode}");

        if (phone is not null)
        {
            phone.Ended -= OnPhoneEnded;
            if (phone.State != Phone.SessionState.Ended)
            {
                var path = result.UpscaleOutcome == "upDone" && File.Exists(result.UpscaledPath)
                    ? result.UpscaledPath : result.OutputPath;
                if (final == JobState.Done && !string.IsNullOrEmpty(path))
                {
                    var bad = phone.SetReady(req.JobId, path);
                    if (bad is not null) Log?.Invoke($"phiên gửi {phone.Id}: file của {req.JobId} không gửi được ({bad})");
                }
                else
                {
                    phone.SetFailed(req.JobId, final == JobState.Cancelled ? "CANCELLED" : result.ErrorCode ?? "DOWNLOAD_FAILED");
                }
            }
            else if (phone.TempDir is { } dir)
            {
                // phiên đóng giữa lúc yt-dlp còn ghi → End() chưa xoá được thư mục; giờ tải đã dừng thì xoá
                // (thư mục tạm của phiên chỉ chứa bản tạm của ứng dụng — file của tiện ích không nằm ở đây)
                try { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); } catch { }
            }
        }

        lock (_lock)
        {
            job.Running = false;
            job.Cts = null;
            job.Pipeline = null;
        }
        cts.Dispose();
        SaveJournal();
        Pump();
    }

    /// <summary>
    /// Mở (hoặc dùng lại) phiên gửi của agent cho tác vụ toPhone: mục Preparing (Temp, Owner App,
    /// Key = jobId). Giữ lại trên máy tính → file chuyển sang Folder của tác vụ, outputPath đổi theo.
    /// </summary>
    private async Task<Phone.PhoneSession> OpenPhoneAsync(Job job, JobRequest req)
    {
        var name = string.IsNullOrWhiteSpace(req.Title) ? "video" : req.Title;
        void Fill(Phone.PhoneSession s)
        {
            if (s.Find(req.JobId) is { } old) s.Remove(old.Id);   // thử lại: mục cũ thay bằng mục mới
            var it = s.AddPending(req.JobId, name, temp: true, Phone.ItemOwner.App);
            lock (s.Sync) it.KeepFolder = string.IsNullOrWhiteSpace(req.Folder) ? null : req.Folder;
        }

        var session = Phone.PhoneHub.OpenSession(Phone.SessionOrigin.Agent);
        if (session is not null) await Phone.PhoneHub.AddAsync(session, Fill);
        else session = await Phone.PhoneHub.OpenAsync(Phone.SessionOrigin.Agent, Fill, window: false);

        void OnKept(Phone.PhoneItem it)
        {
            if (it.Key != req.JobId) return;
            string? path;
            lock (session.Sync) path = it.Path;
            if (string.IsNullOrEmpty(path)) return;
            Update(job, s => s with { OutputPath = path, UpscaledPath = "" }, force: true);
            JobSnapshot snap;
            lock (_lock) snap = job.Snap;
            RememberOutputs(snap);
            SaveJournal();
        }
        void OnEnded(Phone.PhoneSession s)
        {
            s.ItemKept -= OnKept;
            s.Ended -= OnEnded;
        }
        session.ItemKept += OnKept;
        session.Ended += OnEnded;

        Update(job, s => s with { PhoneSessionId = session.Id }, force: true);
        return session;
    }

    private static PipelineRequest BuildPipelineRequest(JobRequest req, string? cookiePath)
    {
        var s = req.Session ?? new JobSession();
        bool stream = req.Source.Type == "stream";
        // Luồng bắt được: gắn Referer/User-Agent thật của phiên (cookie đi qua file, không qua header).
        // Link trang: chỉ gắn User-Agent — yt-dlp tự lo Referer theo trang.
        var captured = new CapturedLink(req.Source.Kind ?? "PAGE", req.Source.Url,
            stream ? s.Referer : "", "", s.UserAgent);
        var audio = stream && !string.IsNullOrEmpty(req.Source.AudioUrl)
            ? new CapturedLink(MediaSniffer.AUDIO, req.Source.AudioUrl!, s.Referer, "", s.UserAgent)
            : null;

        return new PipelineRequest
        {
            Url = req.Source.Url,
            Folder = req.Folder,
            Quality = req.Quality,
            Playlist = false,
            CookieFile = cookiePath,
            Captured = captured,
            CapturedAudio = audio,
            // link trang: để yt-dlp đặt tên theo tiêu đề thật của video
            TitleForFile = stream ? MediaSniffer.SafeFileName(req.Title) : "",
            UpscaleTarget = req.UpscaleTarget,
            LogName = req.JobId,
            Live = req.Live,
        };
    }

    private void Update(Job job, Func<JobSnapshot, JobSnapshot> change, bool force = false)
    {
        JobSnapshot snap;
        bool emit, stateChanged;
        lock (_lock)
        {
            var before = job.Snap;
            job.Snap = change(before);
            stateChanged = before.State != job.Snap.State;
            var now = Environment.TickCount64;
            emit = force || stateChanged || now - job.LastEmit >= 250;
            if (emit) job.LastEmit = now;
            snap = job.Snap;
        }
        if (emit) Updated?.Invoke(snap);
        if (stateChanged && snap.State == JobState.Done) RememberOutputs(snap);
        if (stateChanged) SaveJournal();   // journal ghi mỗi khi đổi state
    }

    private void Emit(string jobId, bool force)
    {
        JobSnapshot? s;
        lock (_lock) s = _jobs.TryGetValue(jobId, out var j) ? j.Snap : null;
        if (s is not null) Updated?.Invoke(s);
    }

    // ================= điều khiển =================

    /// <summary>Hủy: tác vụ đang chờ thì hủy ngay; đang chạy thì dừng yt-dlp/AI và dọn file tạm.</summary>
    public bool Cancel(string jobId)
    {
        Job? job;
        lock (_lock) _jobs.TryGetValue(jobId, out job);
        if (job is null) return false;
        if (job.Snap.State == JobState.Queued && !job.Running)
        {
            Update(job, s => s with { State = JobState.Cancelled, ErrorCode = "CANCELLED", FinishedAt = JobJson.Now() }, true);
            SaveJournal();
            return true;
        }
        job.Cts?.Cancel();
        return true;
    }

    /// <summary>Dừng ghi livestream, giữ phần đã ghi.</summary>
    public bool Stop(string jobId)
    {
        Job? job;
        lock (_lock) _jobs.TryGetValue(jobId, out job);
        if (job?.Pipeline is null) return false;
        job.Pipeline.StopLive();
        return true;
    }

    /// <summary>Thử lại với đúng yêu cầu cũ. Không còn ngữ cảnh phiên (agent đã khởi động lại) → false.</summary>
    public bool Retry(string jobId)
    {
        Job? job;
        lock (_lock) _jobs.TryGetValue(jobId, out job);
        if (job?.Request is null || job.Running) return false;
        Update(job, s => s with
        {
            State = JobState.Queued, Stage = "", Progress = null, ErrorCode = null,
            FinishedAt = null, Acked = false, LiveElapsedSec = null,
        }, true);
        SaveJournal();
        Pump();
        return true;
    }

    public bool Exists(string jobId)
    {
        lock (_lock) return _jobs.ContainsKey(jobId);
    }

    /// <summary>Tiện ích đã ghi kết quả vào lịch sử — bỏ khỏi journal và khỏi danh sách hello.</summary>
    public void Ack(IEnumerable<string> jobIds)
    {
        lock (_lock)
        {
            foreach (var id in jobIds)
                if (_jobs.TryGetValue(id, out var j) && j.Snap.IsFinal)
                    j.Snap = j.Snap with { Acked = true };
        }
        SaveJournal();
    }

    /// <summary>Đường dẫn có đúng là file một tác vụ đã tạo ra không (chống mở file bất kỳ).</summary>
    public bool IsKnownOutput(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) return false;
        string full;
        try { full = Path.GetFullPath(path); } catch { return false; }
        lock (_lock)
        {
            if (_jobs.Values.Any(j => Same(j.Snap.OutputPath, full) || Same(j.Snap.UpscaledPath, full)))
                return true;
        }
        lock (_outputsLock)
        {
            LoadOutputs();
            return _outputs!.Any(o => Same(o, full));
        }

        static bool Same(string a, string b)
        {
            if (string.IsNullOrEmpty(a)) return false;
            try { return string.Equals(Path.GetFullPath(a), b, StringComparison.OrdinalIgnoreCase); }
            catch { return false; }
        }
    }

    /// <summary>Đọc log tác vụ theo trang (mỗi phản hồi &lt; 1 MB).</summary>
    public (List<string> lines, int nextLine, int total) ReadLog(string jobId, int fromLine, int maxLines)
    {
        var all = new List<string>();
        try
        {
            var outLog = Path.Combine(AppPaths.LogDir, jobId + ".out.log");
            var errLog = Path.Combine(AppPaths.LogDir, jobId + ".err.log");
            if (File.Exists(outLog)) all.AddRange(ReadShared(outLog));
            if (File.Exists(errLog))
            {
                all.Add("--- stderr ---");
                all.AddRange(ReadShared(errLog));
            }
        }
        catch { }

        fromLine = Math.Max(0, fromLine);
        maxLines = Math.Clamp(maxLines <= 0 ? 500 : maxLines, 1, 500);
        var page = new List<string>();
        long bytes = 0;
        int i = fromLine;
        for (; i < all.Count && page.Count < maxLines; i++)
        {
            var l = all[i].Length > 4000 ? all[i][..4000] + "..." : all[i];
            bytes += Encoding.UTF8.GetByteCount(l) + 8;
            if (bytes > 900_000) break;
            page.Add(l);
        }
        return (page, i, all.Count);
    }

    /// <summary>Đọc file log trong lúc yt-dlp có thể vẫn đang ghi vào.</summary>
    private static IEnumerable<string> ReadShared(string path)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var sr = new StreamReader(fs, Encoding.UTF8);
        var lines = new List<string>();
        string? line;
        while ((line = sr.ReadLine()) is not null) lines.Add(line);
        return lines;
    }

    // ================= file đã tạo (cho lịch sử) =================

    /// <summary>
    /// Đường dẫn file các tác vụ đã tạo, để mục lịch sử mở được file kể cả sau khi tác vụ đã ack
    /// hoặc agent khởi động lại. Chỉ có đường dẫn — không URL, không cookie. Giữ 1000 mục mới nhất.
    /// </summary>
    public static string OutputsPath => Path.Combine(AppPaths.AppRoot, "outputs.json");
    private const int MaxOutputs = 1000;
    private readonly object _outputsLock = new();
    private List<string>? _outputs;

    private void LoadOutputs()
    {
        if (_outputs is not null) return;
        try
        {
            _outputs = File.Exists(OutputsPath)
                ? JsonSerializer.Deserialize<List<string>>(File.ReadAllText(OutputsPath)) ?? []
                : [];
        }
        catch { _outputs = []; }
    }

    private void RememberOutputs(JobSnapshot snap)
    {
        if (snap.Incognito) return;
        lock (_outputsLock)
        {
            LoadOutputs();
            foreach (var path in new[] { snap.OutputPath, snap.UpscaledPath })
            {
                if (string.IsNullOrEmpty(path)) continue;
                _outputs!.RemoveAll(o => string.Equals(o, path, StringComparison.OrdinalIgnoreCase));
                _outputs.Add(path);
            }
            if (_outputs!.Count > MaxOutputs) _outputs.RemoveRange(0, _outputs.Count - MaxOutputs);
            try
            {
                var tmp = OutputsPath + ".tmp";
                File.WriteAllText(tmp, JsonSerializer.Serialize(_outputs), new UTF8Encoding(false));
                File.Move(tmp, OutputsPath, overwrite: true);
            }
            catch (Exception ex) { Log?.Invoke("outputs: " + ex.Message); }
        }
    }

    // ================= journal =================

    /// <summary>Đúng các trường được phép ghi xuống đĩa — KHÔNG có cookie/header (FR-035).</summary>
    private sealed record JournalEntry(
        string JobId, string Url, string Title, JobState State, string OutputPath, string UpscaledPath,
        string? ErrorCode, long CreatedAt, long? FinishedAt, bool Acked);

    private readonly object _journalLock = new();

    public void SaveJournal()
    {
        List<JournalEntry> entries;
        lock (_lock)
        {
            entries = _jobs.Values.Select(j => j.Snap)
                .Where(s => !s.Acked && !s.Incognito)   // tác vụ ẩn danh không để lại dấu vết trên đĩa
                .Select(s => new JournalEntry(s.JobId, s.Url, s.Title, s.State, s.OutputPath, s.UpscaledPath,
                                              s.ErrorCode, s.CreatedAt, s.FinishedAt, s.Acked))
                .ToList();
        }
        lock (_journalLock)
        {
            try
            {
                var tmp = JournalPath + ".tmp";
                File.WriteAllText(tmp, JsonSerializer.Serialize(entries, JobJson.Options), new UTF8Encoding(false));
                File.Move(tmp, JournalPath, overwrite: true);
            }
            catch (Exception ex) { Log?.Invoke("journal: " + ex.Message); }
        }
    }

    /// <summary>
    /// Agent khởi động: nạp lại kết quả chưa được tiện ích nhận. Tác vụ đang chạy dở lúc agent
    /// chết thì thành interrupted. Bỏ mục đã ack hoặc quá 7 ngày.
    /// </summary>
    public void LoadJournal()
    {
        try
        {
            if (!File.Exists(JournalPath)) return;
            var entries = JsonSerializer.Deserialize<List<JournalEntry>>(File.ReadAllText(JournalPath), JobJson.Options);
            if (entries is null) return;
            var cutoff = JobJson.Now() - (long)TimeSpan.FromDays(7).TotalMilliseconds;
            lock (_lock)
            {
                foreach (var e in entries)
                {
                    if (e.Acked || e.CreatedAt < cutoff || !IsValidJobId(e.JobId)) continue;
                    bool unfinished = e.State is JobState.Queued or JobState.Running or JobState.Merging or JobState.Upscaling;
                    _jobs[e.JobId] = new Job
                    {
                        Request = null,   // không còn ngữ cảnh phiên → thử lại sẽ là SESSION_EXPIRED
                        Snap = new JobSnapshot
                        {
                            JobId = e.JobId,
                            State = unfinished ? JobState.Interrupted : e.State,
                            Title = e.Title,
                            Url = e.Url,
                            OutputPath = e.OutputPath,
                            UpscaledPath = e.UpscaledPath,
                            ErrorCode = e.ErrorCode,
                            CreatedAt = e.CreatedAt,
                            FinishedAt = unfinished ? JobJson.Now() : e.FinishedAt,
                        },
                    };
                }
            }
            SaveJournal();
        }
        catch (Exception ex) { Log?.Invoke("journal: " + ex.Message); }
    }
}
