using System.Buffers.Binary;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text;

namespace SimpleVidDownload.Services.Companion;

/// <summary>
/// Khung native messaging: 4 byte độ dài (uint32 little-endian) + JSON UTF-8.
/// Dùng y nguyên trên stdio (trình duyệt ⇄ host) và trên named pipe (host ⇄ agent),
/// nên host chỉ việc chép khung qua lại.
/// </summary>
public static class NativeFraming
{
    /// <summary>Tiện ích → agent tối đa 4 MB một thông điệp (contracts).</summary>
    public const int MaxReadBytes = 4 * 1024 * 1024;

    /// <summary>Agent → tiện ích tối đa 1 MB — giới hạn cứng của Chrome.</summary>
    public const int MaxWriteBytes = 1024 * 1024;

    // mỗi stream một khoá: nhiều tác vụ cùng phát sự kiện mà không khoá thì khung bị trộn byte
    private static readonly ConditionalWeakTable<Stream, SemaphoreSlim> Locks = new();

    /// <summary>Đọc một khung. Hết dữ liệu (đầu kia đóng) thì trả null.</summary>
    public static async Task<string?> ReadAsync(Stream s, CancellationToken ct = default)
    {
        var head = new byte[4];
        if (!await ReadExactAsync(s, head, ct)) return null;
        var len = BinaryPrimitives.ReadUInt32LittleEndian(head);
        if (len > MaxReadBytes) throw new InvalidDataException($"Khung quá lớn: {len} byte");
        if (len == 0) return "";
        var body = new byte[len];
        if (!await ReadExactAsync(s, body, ct)) return null;
        return Encoding.UTF8.GetString(body);
    }

    /// <summary>Ghi một khung (khoá theo stream). Mặc định chặn khung &gt; 1 MB.</summary>
    public static async Task WriteAsync(Stream s, string json, CancellationToken ct = default,
                                        int maxBytes = MaxWriteBytes)
    {
        var body = Encoding.UTF8.GetBytes(json);
        if (body.Length > maxBytes) throw new InvalidDataException($"Khung quá lớn để gửi: {body.Length} byte");

        var frame = new byte[4 + body.Length];
        BinaryPrimitives.WriteUInt32LittleEndian(frame, (uint)body.Length);
        body.CopyTo(frame, 4);

        var gate = Locks.GetValue(s, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            await s.WriteAsync(frame, ct);
            await s.FlushAsync(ct);
        }
        finally { gate.Release(); }
    }

    private static async Task<bool> ReadExactAsync(Stream s, byte[] buf, CancellationToken ct)
    {
        int got = 0;
        while (got < buf.Length)
        {
            int n = await s.ReadAsync(buf.AsMemory(got), ct);
            if (n == 0) return false;
            got += n;
        }
        return true;
    }
}
