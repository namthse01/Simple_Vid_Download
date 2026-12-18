using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using SimpleVidDownload.Services.Jobs;

namespace SimpleVidDownload.Services.Companion;

/// <summary>Lỗi trả về cho tiện ích dạng {ok:false, errorCode, detail}.</summary>
public sealed class AgentException(string code, string detail = "") : Exception(code)
{
    public string Code { get; } = code;
    public string Detail { get; } = detail;
}

/// <summary>
/// Agent nền: một tiến trình duy nhất mỗi người dùng, sở hữu hàng đợi tải và mọi tiến trình
/// yt-dlp/ffmpeg/Real-ESRGAN. Nghe named pipe (ACL chỉ người dùng hiện tại); mỗi trình duyệt
/// đang mở là một host nối vào. Sự kiện (job.update, status) phát cho MỌI host.
/// Tự thoát sau 5 phút không có host nào và không còn tác vụ.
/// </summary>
public static class AgentServer
{
    public static int Run()
    {
        using var mutex = new Mutex(true, Protocol.AgentMutex, out bool first);
        if (!first) return 0;   // đã có agent khác — host sẽ nối vào cái đó

        try
        {
            new Agent().RunAsync().GetAwaiter().GetResult();
            return 0;
        }
        catch (Exception ex)
        {
            AgentLog.Write("chết: " + ex);
            return 1;
        }
        finally
        {
            mutex.ReleaseMutex();
        }
    }
}

/// <summary>Log vận hành của agent: logs\agent.log. Không bao giờ ghi cookie hay header.</summary>
internal static class AgentLog
{
    private static readonly object Lock = new();
    private static string PathLog => Path.Combine(AppPaths.LogDir, "agent.log");

    public static void Write(string line)
    {
        lock (Lock)
        {
            try
            {
                var fi = new FileInfo(PathLog);
                if (fi.Exists && fi.Length > 2 * 1024 * 1024)
                    File.Move(PathLog, PathLog + ".old", overwrite: true);
                File.AppendAllText(PathLog, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}  {line}{Environment.NewLine}",
                    new UTF8Encoding(false));
            }
            catch { }
        }
    }
}

internal sealed class Agent
{
    private static readonly TimeSpan IdleExit = TimeSpan.FromMinutes(5);

    private readonly JobQueue _queue = new();
    private readonly ConcurrentDictionary<int, Stream> _clients = new();
    private readonly Dictionary<string, Func<JsonElement, Task<object>>> _routes;
    private readonly CancellationTokenSource _stop = new();
    private int _nextClient;
    private long _lastActivity = Environment.TickCount64;

    public Agent()
    {
        _routes = new()
        {
            ["hello"] = Hello,
            ["job.create"] = JobCreate,
            ["job.list"] = _ => Task.FromResult<object>(new { jobs = _queue.List() }),
            ["job.cancel"] = p => Simple(() => _queue.Cancel(JobIdOf(p))),
            ["job.stop"] = p => Simple(() => _queue.Stop(JobIdOf(p))),
            ["job.retry"] = JobRetry,
            ["job.ack"] = JobAck,
            ["job.log"] = JobLog,
            ["file.open"] = p => FileOpen(p, reveal: false),
            ["file.reveal"] = p => FileOpen(p, reveal: true),
            ["folder.pick"] = FolderPick,
            ["probe.formats"] = ProbeFormats,
            ["engine.update"] = EngineUpdate,
            ["settings.push"] = SettingsPush,
            ["phone.send"] = PhoneSend,
            ["phone.open"] = PhoneOpen,
            ["phone.item"] = PhoneItemUpdate,
            ["phone.state"] = PhoneState,
            ["phone.close"] = PhoneClose,
            ["phone.window"] = PhoneWindow,
            ["phone.firewall"] = PhoneFirewall,
            ["phone.keep"] = PhoneKeep,
        };

        _queue.Updated += snap => Broadcast(WithType("job.update", snap));
        _queue.Log += AgentLog.Write;
        Phone.PhoneHub.SessionEnded += OnPhoneEnded;
    }

