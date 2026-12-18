using System.IO;
using System.Net;
using System.Security.Cryptography;
using SimpleVidDownload.Services.Companion;

namespace SimpleVidDownload.Services.Phone;

public enum SessionState { Opening, Sharing, Failed, Ended }
public enum SessionOrigin { App, Agent }
public enum ItemState { Preparing, Ready, Failed, Converting }
public enum ItemOwner { App, Extension }
public enum PhonePlatform { Ios, Android, Other }

/// <summary>Một video trong phiên gửi (data-model §2). Mọi trường đọc/ghi dưới lock của phiên.</summary>
public sealed class PhoneItem
{
    public string Id { get; init; } = "";
    /// <summary>Khoá phía tiện ích / tác vụ (thường là jobId) cho phone.item / phone.ended.</summary>
    public string? Key { get; init; }
    public string Name { get; set; } = "";
    /// <summary>Đường dẫn tuyệt đối. Null khi còn Preparing. KHÔNG BAO GIỜ gửi ra điện thoại.</summary>
    public string? Path { get; set; }
    public long Size { get; set; }
    /// <summary>Tick của lần sửa file — cùng Size làm ETag.</summary>
    public long MtimeTicks { get; set; }
    public ItemState State { get; set; }
    public double? Progress { get; set; }
    public string? ErrorCode { get; set; }
    /// <summary>Bản tạm: xoá khi hết phiên, trừ khi Kept.</summary>
    public bool Temp { get; init; }
    /// <summary>Extension → ứng dụng không bao giờ xoá file này (research R12).</summary>
    public ItemOwner Owner { get; init; }
    public bool Kept { get; set; }
    public bool? IosOk { get; set; }
    public bool? AndroidOk { get; set; }
    /// <summary>Ảnh thu nhỏ (jpg trong thư mục phiên), null khi chưa có.</summary>
    public string? Thumb { get; set; }
    /// <summary>Giữ lại thì chuyển vào đâu (null → thư mục tải trong Settings).</summary>
    public string? KeepFolder { get; set; }
    /// <summary>Mục này là bản chuyển định dạng của mục nào (FR-022).</summary>
    public string? ConvertedFrom { get; init; }
}

/// <summary>Một điện thoại đã kết nối (data-model §3).</summary>
public sealed class Receiver
{
    public IPAddress Ip { get; init; } = IPAddress.None;
    public string Label { get; set; } = "";
    public PhonePlatform Platform { get; set; }
    /// <summary>Khoảng byte đã gửi qua route TẢI (không tính xem thử), theo itemId.</summary>
    public Dictionary<string, RangeSet> Ranges { get; } = [];
    public int OpenConnections { get; set; }
    public long LastSeen { get; set; }

    // trung bình trượt 3 s
    private readonly Queue<(long Tick, long Bytes)> _samples = new();

    public void AddBytes(long n)
    {
        var now = Environment.TickCount64;
        _samples.Enqueue((now, n));
        Trim(now);
    }

    public long SpeedBps
    {
        get
        {
            var now = Environment.TickCount64;
            Trim(now);
            long sum = 0;
            foreach (var s in _samples) sum += s.Bytes;
            return sum / 3;
        }
    }

    private void Trim(long now)
    {
        while (_samples.Count > 0 && now - _samples.Peek().Tick > 3000) _samples.Dequeue();
    }

