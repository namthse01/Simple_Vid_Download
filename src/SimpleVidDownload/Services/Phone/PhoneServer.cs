using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SimpleVidDownload.Services.Companion;

namespace SimpleVidDownload.Services.Phone;

/// <summary>
/// Máy chủ HTTP/1.1 tối giản cho điện thoại (research R2, contracts/phone-http.md).
/// Tự viết trên TcpListener vì HttpListener cần quyền admin để nghe ngoài localhost, còn Kestrel
/// thêm ~30 MB. Chỉ GET/HEAD, keep-alive, một khoảng Range → 206/416; mọi route nằm dưới
/// /t/&lt;mã bí mật&gt;/, sai mã → 404 rỗng. Chỉ phục vụ file theo itemId của phiên, không theo đường dẫn.
/// Không bao giờ ghi đường dẫn request (có mã bí mật) vào log.
/// </summary>
public sealed class PhoneServer
{
    public const int FirstPort = 47821;
    public const int LastPort = 47830;
    private const int MaxConnections = 32;
    private const int MaxHeaderBytes = 16 * 1024;
    private const int FileBuffer = 1 << 20;
    private static readonly TimeSpan IdleTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan WriteTimeout = TimeSpan.FromSeconds(60);

    private readonly PhoneSession _s;
    private readonly CancellationTokenSource _cts = new();
    private readonly ConcurrentDictionary<int, TcpClient> _clients = new();
    private TcpListener? _listener;
    private int _count;
    private int _nextId;

    public PhoneServer(PhoneSession session) => _s = session;

    public int Port { get; private set; }

    /// <summary>Số kết nối TCP đang mở (cho tự dừng 15 phút).</summary>
    public int OpenConnections => Volatile.Read(ref _count);

    /// <summary>Nghe trên 0.0.0.0, lấy cổng trống đầu tiên trong dải 47821–47830 (R4).</summary>
    public bool Start()
    {
        for (int port = FirstPort; port <= LastPort; port++)
        {
            var l = new TcpListener(IPAddress.Any, port);
            try
            {
                // không cho tiến trình khác chiếm chung cổng bằng SO_REUSEADDR
                l.Server.ExclusiveAddressUse = true;
                l.Start(64);
            }
            catch (SocketException)
            {
                try { l.Stop(); } catch { }
                continue;
            }
            _listener = l;
            Port = port;
            _ = AcceptLoopAsync(l);
            return true;
        }
        return false;
    }

    /// <summary>Đóng cổng và mọi kết nối ngay (SC-007: URL cũ chết trong ≤ 2 s).</summary>
    public void Stop()
    {
        try { _cts.Cancel(); } catch { }
        try { _listener?.Stop(); } catch { }
        foreach (var c in _clients.Values)
        {
            try { c.Client.Close(0); } catch { }
            try { c.Dispose(); } catch { }
        }
        _clients.Clear();
    }

    private async Task AcceptLoopAsync(TcpListener l)
    {
        while (!_cts.IsCancellationRequested)
        {
            TcpClient c;
            try { c = await l.AcceptTcpClientAsync(_cts.Token); }
            catch { break; }

            if (Interlocked.Increment(ref _count) > MaxConnections)
            {
                Interlocked.Decrement(ref _count);
                _ = RejectBusyAsync(c);
                continue;
            }
            var id = Interlocked.Increment(ref _nextId);
            _clients[id] = c;
            _ = ServeAsync(id, c);
        }
    }

