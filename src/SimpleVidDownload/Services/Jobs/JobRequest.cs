using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SimpleVidDownload.Services.Jobs;

// Mô hình đúng tên trường của specs/001-chrome-video-extension/contracts/native-messaging.md.
// JSON camelCase, nên "JobId" trong C# là "jobId" trên dây.

/// <summary>Nguồn tải: link trang (yt-dlp tự trích xuất) hoặc link luồng tiện ích đã bắt.</summary>
public record JobSource
{
    /// <summary>"page" hoặc "stream".</summary>
    public string Type { get; init; } = "page";
    public string Url { get; init; } = "";
    /// <summary>HLS | DASH | MP4 | AUDIO — EMBED không bao giờ được gửi tới đây.</summary>
    public string? Kind { get; init; }
    /// <summary>Luồng tiếng đi cặp (hình–tiếng tách đôi) — có thì tải hai luồng rồi ghép.</summary>
    public string? AudioUrl { get; init; }
}

/// <summary>Một cookie lấy từ chrome.cookies.getAll. Chỉ sống trong RAM và file tạm theo tác vụ.</summary>
public record CookieItem
{
    public string Domain { get; init; } = "";
    public bool HostOnly { get; init; }
    public string Path { get; init; } = "/";
    public bool Secure { get; init; }
    public double? ExpirationDate { get; init; }
    public string Name { get; init; } = "";
    public string Value { get; init; } = "";
}

/// <summary>Ngữ cảnh phiên của trình duyệt — KHÔNG bao giờ ghi xuống journal hay log (FR-035).</summary>
public record JobSession
{
    public string Referer { get; init; } = "";
    public string UserAgent { get; init; } = "";
    public List<CookieItem> Cookies { get; init; } = [];
}

public record JobRequest
{
    public string JobId { get; init; } = "";
    public JobSource Source { get; init; } = new();
    public string PageUrl { get; init; } = "";
    public string Title { get; init; } = "";
    /// <summary>0 tốt nhất … 4 ≤480p, 5 = MP3 — như ô chất lượng của ứng dụng máy tính.</summary>
    public int Quality { get; init; }
    public bool Playlist { get; init; }
    /// <summary>0 = tắt, hoặc 1080 / 1440 / 2160.</summary>
    public int UpscaleTarget { get; init; }
    public string Folder { get; init; } = "";
    public bool Live { get; init; }
    public bool Incognito { get; init; }
    public JobSession? Session { get; init; }
    /// <summary>Tải về điện thoại (spec 002, YouTube): tải vào thư mục tạm của phiên gửi, ưu tiên H.264.</summary>
    public bool ToPhone { get; init; }
}

public enum JobState { Queued, Running, Merging, Upscaling, Done, Failed, Cancelled, Interrupted }

/// <summary>Ảnh chụp trạng thái tác vụ gửi cho tiện ích (sự kiện job.update, job.list, hello).</summary>
public record JobSnapshot
{
    public string JobId { get; init; } = "";
    public JobState State { get; init; }
    /// <summary>Mã giai đoạn: probing, fetching, dlVideo, dlAudio, merging, mergeAv, upscaling, recording...</summary>
    public string Stage { get; init; } = "";
    /// <summary>Tham số cho chữ của giai đoạn (vd srcNeedsAi {0}p {1}p). Có thể rỗng.</summary>
    public List<object> StageArgs { get; init; } = [];
    public double? Progress { get; init; }
    public long? SpeedBps { get; init; }
    public int? EtaSec { get; init; }
    public int? LiveElapsedSec { get; init; }
    public string Title { get; init; } = "";
    public string Url { get; init; } = "";
    public string OutputPath { get; init; } = "";
    public string UpscaledPath { get; init; } = "";
    public int RequestedHeight { get; init; }
    public int ActualHeight { get; init; }
    public string? ErrorCode { get; init; }
    public long CreatedAt { get; init; }
    public long? FinishedAt { get; init; }
    public bool Live { get; init; }
    /// <summary>Tác vụ từ tab ẩn danh: tiện ích không ghi lịch sử, agent không ghi journal.</summary>
    public bool Incognito { get; init; }
    public bool Acked { get; init; }
    /// <summary>Tác vụ con của playlist mang mã tác vụ cha.</summary>
    public string? ParentJobId { get; init; }
    public string Engine { get; init; } = "companion";
    /// <summary>Phiên gửi của tác vụ toPhone (spec 002), null với tác vụ thường.</summary>
    public string? PhoneSessionId { get; init; }

    public bool IsFinal => State is JobState.Done or JobState.Failed or JobState.Cancelled or JobState.Interrupted;
}

public static class JobJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        // giữ nguyên chữ tiếng Việt trong tiêu đề, khỏi thành ạ...
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    public static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
}