    public static (string Label, PhonePlatform Platform) FromUserAgent(string ua)
    {
        ua ??= "";
        if (ua.Contains("iPhone", StringComparison.OrdinalIgnoreCase)) return ("iPhone", PhonePlatform.Ios);
        if (ua.Contains("iPad", StringComparison.OrdinalIgnoreCase)) return ("iPad", PhonePlatform.Ios);
        if (ua.Contains("Android", StringComparison.OrdinalIgnoreCase))
        {
            // "Android 14; SM-A546E" → "Android · SM-A546E" (Chrome mới rút gọn UA thành "K" thì thôi)
            var m = System.Text.RegularExpressions.Regex.Match(ua, @"Android [\d.]+; ([^;)]+)");
            var model = m.Success ? m.Groups[1].Value.Trim() : "";
            if (model.Length > 1 && model.Length < 30 && !model.Equals("K", StringComparison.Ordinal))
                return ("Android · " + model, PhonePlatform.Android);
            return ("Android", PhonePlatform.Android);
        }
        if (ua.Contains("Windows", StringComparison.OrdinalIgnoreCase)) return ("Windows", PhonePlatform.Other);
        if (ua.Contains("Macintosh", StringComparison.OrdinalIgnoreCase)) return ("Mac / iPad", PhonePlatform.Other);
        return ("", PhonePlatform.Other);
    }
}