    private static async Task RejectBusyAsync(TcpClient c)
    {
        try
        {
            var b = Encoding.ASCII.GetBytes(
                "HTTP/1.1 503 Service Unavailable\r\nRetry-After: 2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            await c.GetStream().WriteAsync(b);
        }
        catch { }
        finally { c.Dispose(); }
    }

    // ================= một kết nối =================

    private sealed record Request(string Method, string Path, string Version, Dictionary<string, string> Headers);

    private async Task ServeAsync(int id, TcpClient client)
    {
        var buf = new byte[MaxHeaderBytes];
        int have = 0;
        try
        {
            client.NoDelay = true;
            var stream = client.GetStream();
            var remote = (client.Client.RemoteEndPoint as IPEndPoint)?.Address ?? IPAddress.None;
            if (remote.IsIPv4MappedToIPv6) remote = remote.MapToIPv4();

            while (!_cts.IsCancellationRequested)
            {
                // đọc phần đầu request, chờ tối đa 30 s
                int end;
                using (var idle = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token))
                {
                    idle.CancelAfter(IdleTimeout);
                    while ((end = FindHeaderEnd(buf, have)) < 0)
                    {
                        if (have >= MaxHeaderBytes)
                        {
                            await WriteSimpleAsync(stream, 431, false);
                            return;
                        }
                        int n = await stream.ReadAsync(buf.AsMemory(have, MaxHeaderBytes - have), idle.Token);
                        if (n <= 0) return;
                        have += n;
                    }
                }

                var req = Parse(Encoding.Latin1.GetString(buf, 0, end));
                // bỏ phần đã đọc (GET/HEAD không có thân)
                int consumed = end + 4;
                Buffer.BlockCopy(buf, consumed, buf, 0, have - consumed);
                have -= consumed;

                if (req is null)
                {
                    await WriteSimpleAsync(stream, 400, false);
                    return;
                }

                bool keepAlive = req.Version == "HTTP/1.1"
                                 && !(req.Headers.TryGetValue("connection", out var conn)
                                      && conn.Contains("close", StringComparison.OrdinalIgnoreCase));
                if (req.Headers.TryGetValue("content-length", out var cl) && cl.Trim() != "0") keepAlive = false;

                // tiện ích gửi file đã tải vào phiên (chỉ từ chính máy này) — xong là đóng kết nối
                if (req.Method == "PUT")
                {
                    await UploadAsync(stream, remote, req, buf, have);
                    return;
                }

                keepAlive = await HandleAsync(stream, remote, req, keepAlive);
                if (!keepAlive) return;
            }
        }
        catch { /* điện thoại ngắt giữa chừng / máy chủ dừng */ }
        finally
        {
            _clients.TryRemove(id, out _);
            Interlocked.Decrement(ref _count);
            try { client.Dispose(); } catch { }
        }
    }

    private static int FindHeaderEnd(byte[] b, int len)
    {
        for (int i = 3; i < len; i++)
            if (b[i] == '\n' && b[i - 1] == '\r' && b[i - 2] == '\n' && b[i - 3] == '\r') return i - 3;
        return -1;
    }

