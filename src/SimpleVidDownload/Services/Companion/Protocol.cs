using System.Security.Principal;

namespace SimpleVidDownload.Services.Companion;

/// <summary>
/// Hằng số giao thức tiện ích ⇄ ứng dụng đồng hành. Phải khớp extension/shared/protocol.js
/// và specs/001-chrome-video-extension/contracts/native-messaging.md.
/// </summary>
public static class Protocol
{
    /// <summary>Phiên bản giao thức. Lệch với tiện ích → PROTOCOL_MISMATCH.</summary>
    public const int Version = 1;

    public const string HostName = "com.dcdownload.host";

    /// <summary>Cố định nhờ trường "key" trong extension/manifest.json (tools/extension-id.txt).</summary>
    public const string ExtensionId = "pgjaikajpfomgjechjjdfgmoooimeplb";

    /// <summary>
    /// Pipe riêng cho từng người dùng Windows: hai người cùng đăng nhập một máy thì mỗi người
    /// một agent, không ai nhìn thấy tác vụ (và cookie) của người kia.
    /// </summary>
    public static string PipeName => "DCDownload.Agent." + WindowsIdentity.GetCurrent().User;

    /// <summary>Mutex bảo đảm mỗi người dùng chỉ có một agent.</summary>
    public const string AgentMutex = @"Local\DCDownload.Agent";
}

/// <summary>Mã lỗi gửi cho tiện ích. Tiện ích tự dịch ra chữ — agent không gửi chữ cho người dùng.</summary>
public static class ErrorCodes
{
    public const string ProtocolMismatch = "PROTOCOL_MISMATCH";
    public const string AgentStartFailed = "AGENT_START_FAILED";
    public const string EngineMissing = "ENGINE_MISSING";
    public const string UnsupportedUrl = "UNSUPPORTED_URL";
    public const string Drm = "DRM";
    public const string FragmentOnly = "FRAGMENT_ONLY";
    public const string MergeFailed = "MERGE_FAILED";
    public const string UpscaleFailed = "UPSCALE_FAILED";
    public const string NoGpu = "NO_GPU";
    public const string NoAiTool = "NO_AI_TOOL";
    public const string SessionExpired = "SESSION_EXPIRED";
    public const string Disk = "DISK";
    public const string FileGone = "FILE_GONE";
    public const string DownloadFailed = "DOWNLOAD_FAILED";
    public const string Cancelled = "CANCELLED";
    // gửi sang điện thoại (spec 002)
    public const string AppOutdated = "APP_OUTDATED";
    public const string SessionGone = "SESSION_GONE";
    public const string UnsupportedFormat = "UNSUPPORTED_FORMAT";
}
