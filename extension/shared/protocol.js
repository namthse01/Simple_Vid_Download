// Hằng số dùng chung của tiện ích: mã lỗi, trạng thái tác vụ, tên thông điệp nội bộ.
// Nguồn sự thật: specs/001-chrome-video-extension/contracts/extension-internal.md — sửa ở đó trước.
// Tiện ích chạy độc lập, không nói chuyện với ứng dụng DCDownload.

/** Mã lỗi. Trang tự dịch sang chữ (xem ERROR_TEXT_KEY). */
export const ErrorCode = Object.freeze({
  UNSUPPORTED_URL: "UNSUPPORTED_URL",
  UNSUPPORTED_FORMAT: "UNSUPPORTED_FORMAT",
  DRM: "DRM",
  FRAGMENT_ONLY: "FRAGMENT_ONLY",
  MERGE_FAILED: "MERGE_FAILED",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  DISK: "DISK",
  FILE_GONE: "FILE_GONE",
  DOWNLOAD_FAILED: "DOWNLOAD_FAILED",
  CANCELLED: "CANCELLED",
  NO_STREAM: "NO_STREAM",
  EMBED_FAILED: "EMBED_FAILED",
  PAGE_ONLY: "PAGE_ONLY",
  NOT_MEDIA: "NOT_MEDIA",
  DISCONNECTED: "DISCONNECTED",
  // YouTube qua ứng dụng DCDownload (native messaging)
  YT_NEEDS_APP: "YT_NEEDS_APP",
  APP_MISSING: "APP_MISSING",
  AGENT_START_FAILED: "AGENT_START_FAILED",
  PROTOCOL_MISMATCH: "PROTOCOL_MISMATCH",
  ENGINE_MISSING: "ENGINE_MISSING",
});

/** Mã lỗi → khoá loc.js để hiện cho người dùng. */
export const ERROR_TEXT_KEY = Object.freeze({
  UNSUPPORTED_URL: "errLinkUnsupported",
  UNSUPPORTED_FORMAT: "errDash",
  DRM: "errDrm",
  FRAGMENT_ONLY: "fragOnly",
  MERGE_FAILED: "mergeFail",
  SESSION_EXPIRED: "errSession",
  DISK: "errDisk",
  FILE_GONE: "msgFileGone",
  DOWNLOAD_FAILED: "failed",
  CANCELLED: "cancelled",
  NO_STREAM: "errNoStream",
  EMBED_FAILED: "embedFail",
  PAGE_ONLY: "errPageOnly",
  NOT_MEDIA: "errNotMedia",
  DISCONNECTED: "failed",
  YT_NEEDS_APP: "errYtNeedsApp",
  APP_MISSING: "errYtNeedsApp",
  AGENT_START_FAILED: "errAgentStart",
  PROTOCOL_MISMATCH: "errIncompatible",
  ENGINE_MISSING: "errEngineMissing",
});

export const JobState = Object.freeze({
  queued: "queued",
  running: "running",
  merging: "merging",
  upscaling: "upscaling",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "interrupted",
});

/** Tác vụ đã kết thúc (không còn chạy). */
export const FINAL_STATES = Object.freeze(["done", "failed", "cancelled", "interrupted"]);
export const isFinal = (state) => FINAL_STATES.includes(state);


export const Kind = Object.freeze({
  HLS: "HLS",
  DASH: "DASH",
  MP4: "MP4",
  AUDIO: "AUDIO",
  EMBED: "EMBED",
});

/** Bộ cài ứng dụng DCDownload (bản mới nhất trên GitHub Releases) — cần cho YouTube. */
export const INSTALLER_URL = "https://github.com/namthse01/Simple_Vid_Download/releases/latest/download/DCDownload-Setup.exe";

/** Lỗi nghĩa là "chưa có / không mở được ứng dụng" → giao diện hiện nút tải bộ cài. */
export const NEEDS_APP_CODES = Object.freeze(["YT_NEEDS_APP", "APP_MISSING", "AGENT_START_FAILED", "PROTOCOL_MISMATCH", "ENGINE_MISSING"]);

/** Thông điệp nội bộ (content script / popup / trang ⇄ service worker). Với ứng dụng: background/app-bridge.js. */
export const Msg = Object.freeze({
  playerReport: "player.report",
  streamFound: "stream.found",
  overlayDownload: "overlay.download",
  overlayConfig: "overlay.config",
  overlayFeedback: "overlay.feedback",
  overlayQuery: "overlay.query",
  tabGet: "tab.get",
  tabPick: "tab.pick",
  downloadStream: "download.stream",
  jobCancel: "job.cancel",
  jobStop: "job.stop",
  jobRetry: "job.retry",
  jobLog: "job.log",
  jobsList: "jobs.list",
  historyQuery: "history.query",
  historyClear: "history.clear",
  historyRemove: "history.remove",
  fileOpen: "file.open",
  fileReveal: "file.reveal",
  appStatus: "app.status",
  uiChanged: "ui.changed",
  // service worker ⇄ offscreen document (bộ máy tải)
  engineEvent: "engine.event",
  engineHosts: "engine.hosts",
});

/**
 * @typedef {Object} JobSnapshot
 * @property {string} jobId
 * @property {string} state
 * @property {string} stage
 * @property {number|null} progress
 * @property {number|null} speedBps
 * @property {number|null} etaSec
 * @property {number|null} liveElapsedSec
 * @property {string} title
 * @property {string} outputPath
 * @property {number} requestedHeight
 * @property {number} actualHeight
 * @property {string|null} errorCode
 * @property {number} createdAt
 * @property {number|null} finishedAt
 * @property {"engine"|"browser"} [engine]
 * @property {number} [tabId]
 * @property {string} [pageUrl]
 * @property {boolean} [incognito]
 * @property {boolean} [live]
 * @property {number} [downloadId]
 * @property {string} [parentJobId]
 */

/**
 * @typedef {Object} StreamView
 * @property {string} id
 * @property {string} kind
 * @property {string} note
 * @property {string} sizeText
 * @property {string} host
 * @property {string} shortUrl
 * @property {boolean} active
 * @property {boolean} chosen
 * @property {boolean} hasPairedAudio
 * @property {boolean} supported     tải được trong trình duyệt
 * @property {string} [why]          khoá loc.js giải thích vì sao không tải được
 */

/**
 * @typedef {Object} HistoryEntry
 * @property {string} jobId
 * @property {string} title
 * @property {string} pageUrl
 * @property {number} quality
 * @property {"engine"|"browser"} engine
 * @property {string} outputPath
 * @property {number} [downloadId]
 * @property {"done"|"failed"|"cancelled"|"interrupted"} result
 * @property {string|null} errorCode
 * @property {number} finishedAt
 */

/**
 * @typedef {Object} Settings
 * @property {"vi"|"en"} language
 * @property {number} quality        0..4 (chiều cao tối đa khi chọn bản HLS)
 * @property {boolean} saveAs        hỏi nơi lưu mỗi lần tải
 * @property {boolean} overlayButton
 * @property {boolean} adFilter
 * @property {boolean} notifications
 * @property {number} maxParallel
 */