    private static Request? Parse(string head)
    {
        var lines = head.Split("\r\n");
        var first = lines[0].Split(' ');
        if (first.Length != 3 || !first[2].StartsWith("HTTP/1.", StringComparison.Ordinal)) return null;
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < lines.Length; i++)
        {
            int c = lines[i].IndexOf(':');
            if (c <= 0) continue;
            headers[lines[i][..c].Trim()] = lines[i][(c + 1)..].Trim();
        }
        var target = first[1];
        int q = target.IndexOf('?');
        if (q >= 0) target = target[..q];
        return new Request(first[0], target, first[2], headers);
    }

    // ================= định tuyến =================

    private async Task<bool> HandleAsync(Stream s, IPAddress remote, Request req, bool keepAlive)
    {
        if (req.Method != "GET" && req.Method != "HEAD")
        {
            await WriteHeadAsync(s, 405, [("Allow", "GET, HEAD")], 0, keepAlive);
            return keepAlive;
        }
        bool head = req.Method == "HEAD";

        // /t/<mã>/... — so mã theo thời gian cố định, sai thì 404 rỗng như mọi đường dẫn lạ
        if (!req.Path.StartsWith("/t/", StringComparison.Ordinal))
            return await NotFoundAsync(s, keepAlive);
        var afterT = req.Path[3..];
        int slash = afterT.IndexOf('/');
        var token = slash < 0 ? afterT : afterT[..slash];
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(token), Encoding.ASCII.GetBytes(_s.Token)))
            return await NotFoundAsync(s, keepAlive);
        if (slash < 0)
        {
            await WriteHeadAsync(s, 301, [("Location", "/t/" + _s.Token + "/")], 0, keepAlive);
            return keepAlive;
        }
        var rest = afterT[(slash + 1)..];

        var ua = req.Headers.TryGetValue("user-agent", out var u) ? u : "";
        var receiver = _s.ReceiverFor(remote, ua);
        _s.Touch();

        if (rest is "" or "index.html") return await PageAsync(s, head, keepAlive);
        if (rest == "api/state") return await StateAsync(s, head, receiver, keepAlive);
        if (rest.StartsWith("thumb/", StringComparison.Ordinal) && rest.EndsWith(".jpg", StringComparison.Ordinal))
            return await ThumbAsync(s, head, rest[6..^4], keepAlive);
        if (rest.StartsWith("v/", StringComparison.Ordinal))
            return await FileAsync(s, req, head, rest[2..], attachment: false, receiver, keepAlive);
        if (rest.StartsWith("f/", StringComparison.Ordinal))
        {
            var idPart = rest[2..];
            int sl = idPart.IndexOf('/');
            if (sl >= 0) idPart = idPart[..sl];   // tên file ở cuối URL chỉ để trình duyệt đặt tên
            return await FileAsync(s, req, head, idPart, attachment: true, receiver, keepAlive);
        }
        return await NotFoundAsync(s, keepAlive);
    }

    // ================= tiện ích gửi file vào phiên =================

    /// <summary>
    /// PUT /t/&lt;mã&gt;/up/&lt;key&gt; — tiện ích tải xong video "Tải về điện thoại" thì gửi thẳng vào đây thay vì
    /// lưu bằng chrome.downloads (Chrome bật "Hỏi vị trí lưu" thì lần nào cũng hiện hộp chọn nơi lưu).
    /// Chỉ nhận từ loopback: điện thoại trong mạng KHÔNG được ghi gì lên máy tính.
    /// </summary>
    private async Task UploadAsync(NetworkStream s, IPAddress remote, Request req, byte[] buf, int have)
    {
        if (!IPAddress.IsLoopback(remote)) { await WriteSimpleAsync(s, 403, false); return; }
        if (!req.Path.StartsWith("/t/", StringComparison.Ordinal)) { await WriteSimpleAsync(s, 404, false); return; }
        var afterT = req.Path[3..];
        int slash = afterT.IndexOf('/');
        if (slash < 0
            || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(afterT[..slash]), Encoding.ASCII.GetBytes(_s.Token))
            || !afterT[(slash + 1)..].StartsWith("up/", StringComparison.Ordinal))
        {
            await WriteSimpleAsync(s, 404, false);
            return;
        }
        var key = Uri.UnescapeDataString(afterT[(slash + 4)..]);
        if (!req.Headers.TryGetValue("content-length", out var clText) || !long.TryParse(clText.Trim(), out var len) || len <= 0)
        {
            await WriteSimpleAsync(s, 411, false);
            return;
        }

        var item = _s.Find(key);
        string name;
        lock (_s.Sync)
        {
            if (item is null || item.Key != key || item.Owner != ItemOwner.Extension || item.State != ItemState.Preparing)
                item = null;
            name = item?.Name ?? "";
        }
        if (item is null) { await WriteSimpleAsync(s, 409, false); return; }

        var safe = name;
        foreach (var c in Path.GetInvalidFileNameChars()) safe = safe.Replace(c, '_');
        if (string.IsNullOrWhiteSpace(safe)) safe = "video.mp4";
        if (!PhoneSession.MediaExtensions.Contains(Path.GetExtension(safe)))
        {
            _s.SetFailed(key, ErrorCodes.UnsupportedFormat);
            await WriteSimpleAsync(s, 415, false);
            return;
        }

        var dir = _s.EnsureTempDir();
        try
        {
            if (new DriveInfo(Path.GetPathRoot(dir)!).AvailableFreeSpace < len + 64L * 1024 * 1024)
            {
                await WriteSimpleAsync(s, 507, false);
                return;
            }
        }
        catch { /* không đọc được ổ → cứ ghi, hết chỗ thì lỗi ghi */ }

        var part = Path.Combine(dir, "up-" + item.Id + ".part");
        bool ok = false, handedOff = false;
        try
        {
            await using (var fs = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, FileBuffer,
                                                 FileOptions.Asynchronous | FileOptions.SequentialScan))
            {
                long left = len;
                int first = (int)Math.Min(have, left);
                if (first > 0) { await fs.WriteAsync(buf.AsMemory(0, first)); left -= first; }
                var chunk = new byte[FileBuffer];
                while (left > 0)
                {
                    using var idle = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                    idle.CancelAfter(IdleTimeout);
                    int n = await s.ReadAsync(chunk.AsMemory(0, (int)Math.Min(chunk.Length, left)), idle.Token);
                    if (n <= 0) break;
                    await fs.WriteAsync(chunk.AsMemory(0, n));
                    left -= n;
                }
                ok = left == 0;
            }
            if (!ok) { await WriteSimpleAsync(s, 400, false); return; }

            // nhận đủ → tiện ích xong việc; chuẩn hoá cho điện thoại chạy nền, mục báo "đang chuyển định dạng"
            _s.SetConverting(key);
            handedOff = true;
            _ = FinishUploadAsync(key, part, dir, safe);
            await WriteSimpleAsync(s, 201, false);
        }
        finally
        {
            if (!handedOff) try { if (File.Exists(part)) File.Delete(part); } catch { }
        }
    }

    /// <summary>.part vừa nhận → ffmpeg ra MP4 thường (MediaCompat.PrepareForPhoneAsync) → Ready.</summary>
    private async Task FinishUploadAsync(string key, string part, string dir, string safeName)
    {
        string? dest = null;
        try
        {
            var progress = new InlineProgress(p => _s.SetProgress(key, p));
            dest = await MediaCompat.PrepareForPhoneAsync(part, Path.Combine(dir, Path.GetFileNameWithoutExtension(safeName)),
                progress, _cts.Token);
            if (_cts.IsCancellationRequested) return;   // phiên đã đóng: thư mục tạm bị xoá cả
            if (dest is null)
            {
                PhoneHub.Log("chuẩn hoá không được — gửi nguyên file nhận được");
                dest = Jobs.DownloadPipeline.UniquePath(Path.Combine(dir, safeName));
                File.Move(part, dest);
            }
            if (_s.SetReady(key, dest) is not null)
                try { File.Delete(dest); } catch { }
        }
        catch (Exception ex)
        {
            PhoneHub.Log("chuẩn hoá file gửi lên: " + ex.GetType().Name);
            _s.SetFailed(key, ErrorCodes.FileGone);
        }
        finally
        {
            try { if (File.Exists(part)) File.Delete(part); } catch { }
        }
    }

    /// <summary>IProgress gọi thẳng (Progress&lt;T&gt; đẩy qua thread pool → có thể tới lộn thứ tự).</summary>
    private sealed class InlineProgress(Action<double> report) : IProgress<double>
    {
        public void Report(double value) => report(value);
    }

    private static async Task<bool> NotFoundAsync(Stream s, bool keepAlive)
    {
        await WriteHeadAsync(s, 404, [], 0, keepAlive);
        return keepAlive;
    }

    // ================= trang =================

    private static string? _pageTemplate;

    private static string PageTemplate()
    {
        if (_pageTemplate is not null) return _pageTemplate;
        using var st = Assembly.GetExecutingAssembly().GetManifestResourceStream("phone-index.html")
                       ?? throw new InvalidOperationException("thiếu phone-index.html");
        using var sr = new StreamReader(st, Encoding.UTF8);
        return _pageTemplate = sr.ReadToEnd();
    }

    /// <summary>Trang kèm chữ theo ngôn ngữ đang chọn của ứng dụng (khoá ph* trong Loc, FR-004).</summary>
    public static string BuildPage()
    {
        var data = new { lang = Loc.Current == Lang.En ? "en" : "vi", text = Loc.WithPrefix("ph") };
        // bộ mã hoá mặc định thoát < > & thành <...; thêm thoát "</" cho chắc
        var json = JsonSerializer.Serialize(data).Replace("</", "<\\/");
        return PageTemplate().Replace("<!--DCD-->", "<script>window.DCD=" + json + ";</script>");
    }

    private const string PageCsp =
        "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

    private static async Task<bool> PageAsync(Stream s, bool head, bool keepAlive)
    {
        var body = Encoding.UTF8.GetBytes(BuildPage());
        await WriteHeadAsync(s, 200,
            [("Content-Type", "text/html; charset=utf-8"), ("Content-Security-Policy", PageCsp)],
            body.Length, keepAlive);
        if (!head) await s.WriteAsync(body);
        return keepAlive;
    }

    // ================= api/state =================

    private static readonly JsonSerializerOptions StateJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <summary>JSON trạng thái phiên — KHÔNG có đường dẫn, mã, SSID hay mật khẩu.</summary>
    public object StatePayload(Receiver r)
    {
        lock (_s.Sync)
        {
            var items = _s.Items.Select(i => new
            {
                id = i.Id,
                name = i.Name,
                size = i.Size,
                state = i.State.ToString().ToLowerInvariant(),
                progress = i.State is ItemState.Preparing or ItemState.Converting ? i.Progress : null,
                thumb = i.Thumb is not null,
                iosOk = i.IosOk,
                androidOk = i.AndroidOk,
                errorCode = i.State == ItemState.Failed ? i.ErrorCode : null,
            }).ToList();
            var received = new Dictionary<string, double>();
            foreach (var i in _s.Items)
                if (i.Size > 0 && r.Ranges.TryGetValue(i.Id, out var rs))
                    received[i.Id] = Math.Round(rs.Fraction(i.Size), 4);
            return new
            {
                lang = Loc.Current == Lang.En ? "en" : "vi",
                pc = Environment.MachineName,
                items,
                you = new
                {
                    platform = r.Platform switch { PhonePlatform.Ios => "ios", PhonePlatform.Android => "android", _ => "other" },
                    received,
                },
            };
        }
    }

    private async Task<bool> StateAsync(Stream s, bool head, Receiver r, bool keepAlive)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(StatePayload(r), StateJson);
        await WriteHeadAsync(s, 200, [("Content-Type", "application/json; charset=utf-8")], body.Length, keepAlive);
        if (!head) await s.WriteAsync(body);
        return keepAlive;
    }

    // ================= ảnh thu nhỏ =================

    private async Task<bool> ThumbAsync(Stream s, bool head, string itemId, bool keepAlive)
    {
        string? path;
        lock (_s.Sync) path = _s.Items.FirstOrDefault(i => i.Id == itemId)?.Thumb;
        if (path is null || !File.Exists(path)) return await NotFoundAsync(s, keepAlive);
        var body = await File.ReadAllBytesAsync(path);
        await WriteHeadAsync(s, 200, [("Content-Type", "image/jpeg")], body.Length, keepAlive);
        if (!head) await s.WriteAsync(body);
        return keepAlive;
    }

    // ================= file (xem thử / tải về) =================

    private async Task<bool> FileAsync(Stream s, Request req, bool head, string itemId, bool attachment,
        Receiver receiver, bool keepAlive)
    {
        string? path, name;
        lock (_s.Sync)
        {
            var it = _s.Items.FirstOrDefault(i => i.Id == itemId);
            if (it is null || it.State != ItemState.Ready || it.Path is null) { path = null; name = null; }
            else { path = it.Path; name = it.Name; }
        }
        if (path is null) return await NotFoundAsync(s, keepAlive);

        var fi = new FileInfo(path);
        if (!fi.Exists)
        {
            _s.SetFailed(itemId, ErrorCodes.FileGone);
            await WriteHeadAsync(s, 410, [], 0, keepAlive);
            return keepAlive;
        }

        long size = fi.Length;
        var mtime = fi.LastWriteTimeUtc;
        var etag = $"\"{size}-{mtime.Ticks}\"";
        var lastMod = mtime.ToString("R", CultureInfo.InvariantCulture);

        var headers = new List<(string, string)>
        {
            ("Accept-Ranges", "bytes"),
            ("Content-Type", ContentType(fi.Extension)),
            ("Last-Modified", lastMod),
            ("ETag", etag),
            ("Content-Disposition", Disposition(attachment ? "attachment" : "inline", name!)),
        };

        long start = 0, end = size - 1;
        int status = 200;
        req.Headers.TryGetValue("range", out var range);
        if (range is not null && req.Headers.TryGetValue("if-range", out var ifRange)
            && ifRange != etag && ifRange != lastMod)
            range = null;   // file đã đổi → trả cả file
        switch (ParseRange(range, size, out var rs, out var re))
        {
            case RangeResult.Unsatisfiable:
                await WriteHeadAsync(s, 416, [("Content-Range", $"bytes */{size}"), ("Accept-Ranges", "bytes")], 0, keepAlive);
                return keepAlive;
            case RangeResult.Ok:
                status = 206;
                start = rs;
                end = re;
                headers.Add(("Content-Range", $"bytes {start}-{end}/{size}"));
                break;
        }
        long length = size == 0 ? 0 : end - start + 1;

        await WriteHeadAsync(s, status, headers, length, keepAlive);
        if (head || length == 0) return keepAlive;

        lock (_s.Sync) receiver.OpenConnections++;
        _s.Touch();
        try
        {
            await using var fs = new FileStream(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete, FileBuffer, FileOptions.SequentialScan | FileOptions.Asynchronous);
            fs.Seek(start, SeekOrigin.Begin);
            var buffer = new byte[FileBuffer];
            long pos = start, left = length;
            while (left > 0)
            {
                int want = (int)Math.Min(buffer.Length, left);
                int n = await fs.ReadAsync(buffer.AsMemory(0, want), _cts.Token);
                if (n <= 0) break;
                using (var wt = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token))
                {
                    wt.CancelAfter(WriteTimeout);
                    await s.WriteAsync(buffer.AsMemory(0, n), wt.Token);
                }
                if (attachment)
                {
                    // chỉ route tải mới tính tiến độ nhận — xem thử không phải là đã tải (R9)
                    lock (_s.Sync)
                    {
                        if (!receiver.Ranges.TryGetValue(itemId, out var set)) receiver.Ranges[itemId] = set = new RangeSet();
                        set.Add(pos, pos + n);
                        receiver.AddBytes(n);
                    }
                }
                pos += n;
                left -= n;
                _s.Touch();
            }
            if (left > 0) return false;   // file ngắn đi giữa chừng → đóng kết nối
        }
        finally
        {
            lock (_s.Sync) receiver.OpenConnections--;
        }
        return keepAlive;
    }

    public enum RangeResult { None, Ok, Unsatisfiable }

    /// <summary>
    /// Một khoảng bytes=a-b / a- / -n. Nhiều khoảng hoặc sai cú pháp → None (trả cả file);
    /// nằm ngoài file → Unsatisfiable (416).
    /// </summary>
    public static RangeResult ParseRange(string? header, long size, out long start, out long end)
    {
        start = 0;
        end = size - 1;
        if (string.IsNullOrWhiteSpace(header)) return RangeResult.None;
        header = header.Trim();
        if (!header.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase)) return RangeResult.None;
        var spec = header[6..].Trim();
        if (spec.Contains(',')) return RangeResult.None;
        int dash = spec.IndexOf('-');
        if (dash < 0) return RangeResult.None;
        var a = spec[..dash].Trim();
        var b = spec[(dash + 1)..].Trim();

        if (a.Length == 0)
        {
            if (!long.TryParse(b, NumberStyles.None, CultureInfo.InvariantCulture, out var n)) return RangeResult.None;
            if (n == 0 || size == 0) return RangeResult.Unsatisfiable;
            start = Math.Max(0, size - n);
            end = size - 1;
            return RangeResult.Ok;
        }
        if (!long.TryParse(a, NumberStyles.None, CultureInfo.InvariantCulture, out var from)) return RangeResult.None;
        long to = size - 1;
        if (b.Length > 0 && !long.TryParse(b, NumberStyles.None, CultureInfo.InvariantCulture, out to)) return RangeResult.None;
        if (b.Length > 0 && to < from) return RangeResult.None;
        if (from >= size) return RangeResult.Unsatisfiable;
        start = from;
        end = Math.Min(to, size - 1);
        return RangeResult.Ok;
    }

    public static string ContentType(string ext) => ext.ToLowerInvariant() switch
    {
        ".mp4" or ".m4v" => "video/mp4",
        ".webm" => "video/webm",
        ".mkv" => "video/x-matroska",
        ".mov" => "video/quicktime",
        ".ts" => "video/mp2t",
        ".3gp" => "video/3gpp",
        ".mp3" => "audio/mpeg",
        ".m4a" => "audio/mp4",
        ".aac" => "audio/aac",
        ".opus" or ".ogg" => "audio/ogg",
        ".wav" => "audio/wav",
        ".flac" => "audio/flac",
        _ => "application/octet-stream",
    };

    /// <summary>filename="ascii" cho trình duyệt cũ + filename*=UTF-8''… giữ nguyên dấu tiếng Việt.</summary>
    public static string Disposition(string kind, string name)
    {
        var ascii = AsciiName(name);
        return $"{kind}; filename=\"{ascii}\"; filename*=UTF-8''{Uri.EscapeDataString(name)}";
    }

    private static string AsciiName(string name)
    {
        var d = name.Replace('đ', 'd').Replace('Đ', 'D').Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var c in d)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            sb.Append(c is >= ' ' and < (char)127 && c != '"' && c != '\\' ? c : '_');
        }
        return sb.ToString();
    }

    // ================= ghi phản hồi =================

    private static string Reason(int status) => status switch
    {
        200 => "OK", 201 => "Created", 206 => "Partial Content", 301 => "Moved Permanently", 400 => "Bad Request",
        403 => "Forbidden", 404 => "Not Found", 405 => "Method Not Allowed", 409 => "Conflict", 410 => "Gone",
        411 => "Length Required", 415 => "Unsupported Media Type", 416 => "Range Not Satisfiable",
        431 => "Request Header Fields Too Large", 503 => "Service Unavailable", 507 => "Insufficient Storage", _ => "Error",
    };

    private static async Task WriteHeadAsync(Stream s, int status, IEnumerable<(string, string)> headers,
        long contentLength, bool keepAlive)
    {
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(status).Append(' ').Append(Reason(status)).Append("\r\n");
        foreach (var (k, v) in headers) sb.Append(k).Append(": ").Append(v).Append("\r\n");
        sb.Append("Cache-Control: no-store\r\n");
        sb.Append("X-Content-Type-Options: nosniff\r\n");
        sb.Append("Referrer-Policy: no-referrer\r\n");
        sb.Append("Content-Length: ").Append(contentLength).Append("\r\n");
        sb.Append(keepAlive ? "Connection: keep-alive\r\n" : "Connection: close\r\n");
        sb.Append("\r\n");
        // tên file đã percent-encode → phần đầu luôn là ASCII
        await s.WriteAsync(Encoding.ASCII.GetBytes(sb.ToString()));
    }

    private static Task WriteSimpleAsync(Stream s, int status, bool keepAlive) =>
        WriteHeadAsync(s, status, [], 0, keepAlive);
}
