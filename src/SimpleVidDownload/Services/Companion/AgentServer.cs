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
        };

        _queue.Updated += snap => Broadcast(WithType("job.update", snap));
        _queue.Log += AgentLog.Write;
    }

    public async Task RunAsync()
    {
        AgentLog.Write($"agent khởi động (pid {Environment.ProcessId}, protocol {Protocol.Version})");
        CookieFile.DeleteAll();          // dọn file cookie sót lại nếu lần trước agent chết giữa chừng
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
            if (!_clients.IsEmpty || _queue.HasUnfinished) { Touch(); continue; }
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

        return Task.FromResult<object>(new
        {
            protocol = Protocol.Version,
            appVersion = AppVersion,
            engine = EngineStatus(),
            ai = AiStatus(),
            defaultFolder = Settings.DefaultFolder,
            extensionDir = AppPaths.ExtensionDir ?? "",
            jobs = _queue.Unacked(),
        });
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
        return Task.FromResult<object>(new { });
    }
}
