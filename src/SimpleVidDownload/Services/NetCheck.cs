using System.Diagnostics;
using System.Net;
using System.Net.Sockets;

namespace SimpleVidDownload.Services;

/// <summary>
/// yt-dlp luôn chạy bằng IPv4 khi máy có IPv4 (--force-ipv4). Lý do, đo trên máy thật 2026-12-17:
///  - IPv6 "nửa vời": www.youtube.com có AAAA nhưng gói không đi → yt-dlp (Python, không chạy đua
///    IPv6/IPv4 như Chrome) đứng chờ — bước "Downloading webpage" mất 161 s, cả lượt tải 270 s;
///  - tệ hơn: link video YouTube gắn với địa chỉ IP lúc lấy trang. Trang lấy qua IPv4 (sau khi IPv6
///    hỏng) mà máy chủ googlevideo của nhà mạng lại vào được bằng IPv6 → tải bằng IPv6 → 403 Forbidden.
///  - IPv6 lúc được lúc không, nên dò "IPv6 có chạy không" một lần là không đủ tin (đã gặp: lần dò
///    thấy chạy, lượt tải sau đó vẫn hỏng). Ép IPv4 thì trang và link luôn cùng một địa chỉ.
/// Chỉ khi IPv4 không ra được ngoài (mạng chỉ có IPv6) mới để yt-dlp tự chọn như cũ.
/// </summary>
public static class NetCheck
{
    private const string Host = "www.youtube.com";
    private static readonly TimeSpan Wait = TimeSpan.FromSeconds(4);
    private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(60);

    private static readonly object Gate = new();
    private static Task<bool>? _check;
    private static long _checkedAt;

    /// <summary>Bắt đầu dò ngay (gọi lúc khởi động) để lần tải đầu khỏi phải chờ.</summary>
    public static void Start() => _ = Ipv4OkAsync();

    /// <summary>true = IPv4 ra được Internet → ép yt-dlp dùng IPv4.</summary>
    public static Task<bool> Ipv4OkAsync()
    {
        lock (Gate)
        {
            // kết quả "được" nhớ luôn; "không được" (mất mạng lúc dò...) thì 60 s sau dò lại
            bool stale = _check is { IsCompleted: true } c && !c.Result
                         && Environment.TickCount64 - _checkedAt > RetryAfter.TotalMilliseconds;
            if (_check is null || stale)
            {
                _checkedAt = Environment.TickCount64;
                _check = Task.Run(CheckAsync);
            }
            return _check;
        }
    }

    /// <summary>Thêm --force-ipv4 vào lệnh yt-dlp (gọi ở MỌI chỗ chạy yt-dlp).</summary>
    public static async Task ApplyAsync(ProcessStartInfo psi)
    {
        if (await Ipv4OkAsync().ConfigureAwait(false)) psi.ArgumentList.Insert(0, "--force-ipv4");
    }

    private static async Task<bool> CheckAsync()
    {
        try
        {
            using var cts = new CancellationTokenSource(Wait);
            var v4 = await Dns.GetHostAddressesAsync(Host, AddressFamily.InterNetwork, cts.Token);
            foreach (var ip in v4.Take(2))
            {
                try
                {
                    using var s = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
                    await s.ConnectAsync(new IPEndPoint(ip, 443), cts.Token);
                    return true;
                }
                catch (SocketException) { }
            }
            return false;
        }
        catch
        {
            return false;   // không dò được (mất mạng, DNS lỗi) → để yt-dlp tự lo như cũ, 60 s sau dò lại
        }
    }
}