/// <summary>
/// Một lần mở cửa sổ gửi (data-model §1). Mã bí mật, SSID, mật khẩu chỉ nằm trong RAM (FR-025).
/// Truy cập từ luồng giao diện và luồng máy chủ: mọi đọc/ghi Items/Receivers giữ <see cref="Sync"/>.
/// </summary>
public sealed class PhoneSession
{
    /// <summary>Đuôi file media được phép gửi (FR-024, research R12).</summary>
    public static readonly HashSet<string> MediaExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".mp4", ".m4v", ".mov", ".mkv", ".webm", ".mp3", ".m4a", ".aac", ".opus", ".ogg", ".wav",
        ".flac", ".ts", ".3gp",
    };

    public static string PhoneTempRoot => System.IO.Path.Combine(System.IO.Path.GetTempPath(), "DCDownload", "phone");

    public object Sync { get; } = new();

    /// <summary>12 ký tự hex — tên thư mục tạm, sessionId trong native messaging. Không phải mã bí mật.</summary>
    public string Id { get; } = Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
    /// <summary>128 bit base64url (22 ký tự), nằm trong đường dẫn /t/&lt;Token&gt;/. Chỉ trong RAM.</summary>
    public string Token { get; } = Base64Url(RandomNumberGenerator.GetBytes(16));

    public List<PhoneItem> Items { get; } = [];
    public Dictionary<IPAddress, Receiver> Receivers { get; } = [];
    public LanChoice? Network { get; set; }
    public int Port { get; set; }
    public string? TempDir { get; private set; }
    public SessionOrigin Origin { get; init; }
    public long LastActivity { get; private set; } = Environment.TickCount64;
    public SessionState State { get; private set; } = SessionState.Opening;

    /// <summary>Thông báo cho cửa sổ gửi hiện một lần (vd. file bị bỏ qua khi mở bằng --send).</summary>
    public string? Notice { get; set; }

    public PhoneServer? Server { get; set; }
    public Hotspot? Hotspot { get; set; }

    /// <summary>Mục hoặc trạng thái đổi — cửa sổ gửi vẽ lại (gọi ngoài lock, có thể từ luồng bất kỳ).</summary>
    public event Action? Changed;
    /// <summary>Mục vừa thêm (đã Ready) — chạy ảnh thu nhỏ + ffprobe.</summary>
    public event Action<PhoneItem>? ItemReady;
    /// <summary>Người dùng bấm Giữ lại: file đã chuyển sang ItemPath mới.</summary>
    public event Action<PhoneItem>? ItemKept;
    /// <summary>Phiên vừa kết thúc.</summary>
    public event Action<PhoneSession>? Ended;

    private int _nextItem;
    private FileStream? _lock;

    public string Url => Network is null || Port == 0 ? "" : $"http://{Network.Address}:{Port}/t/{Token}/";

    public void Touch() => LastActivity = Environment.TickCount64;

    private void Raise() { Touch(); try { Changed?.Invoke(); } catch { } }

    /// <summary>Báo cửa sổ vẽ lại sau khi sửa trường của mục từ ngoài (ảnh thu nhỏ, ffprobe...).</summary>
    public void Notify() => Raise();

    public void SetState(SessionState s)
    {
        lock (Sync) State = s;
        Raise();
    }

    // ================= mục =================

    /// <summary>Kiểm FR-024: null nếu hợp lệ, không thì mã lỗi (FILE_GONE / UNSUPPORTED_FORMAT).</summary>
    public static string? Validate(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !System.IO.Path.IsPathFullyQualified(path)) return ErrorCodes.FileGone;
        try
        {
            if (!File.Exists(path)) return ErrorCodes.FileGone;
            var attr = File.GetAttributes(path);
            if (attr.HasFlag(FileAttributes.Directory) || attr.HasFlag(FileAttributes.ReparsePoint)) return ErrorCodes.FileGone;
        }
        catch { return ErrorCodes.FileGone; }
        if (!MediaExtensions.Contains(System.IO.Path.GetExtension(path))) return ErrorCodes.UnsupportedFormat;
        return null;
    }

    /// <summary>Thêm file đã có sẵn. Trả mục mới, hoặc ném AgentException(mã) khi không hợp lệ.</summary>
    public PhoneItem AddFile(string path, string? name, bool temp, ItemOwner owner, string? key = null,
        string? convertedFrom = null)
    {
        var bad = Validate(path);
        if (bad is not null) throw new AgentException(bad);
        var fi = new FileInfo(path);
        PhoneItem item;
        lock (Sync)
        {
            item = new PhoneItem
            {
                Id = "i" + (++_nextItem),
                Key = key,
                Name = CleanName(string.IsNullOrWhiteSpace(name) ? fi.Name : name!, fi.Extension),
                Path = fi.FullName,
                Size = fi.Length,
                MtimeTicks = fi.LastWriteTimeUtc.Ticks,
                State = ItemState.Ready,
                Temp = temp,
                Owner = owner,
                ConvertedFrom = convertedFrom,
            };
            Items.Add(item);
        }
        Raise();
        try { ItemReady?.Invoke(item); } catch { }
        return item;
    }

    /// <summary>Mục cho video sắp tải (Tải về điện thoại): Preparing, mã QR hiện ngay (FR-027).</summary>
    public PhoneItem AddPending(string key, string name, bool temp, ItemOwner owner, ItemState state = ItemState.Preparing,
        string? convertedFrom = null)
    {
        PhoneItem item;
        lock (Sync)
        {
            item = new PhoneItem
            {
                Id = "i" + (++_nextItem), Key = key, Name = string.IsNullOrWhiteSpace(name) ? "video" : name,
                State = state, Progress = 0, Temp = temp, Owner = owner, ConvertedFrom = convertedFrom,
            };
            Items.Add(item);
        }
        Raise();
        return item;
    }

    public PhoneItem? Find(string idOrKey)
    {
        lock (Sync) return Items.FirstOrDefault(i => i.Id == idOrKey) ?? Items.FirstOrDefault(i => i.Key == idOrKey);
    }

    /// <summary>Mục đã tải xong: kiểm FR-024 rồi Ready. Không hợp lệ → Failed/FILE_GONE và trả mã lỗi.</summary>
    public string? SetReady(string idOrKey, string path, bool renameToFile = true)
    {
        var item = Find(idOrKey);
        if (item is null) return ErrorCodes.FileGone;
        var bad = Validate(path);
        if (bad is not null)
        {
            SetFailed(item.Id, ErrorCodes.FileGone);
            return bad;
        }
        var fi = new FileInfo(path);
        lock (Sync)
        {
            item.Path = fi.FullName;
            item.Size = fi.Length;
            item.MtimeTicks = fi.LastWriteTimeUtc.Ticks;
            if (renameToFile) item.Name = fi.Name;
            item.State = ItemState.Ready;
            item.Progress = null;
            item.ErrorCode = null;
        }
        Raise();
        try { ItemReady?.Invoke(item); } catch { }
        return null;
    }

    /// <summary>File đã về máy, đang chuẩn hoá cho điện thoại (ffmpeg): Converting, tiến độ qua SetProgress.</summary>
    public void SetConverting(string idOrKey)
    {
        var item = Find(idOrKey);
        if (item is null) return;
        lock (Sync)
        {
            item.State = ItemState.Converting;
            item.Progress = 0;
        }
        Raise();
    }

    public void SetFailed(string idOrKey, string code)
    {
        var item = Find(idOrKey);
        if (item is null) return;
        lock (Sync)
        {
            item.State = ItemState.Failed;
            item.ErrorCode = code;
            item.Progress = null;
        }
        Raise();
    }

    public void SetProgress(string idOrKey, double? progress)
    {
        var item = Find(idOrKey);
        if (item is null) return;
        bool changed;
        lock (Sync)
        {
            if (item.State is not (ItemState.Preparing or ItemState.Converting)) return;
            var p = progress is double d ? Math.Clamp(d, 0, 1) : (double?)null;
            changed = item.Progress != p;
            item.Progress = p;
        }
        if (changed) Raise();
    }

    public void Remove(string idOrKey)
    {
        var item = Find(idOrKey);
        if (item is null) return;
        lock (Sync) Items.Remove(item);
        Raise();
    }

    /// <summary>
    /// Giữ lại trên máy tính (FR-028): file nằm trong thư mục tạm của phiên (bản tạm của ứng dụng, hoặc
    /// file tiện ích gửi thẳng vào phiên) chuyển sang thư mục tải; file tiện ích lưu bằng chrome.downloads
    /// thì chỉ đánh dấu (vốn đã nằm trong Tải xuống, tiện ích sẽ không xoá nó).
    /// </summary>
    public void Keep(string itemId)
    {
        var item = Find(itemId);
        if (item is null) return;
        string? from;
        lock (Sync)
        {
            if (item.Kept || !item.Temp || item.State != ItemState.Ready) return;
            from = item.Path;
        }
        bool inTemp = from is not null && TempDir is not null
                      && System.IO.Path.GetFullPath(from).StartsWith(System.IO.Path.GetFullPath(TempDir) + System.IO.Path.DirectorySeparatorChar,
                                                                    StringComparison.OrdinalIgnoreCase);
        if (from is not null && (item.Owner == ItemOwner.App || inTemp))
        {
            var folder = item.KeepFolder;
            if (string.IsNullOrWhiteSpace(folder)) folder = DownloadFolder();
            Directory.CreateDirectory(folder);
            var dest = Jobs.DownloadPipeline.UniquePath(System.IO.Path.Combine(folder, System.IO.Path.GetFileName(from)));
            File.Move(from, dest);
            lock (Sync) item.Path = dest;
        }
        lock (Sync) item.Kept = true;
        Raise();
        try { ItemKept?.Invoke(item); } catch { }
    }

    /// <summary>Thư mục tải mặc định của ứng dụng (như ô Lưu vào ở cửa sổ chính).</summary>
    public static string DownloadFolder()
    {
        var s = Settings.Load();
        return !string.IsNullOrWhiteSpace(s.Folder) && Directory.Exists(s.Folder) ? s.Folder! : Settings.DefaultFolder;
    }

    private static string CleanName(string name, string ext)
    {
        name = name.Trim();
        foreach (var c in System.IO.Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        if (!string.IsNullOrEmpty(ext) && !name.EndsWith(ext, StringComparison.OrdinalIgnoreCase)) name += ext;
        return name;
    }

    // ================= điện thoại nhận =================

    public Receiver ReceiverFor(IPAddress ip, string userAgent)
    {
        lock (Sync)
        {
            if (!Receivers.TryGetValue(ip, out var r))
            {
                var (label, platform) = Receiver.FromUserAgent(userAgent);
                r = new Receiver { Ip = ip, Label = label, Platform = platform };
                Receivers[ip] = r;
            }
            else if (r.Platform == PhonePlatform.Other && !string.IsNullOrEmpty(userAgent))
            {
                var (label, platform) = Receiver.FromUserAgent(userAgent);
                if (platform != PhonePlatform.Other) { r.Label = label; r.Platform = platform; }
            }
            r.LastSeen = Environment.TickCount64;
            return r;
        }
    }

    /// <summary>Mục đã được ít nhất một điện thoại nhận đủ.</summary>
    public bool ReceivedByAnyone(PhoneItem item)
    {
        lock (Sync) return item.Size > 0 && Receivers.Values.Any(r => r.Ranges.TryGetValue(item.Id, out var rs) && rs.Covers(item.Size));
    }

    public bool AnyOpenConnections
    {
        get { lock (Sync) return Receivers.Values.Any(r => r.OpenConnections > 0); }
    }

    public bool AnyBusyItems
    {
        get { lock (Sync) return Items.Any(i => i.State is ItemState.Preparing or ItemState.Converting); }
    }

    // ================= bản tạm (research R13) =================

    /// <summary>
    /// %TEMP%\DCDownload\phone\&lt;Id&gt;\ kèm file .lock mở FileShare.None suốt phiên: tiến trình khác
    /// dọn bản tạm khi khởi động sẽ không đụng tới thư mục đang dùng.
    /// </summary>
    public string EnsureTempDir()
    {
        lock (Sync)
        {
            if (TempDir is not null) return TempDir;
            var dir = System.IO.Path.Combine(PhoneTempRoot, Id);
            Directory.CreateDirectory(dir);
            _lock = new FileStream(System.IO.Path.Combine(dir, ".lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite,
                FileShare.None);
            TempDir = dir;
            return dir;
        }
    }

    /// <summary>Dọn thư mục phiên còn sót (ứng dụng bị tắt ngang, FR-029). Chỉ xoá thư mục khoá được .lock.</summary>
    public static int SweepStale()
    {
        int n = 0;
        try
        {
            if (!Directory.Exists(PhoneTempRoot)) return 0;
            foreach (var dir in Directory.GetDirectories(PhoneTempRoot))
            {
                var lockPath = System.IO.Path.Combine(dir, ".lock");
                try
                {
                    if (File.Exists(lockPath))
                    {
                        // mở được độc quyền = không còn tiến trình nào giữ phiên này
                        using (new FileStream(lockPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
                    }
                    Directory.Delete(dir, recursive: true);
                    n++;
                }
                catch (IOException) { /* phiên của tiến trình khác đang chạy */ }
                catch (UnauthorizedAccessException) { }
            }
        }
        catch { }
        return n;
    }

    // ================= kết thúc =================

    /// <summary>
    /// Dừng máy chủ, tắt Wi-Fi tạm, xoá bản tạm của ứng dụng không được giữ lại, bỏ khoá thư mục,
    /// rồi phát Ended (data-model §1). Gọi nhiều lần cũng chỉ chạy một lần.
    /// </summary>
    public void End()
    {
        lock (Sync)
        {
            if (State == SessionState.Ended) return;
            State = SessionState.Ended;
        }
        try { Server?.Stop(); } catch { }
        try { Hotspot?.Stop(); } catch { }

        List<PhoneItem> items;
        lock (Sync) items = Items.ToList();
        foreach (var it in items)
        {
            // file của tiện ích: tiện ích tự xoá khi nhận phone.ended — ứng dụng KHÔNG BAO GIỜ đụng vào
            if (!it.Temp || it.Kept || it.Owner != ItemOwner.App || it.Path is null) continue;
            try { if (File.Exists(it.Path)) File.Delete(it.Path); } catch { }
        }

        lock (Sync)
        {
            try { _lock?.Dispose(); } catch { }
            _lock = null;
            if (TempDir is not null)
            {
                try { Directory.Delete(TempDir, recursive: true); } catch { }
            }
        }
        try { Changed?.Invoke(); } catch { }
        try { Ended?.Invoke(this); } catch { }
    }

    private static string Base64Url(byte[] b) =>
        Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