    public async Task RunAsync()
    {
        AgentLog.Write($"agent khởi động (pid {Environment.ProcessId}, protocol {Protocol.Version})");
        CookieFile.DeleteAll();          // dọn file cookie sót lại nếu lần trước agent chết giữa chừng
        Phone.PhoneSession.SweepStale(); // và bản tạm "Tải về điện thoại" của phiên gửi bị tắt ngang (FR-029)
        _queue.LoadJournal();

        // dò GPU ở nền — hello trả ai.gpu = null cho tới khi xong, rồi phát status
        _ = Task.Run(async () =>
        {
            await Upscaler.ProbeGpuAsync();
            Broadcast(WithType("status", StatusPayload()));
        });

        _ = IdleWatchAsync();

        while (!_stop.IsCancellationRequested)
        {
            NamedPipeServerStream server;
            try { server = CreatePipe(); }
            catch (Exception ex)
            {
                AgentLog.Write("không tạo được pipe: " + ex.Message);
                await Task.Delay(1000);
                continue;
            }

            try { await server.WaitForConnectionAsync(_stop.Token); }
            catch (OperationCanceledException) { server.Dispose(); break; }
            catch (Exception ex)
            {
                AgentLog.Write("pipe: " + ex.Message);
                server.Dispose();
                continue;
            }

            var id = Interlocked.Increment(ref _nextClient);
            _clients[id] = server;
            Touch();
            _ = ServeAsync(id, server);
        }

        AgentLog.Write("agent thoát (rảnh quá lâu)");
    }

    /// <summary>Pipe chỉ người dùng hiện tại mở được.</summary>
    private static NamedPipeServerStream CreatePipe()
    {
        var sec = new PipeSecurity();
        var me = WindowsIdentity.GetCurrent().User!;
        sec.AddAccessRule(new PipeAccessRule(me, PipeAccessRights.FullControl, AccessControlType.Allow));
        return NamedPipeServerStreamAcl.Create(Protocol.PipeName, PipeDirection.InOut,
            NamedPipeServerStream.MaxAllowedServerInstances, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous, 0, 0, sec);
    }

    private async Task ServeAsync(int id, NamedPipeServerStream pipe)
    {
        try
        {
            while (pipe.IsConnected)
            {
                var msg = await NativeFraming.ReadAsync(pipe, _stop.Token);
                if (msg is null) break;
                Touch();
                // mỗi yêu cầu chạy riêng: folder.pick chờ người dùng không được chặn các yêu cầu khác
                _ = HandleAsync(pipe, msg);
            }
        }
        catch { /* host đã đóng */ }
        finally
        {
            _clients.TryRemove(id, out _);
            try { pipe.Dispose(); } catch { }
            Touch();
        }
    }

    private async Task HandleAsync(Stream pipe, string raw)
    {
        string? reqId = null;
        JsonNode? reply;
        try
        {
            using var doc = JsonDocument.Parse(raw);
            var root = doc.RootElement;
            reqId = root.TryGetProperty("reqId", out var r) ? r.ToString() : null;
            var type = root.TryGetProperty("type", out var t) ? t.GetString() ?? "" : "";
            if (!_routes.TryGetValue(type, out var route))
                throw new AgentException(ErrorCodes.DownloadFailed, "không biết yêu cầu: " + type);

            var result = await route(root.Clone());
            reply = JsonSerializer.SerializeToNode(result, JobJson.Options) as JsonObject ?? new JsonObject();
            reply["reqId"] = reqId;
            reply["ok"] = true;
        }
        catch (AgentException ex)
        {
            reply = new JsonObject { ["reqId"] = reqId, ["ok"] = false, ["errorCode"] = ex.Code, ["detail"] = ex.Detail };
        }
        catch (Exception ex)
        {
            AgentLog.Write("lỗi xử lý yêu cầu: " + ex.GetType().Name + ": " + ex.Message);
            reply = new JsonObject
            {
                ["reqId"] = reqId, ["ok"] = false, ["errorCode"] = ErrorCodes.DownloadFailed,
                ["detail"] = ex.GetType().Name,
            };
        }

        try { await NativeFraming.WriteAsync(pipe, reply!.ToJsonString(JobJson.Options)); }
        catch { }
    }

    private void Broadcast(JsonNode evt)
    {
        var json = evt.ToJsonString(JobJson.Options);
        foreach (var (id, stream) in _clients)
        {
            _ = Task.Run(async () =>
            {
                try { await NativeFraming.WriteAsync(stream, json); }
                catch { _clients.TryRemove(id, out _); }
            });
        }
    }

    private static JsonNode WithType(string type, object payload)
    {
        var node = JsonSerializer.SerializeToNode(payload, JobJson.Options) as JsonObject ?? new JsonObject();
        node["type"] = type;
        return node;
    }

    private void Touch() => Interlocked.Exchange(ref _lastActivity, Environment.TickCount64);

    private async Task IdleWatchAsync()
    {
        while (!_stop.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromSeconds(30));
            if (!_clients.IsEmpty || _queue.HasUnfinished || Phone.PhoneHub.HasOpenSessions) { Touch(); continue; }
            if (Environment.TickCount64 - Interlocked.Read(ref _lastActivity) >= IdleExit.TotalMilliseconds)
            {
                _stop.Cancel();
                return;
            }
        }
    }

    // ================= handler =================

    private static string AppVersion =>
        Assembly.GetEntryAssembly()?.GetName().Version?.ToString(3) ?? "0.0.0";

    private static object EngineStatus() => new
    {
        ytdlp = File.Exists(AppPaths.YtDlp),
        ffmpeg = File.Exists(Path.Combine(AppPaths.EngineDir, "ffmpeg.exe")),
        deno = File.Exists(Path.Combine(AppPaths.EngineDir, "deno.exe")),
    };

    private static object AiStatus() => new { tool = Upscaler.ToolAvailable, gpu = Upscaler.GpuOk };

    private static object StatusPayload() => new { engine = EngineStatus(), ai = AiStatus() };

    private Task<object> Hello(JsonElement p)
    {
        int theirs = p.TryGetProperty("protocol", out var v) && v.TryGetInt32(out var n) ? n : 0;
        if (theirs != Protocol.Version)
            throw new AgentException(ErrorCodes.ProtocolMismatch, $"agent {Protocol.Version}, tiện ích {theirs}");
        ApplyLanguage(p);

        return Task.FromResult<object>(new
        {
            protocol = Protocol.Version,
            appVersion = AppVersion,
            engine = EngineStatus(),
            ai = AiStatus(),
            defaultFolder = Settings.DefaultFolder,
            extensionDir = AppPaths.ExtensionDir ?? "",
            // spec 002: tiện ích chỉ gửi phone.* khi thấy "phone" (không thì APP_OUTDATED)
            features = new[] { "phone" },
            jobs = _queue.Unacked(),
        });
    }

    /// <summary>Cửa sổ gửi do agent mở dùng ngôn ngữ của tiện ích (hello / settings.push).</summary>
    private static void ApplyLanguage(JsonElement p)
    {
        if (!p.TryGetProperty("language", out var l) || l.ValueKind != JsonValueKind.String) return;
        var lang = l.GetString() == "en" ? Lang.En : Lang.Vi;
        if (Loc.Current == lang) return;
        Loc.Current = lang;
        Phone.PhoneHub.ApplyTexts();
    }

    private async Task<object> JobCreate(JsonElement p)
    {
        var req = p.Deserialize<JobRequest>(JobJson.Options)
                  ?? throw new AgentException(ErrorCodes.DownloadFailed, "thiếu JobRequest");
        if (!JobQueue.IsValidJobId(req.JobId))
            throw new AgentException(ErrorCodes.DownloadFailed, "jobId không hợp lệ");
        if (!req.Source.Url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            throw new AgentException(ErrorCodes.UnsupportedUrl, "link không phải http(s)");
        if (string.Equals(req.Source.Kind, "EMBED", StringComparison.OrdinalIgnoreCase))
            throw new AgentException(ErrorCodes.UnsupportedUrl, "trang nhúng phải được tiện ích giải trước");

        // trùng jobId -> trả lại tác vụ cũ, không kiểm gì thêm
        if (_queue.Exists(req.JobId))
        {
            var (id0, kids0) = await _queue.CreateAsync(req, _stop.Token);
            return new { jobId = id0, childJobIds = kids0 };
        }

        if (!File.Exists(AppPaths.YtDlp) || !File.Exists(Path.Combine(AppPaths.EngineDir, "ffmpeg.exe")))
            throw new AgentException(ErrorCodes.EngineMissing);

        var folder = string.IsNullOrWhiteSpace(req.Folder) ? Settings.DefaultFolder : req.Folder.Trim();
        try { Directory.CreateDirectory(folder); }
        catch (Exception ex) { throw new AgentException(ErrorCodes.Disk, ex.GetType().Name); }
        req = req with { Folder = folder };

        if (req.UpscaleTarget > 0 && req.Quality != 5)
        {
            if (!Upscaler.ToolAvailable) throw new AgentException(ErrorCodes.NoAiTool);
            if (Upscaler.GpuOk == false) throw new AgentException(ErrorCodes.NoGpu);
        }

        AgentLog.Write($"job.create {req.JobId} {req.Source.Type} q={req.Quality} pl={req.Playlist} up={req.UpscaleTarget} cookies={req.Session?.Cookies.Count ?? 0}");
        var (jobId, children) = await _queue.CreateAsync(req, _stop.Token);
        return new { jobId, childJobIds = children };
    }

    private static string JobIdOf(JsonElement p)
    {
        var id = p.TryGetProperty("jobId", out var v) ? v.GetString() ?? "" : "";
        if (!JobQueue.IsValidJobId(id)) throw new AgentException(ErrorCodes.DownloadFailed, "jobId không hợp lệ");
        return id;
    }

    private static Task<object> Simple(Func<bool> act)
    {
        if (!act()) throw new AgentException(ErrorCodes.DownloadFailed, "không tìm thấy tác vụ");
        return Task.FromResult<object>(new { });
    }

    private Task<object> JobRetry(JsonElement p)
    {
        var id = JobIdOf(p);
        if (!_queue.Exists(id)) throw new AgentException(ErrorCodes.SessionExpired, "agent không còn tác vụ này");
        if (!_queue.Retry(id)) throw new AgentException(ErrorCodes.SessionExpired, "không còn ngữ cảnh phiên");
        return Task.FromResult<object>(new { });
    }

    private Task<object> JobAck(JsonElement p)
    {
        var ids = new List<string>();
        if (p.TryGetProperty("jobIds", out var arr) && arr.ValueKind == JsonValueKind.Array)
            foreach (var x in arr.EnumerateArray())
                if (x.GetString() is { } s && JobQueue.IsValidJobId(s)) ids.Add(s);
        _queue.Ack(ids);
        return Task.FromResult<object>(new { });
    }

    private Task<object> JobLog(JsonElement p)
    {
        var id = JobIdOf(p);
        int from = p.TryGetProperty("fromLine", out var f) && f.TryGetInt32(out var fi) ? fi : 0;
        int max = p.TryGetProperty("maxLines", out var m) && m.TryGetInt32(out var mi) ? mi : 500;
        var (lines, next, total) = _queue.ReadLog(id, from, max);
        return Task.FromResult<object>(new { lines, nextLine = next, total });
    }

    private Task<object> FileOpen(JsonElement p, bool reveal)
    {
        var path = p.TryGetProperty("path", out var v) ? v.GetString() ?? "" : "";
        // chỉ mở file chính tác vụ của agent tạo ra — tiện ích bị lợi dụng cũng không mở được file bất kỳ
        if (!_queue.IsKnownOutput(path)) throw new AgentException(ErrorCodes.FileGone, "không phải file của tác vụ nào");
        if (!File.Exists(path)) throw new AgentException(ErrorCodes.FileGone);

        if (reveal)
            Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{path}\"") { UseShellExecute = false });
        else
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        return Task.FromResult<object>(new { });
    }

    /// <summary>Hộp chọn thư mục chạy trên một luồng STA riêng, cửa sổ đưa lên trên cùng.</summary>
    private Task<object> FolderPick(JsonElement p)
    {
        var initial = p.TryGetProperty("initial", out var v) ? v.GetString() ?? "" : "";
        var tcs = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        var th = new Thread(() =>
        {
            try
            {
                // cửa sổ chủ vô hình, Topmost: hộp thoại hiện đè lên trình duyệt chứ không chìm phía sau
                var owner = new System.Windows.Window
                {
                    Width = 0, Height = 0, WindowStyle = System.Windows.WindowStyle.None,
                    ShowInTaskbar = false, ShowActivated = true, Topmost = true,
                    Left = -10000, Top = -10000, AllowsTransparency = true, Opacity = 0,
                };
                owner.Show();
                owner.Activate();
                var dlg = new Microsoft.Win32.OpenFolderDialog { Title = "DCDownload" };
                if (Directory.Exists(initial)) dlg.InitialDirectory = initial;
                bool ok = dlg.ShowDialog(owner) == true;
                owner.Close();
                if (ok) tcs.SetResult(new { folder = dlg.FolderName });
                else tcs.SetException(new AgentException(ErrorCodes.Cancelled));
            }
            catch (Exception ex)
            {
                tcs.TrySetException(new AgentException(ErrorCodes.Cancelled, ex.GetType().Name));
            }
        });
        th.SetApartmentState(ApartmentState.STA);
        th.IsBackground = true;
        th.Start();
        return tcs.Task;
    }

    private async Task<object> ProbeFormats(JsonElement p)
    {
        var url = p.TryGetProperty("url", out var u) ? u.GetString() ?? "" : "";
        if (!url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            throw new AgentException(ErrorCodes.UnsupportedUrl);
        var referer = p.TryGetProperty("referer", out var r) ? r.GetString() ?? "" : "";
        var ua = p.TryGetProperty("userAgent", out var a) ? a.GetString() ?? "" : "";
        var cookies = p.TryGetProperty("cookies", out var c)
            ? c.Deserialize<List<CookieItem>>(JobJson.Options) : null;

        var tmpId = "probe-" + Guid.NewGuid().ToString("N")[..12];
        try
        {
            var cookieFile = CookieFile.Write(tmpId, cookies);
            var captured = new CapturedLink("PAGE", url, referer, "", ua);
            var info = await YtDlpRunner.ProbeAsync(url, false, "", captured, _stop.Token, cookieFile);
            return new { maxHeight = info.MaxHeight, live = info.Live, title = info.Title };
        }
        finally { CookieFile.Delete(tmpId); }
    }

    private async Task<object> EngineUpdate(JsonElement _)
    {
        // yt-dlp.exe đang chạy thì không thay được file
        if (_queue.HasUnfinished) throw new AgentException(ErrorCodes.DownloadFailed, "đang có tác vụ chạy");
        if (!File.Exists(AppPaths.YtDlp)) throw new AgentException(ErrorCodes.EngineMissing);

        var r = await new YtDlpRunner().RunAsync(["-U"], "engine-update");
        AgentLog.Write("engine.update: exit " + r.ExitCode);

        var version = "";
        try
        {
            var psi = new ProcessStartInfo(AppPaths.YtDlp, "--version")
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
            };
            using var proc = Process.Start(psi)!;
            version = (await proc.StandardOutput.ReadToEndAsync()).Trim();
            await proc.WaitForExitAsync();
        }
        catch { }

        Broadcast(WithType("status", StatusPayload()));
        if (!r.Success && version.Length == 0) throw new AgentException(ErrorCodes.DownloadFailed, "yt-dlp -U lỗi");
        return new { version };
    }

    private Task<object> SettingsPush(JsonElement p)
    {
        if (p.TryGetProperty("maxParallel", out var m) && m.TryGetInt32(out var n)) _queue.MaxParallel = n;
        ApplyLanguage(p);
        return Task.FromResult<object>(new { });
    }

    // ================= Gửi sang điện thoại (spec 002) =================
    // Phản hồi chỉ có sessionId — KHÔNG BAO GIỜ trả URL hay mã bí mật (FR-025).

    private static string? Str(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString() : null;

    private static List<JsonElement> ItemsOf(JsonElement p)
    {
        if (!p.TryGetProperty("items", out var arr) || arr.ValueKind != JsonValueKind.Array || arr.GetArrayLength() == 0)
            throw new AgentException(ErrorCodes.FileGone, "thiếu items");
        if (arr.GetArrayLength() > 100) throw new AgentException(ErrorCodes.DownloadFailed, "quá nhiều mục");
        return arr.EnumerateArray().ToList();
    }

    /// <summary>phone.send: file đã tải xong → cửa sổ gửi (mở mới hoặc thêm vào phiên đang mở).</summary>
    private async Task<object> PhoneSend(JsonElement p)
    {
        var ok = new List<(string Path, string? Name)>();
        string? firstBad = null;
        foreach (var it in ItemsOf(p))
        {
            var path = Str(it, "path");
            var bad = Phone.PhoneSession.Validate(path);
            if (bad is null) ok.Add((path!, Str(it, "name")));
            else firstBad ??= bad;
        }
        if (ok.Count == 0) throw new AgentException(firstBad ?? ErrorCodes.FileGone);

        void Fill(Phone.PhoneSession s)
        {
            foreach (var (path, name) in ok)
            {
                lock (s.Sync)
                    if (s.Items.Any(i => string.Equals(i.Path, path, StringComparison.OrdinalIgnoreCase))) continue;
                // file người dùng đã tải: không phải bản tạm, ứng dụng không bao giờ xoá
                try { s.AddFile(path, name, temp: false, Phone.ItemOwner.Extension); } catch (AgentException) { }
            }
        }

        var session = Phone.PhoneHub.OpenSession(Phone.SessionOrigin.Agent);
        if (session is not null) await Phone.PhoneHub.AddAsync(session, Fill);
        else session = await Phone.PhoneHub.OpenAsync(Phone.SessionOrigin.Agent, Fill, window: false);
        AgentLog.Write($"phone.send: {ok.Count} mục → phiên {session.Id}");
        return new { sessionId = session.Id };
    }

    /// <summary>phone.open: video tiện ích SẮP tải — mục Preparing, mã QR hiện ngay (FR-027).</summary>
    private async Task<object> PhoneOpen(JsonElement p)
    {
        bool temp = p.TryGetProperty("temp", out var t) && t.ValueKind == JsonValueKind.True;
        var items = new List<(string Key, string Name)>();
        foreach (var it in ItemsOf(p))
        {
            var key = Str(it, "key");
            if (string.IsNullOrWhiteSpace(key) || key.Length > 100)
                throw new AgentException(ErrorCodes.DownloadFailed, "key không hợp lệ");
            var name = Str(it, "name") ?? "video";
            if (name.Length > 200) name = name[..200];
            items.Add((key, name));
        }

        void Fill(Phone.PhoneSession s)
        {
            foreach (var (key, name) in items)
            {
                if (s.Find(key) is not null) continue;
                // Owner = Extension: file do tiện ích tải, tiện ích tự xoá khi nhận phone.ended (R12)
                s.AddPending(key, name, temp, Phone.ItemOwner.Extension);
            }
        }

        var session = Phone.PhoneHub.OpenSession(Phone.SessionOrigin.Agent);
        if (session is not null) await Phone.PhoneHub.AddAsync(session, Fill);
        else session = await Phone.PhoneHub.OpenAsync(Phone.SessionOrigin.Agent, Fill, window: false);
        AgentLog.Write($"phone.open: {items.Count} mục sắp tải → phiên {session.Id}");
        return new { sessionId = session.Id };
    }

    /// <summary>phone.item: tiến độ / xong / lỗi của một mục tiện ích đang tải.</summary>
    private Task<object> PhoneItemUpdate(JsonElement p)
    {
        var session = Phone.PhoneHub.Find(Str(p, "sessionId") ?? "");
        if (session is null || session.State == Phone.SessionState.Ended)
            throw new AgentException(ErrorCodes.SessionGone);
        var key = Str(p, "key") ?? "";
        var item = session.Find(key) ?? throw new AgentException(ErrorCodes.SessionGone, "không có mục này");
        if (item.Key != key) throw new AgentException(ErrorCodes.SessionGone, "không có mục này");

        switch (Str(p, "state"))
        {
            case "preparing":
                // progress: null = chưa biết (TryGetDouble ném lỗi nếu giá trị không phải số, nên kiểm loại trước)
                double? progress = p.TryGetProperty("progress", out var pr) && pr.ValueKind == JsonValueKind.Number
                                   && pr.TryGetDouble(out var d) ? d : null;
                session.SetProgress(key, progress);
                break;
            case "ready":
                var bad = session.SetReady(key, Str(p, "path") ?? "");
                if (bad is not null) throw new AgentException(bad);
                session.Touch();
                break;
            case "failed":
                var code = Str(p, "errorCode");
                session.SetFailed(key, string.IsNullOrWhiteSpace(code) || code.Length > 40 ? ErrorCodes.DownloadFailed : code);
                break;
            default:
                throw new AgentException(ErrorCodes.DownloadFailed, "state không hợp lệ");
        }
        return Task.FromResult<object>(new { });
    }

    private static Phone.PhoneSession SessionOf(JsonElement p)
    {
        var s = Phone.PhoneHub.Find(Str(p, "sessionId") ?? "");
        if (s is null || s.State == Phone.SessionState.Ended) throw new AgentException(ErrorCodes.SessionGone);
        return s;
    }

    // tường lửa: dò COM mất vài chục ms — tiện ích hỏi mỗi giây nên nhớ kết quả 10 s
    private static Phone.FirewallStatus _fw;
    private static long _fwAt = long.MinValue;

    private static Phone.FirewallStatus Firewall(bool fresh = false)
    {
        if (fresh || Environment.TickCount64 - _fwAt > 10_000)
        {
            try { _fw = Phone.FirewallRule.Check(Environment.ProcessPath ?? ""); } catch { _fw = Phone.FirewallStatus.Ok; }
            _fwAt = Environment.TickCount64;
        }
        return _fw;
    }

    /// <summary>
    /// phone.state: tiện ích hiện mã QR ngay (phiên ngầm, không cửa sổ). Trả URL có mã bí mật —
    /// chỉ đi qua cổng native messaging, KHÔNG ghi log (FR-025).
    /// </summary>
    private Task<object> PhoneState(JsonElement p)
    {
        var s = SessionOf(p);
        // chưa có mạng lúc mở phiên (vừa nối Wi-Fi...) → chọn lại
        if (s.Network is null && s.State == Phone.SessionState.Sharing)
            s.Network = Phone.LanPicker.Candidates().FirstOrDefault();
        List<Phone.PhoneItem> items;
        int receivers;
        lock (s.Sync) { items = s.Items.ToList(); receivers = s.Receivers.Count; }
        var net = s.Network;
        object result = new
        {
            url = s.Url,
            state = s.State.ToString().ToLowerInvariant(),
            network = net is null ? null : new { kind = net.Kind.ToString(), isPublic = net.IsPublic },
            firewall = Firewall().ToString().ToLowerInvariant(),
            receivers,
            items = items.Select(i => new
            {
                key = i.Key,
                name = i.Name,
                state = i.State.ToString().ToLowerInvariant(),
                progress = i.Progress,
                size = i.Size,
                received = s.ReceivedByAnyone(i),
                iosOk = i.IosOk,
                kept = i.Kept,
                canKeep = i.Temp && !i.Kept && i.State == Phone.ItemState.Ready,
            }).ToList(),
        };
        return Task.FromResult(result);
    }

    private async Task<object> PhoneClose(JsonElement p)
    {
        var s = Phone.PhoneHub.Find(Str(p, "sessionId") ?? "");
        if (s is not null && s.State != Phone.SessionState.Ended) await Phone.PhoneHub.CloseAsync(s);
        return new { };
    }

    private async Task<object> PhoneWindow(JsonElement p)
    {
        await Phone.PhoneHub.ShowWindowAsync(SessionOf(p));
        return new { };
    }

    /// <summary>phone.keep: Giữ lại trên máy tính — bản tạm trong thư mục phiên chuyển sang thư mục tải.</summary>
    private Task<object> PhoneKeep(JsonElement p)
    {
        var s = SessionOf(p);
        var key = Str(p, "key") ?? "";
        var item = s.Find(key);
        if (item is null || item.Key != key) throw new AgentException(ErrorCodes.SessionGone, "không có mục này");
        try { s.Keep(item.Id); }
        catch (IOException ex) { throw new AgentException(ErrorCodes.Disk, ex.Message); }
        string? path;
        bool kept;
        lock (s.Sync) { path = item.Path; kept = item.Kept; }
        if (!kept) throw new AgentException(ErrorCodes.FileGone, "mục chưa sẵn sàng");
        // đường dẫn chỉ trả cho tiện ích (để mở file) — không ghi log
        return Task.FromResult<object>(new { path });
    }

    /// <summary>phone.firewall: hộp UAC thêm luật (R4). Người dùng huỷ → trả trạng thái cũ, không lỗi.</summary>
    private async Task<object> PhoneFirewall(JsonElement p)
    {
        await Phone.FirewallRule.FixAsync(Environment.ProcessPath ?? "");
        return new { firewall = Firewall(fresh: true).ToString().ToLowerInvariant() };
    }

    /// <summary>Phiên của agent kết thúc → phone.ended cho mọi tiện ích đang nối (tiện ích dọn bản tạm).</summary>
    private void OnPhoneEnded(Phone.PhoneSession s)
    {
        if (s.Origin != Phone.SessionOrigin.Agent) return;
        List<Phone.PhoneItem> items;
        lock (s.Sync) items = s.Items.ToList();
        var kept = items.Where(i => i.Kept && i.Key is not null).Select(i => i.Key!).ToList();
        var received = items.Where(i => i.Key is not null && s.ReceivedByAnyone(i)).Select(i => i.Key!).ToList();
        Broadcast(WithType("phone.ended", new { sessionId = s.Id, kept, received }));
        Touch();
    }
}
