// Toàn bộ chữ hiển thị của tiện ích, hai thứ tiếng — cùng mẫu với src/SimpleVidDownload/Services/Loc.cs.
// chrome.i18n theo ngôn ngữ trình duyệt và không đổi được lúc chạy, nên tự giữ từ điển (research R11).
// _locales/ chỉ còn dùng cho tên/mô tả trong manifest và tiêu đề menu lúc khởi tạo.
//
// Các khoá chép từ Loc.cs giữ NGUYÊN VĂN — sửa chữ ở app thì sửa cả ở đây.

/** @type {Record<string, [string, string]>} */
import { ERROR_TEXT_KEY } from "./protocol.js";

export const S = {
  // ---------- chép từ Loc.cs ----------
  q0: ["Tốt nhất — 4K nếu có", "Best — 4K if available"],
  q1: ["Tối đa 1440p (2K)", "Up to 1440p (2K)"],
  q2: ["Tối đa 1080p", "Up to 1080p"],
  q3: ["Tối đa 720p", "Up to 720p"],
  q4: ["Tối đa 480p", "Up to 480p"],
  q5: ["Chỉ lấy âm thanh (MP3)", "Audio only (MP3)"],
  u0: ["lên 1080p", "to 1080p"],
  u1: ["lên 1440p (2K)", "to 1440p (2K)"],
  u2: ["lên 4K (2160p)", "to 4K (2160p)"],
  playlist: ["Tải cả playlist", "Whole playlist"],
  upscale: ["Nâng độ phân giải bằng AI", "Upscale with AI"],
  upscaleTip: ["Chỉ dùng khi video gốc không có bản nào nét hơn.\nAI thêm chi tiết thật, nhưng CHẬM: video 1 phút mất khoảng 2 phút xử lý.\nFile gốc vẫn được giữ nguyên.",
               "Only worth it when the source has nothing sharper.\nThe AI adds real detail but is SLOW: about 2 minutes of work per minute of video.\nThe original file is kept."],
  upscaleNoGpu: ["GPU của máy không chạy được AI upscale (GPU not meet requirements)",
                 "This machine's GPU does not meet the requirements for AI upscaling"],
  upscaleNoTool: ["Chưa có công cụ AI — chạy setup.ps1 để tải về",
                  "The AI tool is missing — run setup.ps1 to fetch it"],
  upscaleCheck: ["Đang kiểm tra GPU...", "Checking the GPU..."],
  srcHasIt: ["Nguồn đã có sẵn {0}p — tải thẳng bản gốc, khỏi cần AI.",
             "The source already has {0}p — downloading it directly, no AI needed."],
  srcNeedsAi: ["Nguồn cao nhất chỉ {0}p — sẽ nâng lên {1}p bằng AI sau khi tải.",
               "The source tops out at {0}p — it will be AI-upscaled to {1}p after downloading."],
  upBusy: ["Đang nâng cấp bằng AI... {0}%  (còn ~{1})", "AI upscaling... {0}%  (~{1} left)"],
  upDone: ["✅ Nâng cấp xong! Đã lưu: ", "✅ Upscaled! Saved: "],
  upFail: ["❌ Nâng cấp thất bại — file tải về vẫn còn nguyên.",
           "❌ Upscaling failed — your downloaded file is untouched."],
  upSkip: ["Video đã đủ nét, không cần nâng cấp.", "The video is already sharp enough; no upscaling needed."],
  cancelled: ["Đã hủy tải.", "Download cancelled."],
  doneNamed: ["✅ Xong! Đã lưu: ", "✅ Done! Saved: "],
  failed: ["❌ Có lỗi — xem chi tiết bên dưới.", "❌ Something went wrong — details below."],
  merging: ["Đang ghép / chuyển đổi file...", "Merging / converting the file..."],
  dlVideo: ["Đang tải phần hình...", "Downloading the video track..."],
  dlAudio: ["Đang tải phần tiếng...", "Downloading the audio track..."],
  mergeAv: ["Đang ghép hình + tiếng thành một file...", "Merging video + audio into one file..."],
  mergeFail: ["❌ Ghép hình và tiếng thất bại — xem nhật ký bên dưới.",
              "❌ Could not merge video and audio — see the log below."],
  fragOnly: ["❌ File tải về chỉ là một mảnh giữa video (thiếu phần đầu) nên không phát được — đã xoá.",
             "❌ The download was only a mid-video fragment (no header) so it can't play — removed."],
  rescueTitle: ["Trang này không tải thẳng được", "This page can't be downloaded directly"],
  rescueBody: ["Đừng lo, app vẫn tải được. Bấm nút bên cạnh để mở trang trong trình duyệt, phát video lên rồi app sẽ tự bắt lấy link.",
               "Not a dead end. Hit the button, play the video in the built-in browser, and the app grabs the link itself."],
  rescueTitle3: ["File tải về không phát được", "The downloaded file won't play"],
  rescueBody3: ["Link vừa chọn chỉ là một khúc của video. Mở lại trang trong trình duyệt, để video phát vài giây rồi chọn dòng [MP4] — app sẽ tự ghép thêm [AUDIO] nếu có.",
                "That link was only one chunk of the video. Open the page in the browser again, let it play a few seconds, then pick the [MP4] row — the app merges [AUDIO] automatically when present."],
  msgFileGone: ["Không tìm thấy file nữa — có thể đã bị di chuyển hoặc xoá:\n{0}",
                "The file is no longer there — it may have been moved or deleted:\n{0}"],
  msgNoLink: ["Chưa bắt được link nào.\nHãy bấm ▶ play video trong trang rồi chờ vài giây.",
              "No link captured yet.\nHit ▶ play on the page and wait a few seconds."],
  capAdBlock: ["Chặn quảng cáo", "Block ads"],
  openVideo: ["▶  Mở video", "▶  Open video"],
  openFolder: ["Mở thư mục", "Open folder"],
  update: ["Cập nhật engine", "Update engine"],
  updateTip: ["Cập nhật yt-dlp lên bản mới nhất — bấm khi YouTube đột nhiên tải lỗi",
              "Update yt-dlp to the latest build — press this when YouTube suddenly breaks"],
  updating: ["Đang cập nhật yt-dlp lên bản mới nhất...", "Updating yt-dlp to the latest build..."],
  embedBusy: ["Link nhúng — đang mở player để lấy link video thật...",
              "Embed page — opening the player to get the real video link..."],
  embedFail: ["❌ Không lấy được link video thật từ trang nhúng.",
              "❌ Could not get the real video link from that embed page."],
  fetching: ["Đang lấy thông tin video...", "Fetching video info..."],

  // ---------- popup ----------
  popTitle: ["DCDownload", "DCDownload"],
  popEmpty: ["Chưa thấy video nào trên trang này.", "No video found on this page yet."],
  popDownload: ["⬇  Tải xuống", "⬇  Download"],
  popStreams: ["Video bắt được trên trang", "Videos caught on this page"],
  popOpenJobs: ["Hàng đợi & lịch sử", "Queue & history"],
  popLive: ["●  Ghi trực tiếp", "●  Record live"],
  popActive: ["Đang tải", "Downloading"],
  popUnsupportedPage: ["Trang này không bắt video được (trang nội bộ của trình duyệt).",
                       "Videos can't be caught on this page (a browser-internal page)."],
  popSettings: ["Cài đặt", "Settings"],
  popPlayHint: ["Bấm ▶ phát video trên trang, rồi chọn dòng ở danh sách bên dưới.",
                "Press ▶ to play the video on the page, then pick its row below."],
  noteFull: ["trọn bộ", "full"],
  popPairAudio: ["+ tiếng", "+ audio"],

  // ---------- trạng thái ứng dụng đồng hành ----------

  // ---------- lỗi ----------
  errDrm: ["Video này được bảo vệ bản quyền (DRM) — không tải được.",
           "This video is copy-protected (DRM) — it can't be downloaded."],
  errSession: ["Phiên đăng nhập đã hết hạn — mở lại trang, phát video rồi tải lại.",
               "The sign-in session expired — reopen the page, play the video and download again."],
  errDisk: ["Không ghi được vào thư mục lưu (hết chỗ hoặc không có quyền).",
            "Can't write to the save folder (disk full or no permission)."],
  errNoStream: ["Chưa bắt được video này — bấm ▶ phát nó trước.", "This video hasn't been caught yet — press ▶ to play it first."],
  errFellBack: ["Nguồn không có chất lượng này — đã lấy mức cao nhất sẵn có ({0}p).",
                "The source doesn't offer that quality — took the best available ({0}p)."],
  errPageOnly: ["Link YouTube này khoá theo phiên phát và không tìm ra mã video — mở thẳng trang video YouTube rồi tải.",
                "This YouTube link is locked to the playback session and no video ID was found — open the YouTube video page itself and download there."],
  errDash: ["Định dạng này chưa tải được trong trình duyệt (DASH trực tiếp / chỉ có WebM) — chọn luồng HLS / MP4 khác nếu có.",
            "This format can't be downloaded in the browser yet (live DASH / WebM only) — pick another HLS / MP4 stream if there is one."],
  errLinkUnsupported: ["Link này không phải link video (.mp4 / .m3u8 / .mpd / YouTube) — mở trang, bấm ▶ phát video rồi tải từ popup.",
                       "That isn't a video link (.mp4 / .m3u8 / .mpd / YouTube) — open the page, press ▶ to play the video, then download from the popup."],
  popNoYoutube: ["Không tải được (YouTube)", "Not downloadable (YouTube)"],
  errYtNeedsApp: ["YouTube chặn tải thẳng trong trình duyệt. Cài ứng dụng DCDownload (DCDownload-Setup.exe) để tải YouTube bằng yt-dlp — tiện ích tự dùng ứng dụng khi có.",
                  "YouTube blocks downloading directly in the browser. Install the DCDownload app (DCDownload-Setup.exe) to download YouTube with yt-dlp — the extension uses the app automatically when it's there."],
  errAgentStart: ["Không khởi động được ứng dụng DCDownload — mở ứng dụng một lần rồi thử lại.",
                  "Couldn't start the DCDownload app — open the app once and try again."],
  errIncompatible: ["Ứng dụng DCDownload và tiện ích lệch phiên bản — cập nhật ứng dụng.",
                    "The DCDownload app and the extension are different versions — update the app."],
  errEngineMissing: ["Ứng dụng DCDownload thiếu yt-dlp / ffmpeg — chạy lại bộ cài.",
                     "The DCDownload app is missing yt-dlp / ffmpeg — run the installer again."],
  stageProbing: ["Đang kiểm tra video...", "Checking the video..."],
  popNoDash: ["Chưa hỗ trợ định dạng này", "Format not supported"],
  popAdNote: ["quảng cáo?", "ad?"],
  getApp: ["Tải ứng dụng DCDownload", "Get the DCDownload app"],
  popYoutubeNeedsApp: ["YouTube cần ứng dụng DCDownload (miễn phí, cài một lần bằng một cú nháy đúp). Cài xong bấm Tải xuống lại.",
                       "YouTube needs the DCDownload app (free, one double-click to install). Press Download again once it's installed."],
  welAppTitle: ["Tải YouTube: cần ứng dụng DCDownload", "YouTube: needs the DCDownload app"],
  welApp: ["YouTube chặn tải ngay trong trình duyệt, nên tiện ích giao video YouTube cho ứng dụng DCDownload (dùng yt-dlp). Tải bộ cài, nháy đúp là xong — tiện ích tự nhận ra ứng dụng, không cần cài đặt gì thêm. Các trang khác không cần ứng dụng.",
           "YouTube blocks downloading inside the browser, so the extension hands YouTube videos to the DCDownload app (it uses yt-dlp). Download the installer and double-click it — the extension finds the app by itself, nothing else to set up. Other sites don't need the app."],
  popYoutubeReady: ["Video YouTube — bấm Tải xuống, không cần phát trước.",
                    "YouTube video — press Download, no need to play it first."],
  popQualityTip: ["Chất lượng áp dụng cho YouTube và luồng HLS / DASH có nhiều mức; file MP4 tải đúng bản đang phát.",
                  "Quality applies to YouTube and HLS / DASH streams with several levels; MP4 files are saved as played."],
  historyRedoHint: ["Đã mở lại trang — bấm ▶ phát video rồi tải từ popup hoặc nút Tải trên video.",
                    "Page reopened — press ▶ to play the video, then download from the popup or the Download button on the video."],
  errNotMedia: ["Link này không trả về file video (máy chủ gửi mã lỗi) — đã huỷ, không lưu file rác.",
                "That link didn't return a video file (the server sent an error) — cancelled, no junk file saved."],
  errGeneric: ["❌ Có lỗi: {0}", "❌ Error: {0}"],
  rescueExt: ["Mở trang video, bấm ▶ phát video rồi chọn dòng của nó trong danh sách — tiện ích sẽ tải được.",
              "Open the video page, press ▶ to play it and pick its row in the list — the extension can download that."],

  // ---------- trạng thái / giai đoạn tác vụ ----------
  stQueued: ["Đang chờ", "Queued"],
  stRunning: ["Đang tải", "Downloading"],
  stMerging: ["Đang ghép", "Merging"],
  stUpscaling: ["Đang nâng cấp AI", "AI upscaling"],
  stDone: ["Xong", "Done"],
  stFailed: ["Lỗi", "Failed"],
  stCancelled: ["Đã hủy", "Cancelled"],
  stInterrupted: ["Bị gián đoạn", "Interrupted"],
  stageSegments: ["Đang tải mảnh {0}/{1}", "Downloading segment {0}/{1}"],
  stageSaving: ["Đang lưu file...", "Saving the file..."],
  stageDownloading: ["Đang tải file...", "Downloading the file..."],
  stageRecording: ["Đang ghi trực tiếp", "Recording live"],
  stageBrowser: ["Tải trực tiếp bằng trình duyệt", "Direct download in the browser"],

  // ---------- trang tác vụ ----------
  jobsTitle: ["DCDownload — tác vụ", "DCDownload — jobs"],
  jobsQueue: ["Hàng đợi", "Queue"],
  jobsHistory: ["Lịch sử", "History"],
  jobsSearch: ["Tìm theo tên hoặc trang...", "Search by title or site..."],
  jobsEmpty: ["Không có tác vụ nào.", "No jobs."],
  historyEmpty: ["Lịch sử trống.", "History is empty."],
  historyClear: ["Xoá hết lịch sử", "Clear history"],
  historyRedo: ["Tải lại", "Download again"],
  historyRemove: ["Xoá", "Remove"],
  jobCancel: ["Hủy", "Cancel"],
  jobRetry: ["Thử lại", "Retry"],
  jobStop: ["Dừng ghi", "Stop recording"],
  jobLog: ["Xem log", "View log"],
  jobReveal: ["Mở thư mục", "Show in folder"],
  jobInterrupted: ["Tác vụ bị gián đoạn (trình duyệt hoặc ứng dụng đã đóng giữa chừng).",
                   "The job was interrupted (the browser or app closed midway)."],
  jobRecording: ["● Đang ghi trực tiếp — {0}", "● Recording live — {0}"],
  jobLeft: ["còn {0}", "{0} left"],
  logCopy: ["Copy", "Copy"],
  logSave: ["Lưu ra file...", "Save to file..."],
  logMore: ["Tải thêm", "Load more"],
  logClose: ["Đóng", "Close"],
  logEmpty: ["Chưa có gì trong nhật ký.", "Nothing in the log yet."],
  logCopied: ["Đã copy toàn bộ nhật ký.", "Copied the whole log."],

  // ---------- cài đặt ----------
  optTitle: ["DCDownload — cài đặt", "DCDownload — settings"],
  optFolder: ["Lưu vào", "Save to"],
  optQuality: ["Chất lượng mặc định", "Default quality"],
  optLanguage: ["Ngôn ngữ", "Language"],
  optOverlay: ["Hiện nút tải nổi trên video", "Show a download button over videos"],
  optAdFilter: ["Bỏ qua link quảng cáo", "Ignore ad links"],
  optNotify: ["Thông báo khi tải xong", "Notify when a download finishes"],
  optParallel: ["Số tác vụ chạy cùng lúc", "Downloads at the same time"],
  optSaved: ["Đã lưu.", "Saved."],

  // ---------- nút nổi ----------
  menuVideo: ["Tải video này bằng DCDownload", "Download this video with DCDownload"],
  menuLink: ["Tải link video này bằng DCDownload", "Download this video link with DCDownload"],
  menuPage: ["Tải video đang phát trên trang bằng DCDownload", "Download the video playing on this page with DCDownload"],
  ovlDownload: ["⬇ Tải video này", "⬇ Download this video"],
  ovlQueued: ["✓ Đã thêm vào hàng đợi", "✓ Added to the queue"],
  ovlPlayFirst: ["Bấm ▶ phát video này trước", "Press ▶ to play this video first"],

  // ---------- trang hướng dẫn ----------
  welTitle: ["DCDownload đã sẵn sàng", "DCDownload is ready"],
  welUse1: ["Mở trang có video, bấm ▶ phát video — biểu tượng DCDownload hiện số video bắt được.",
            "Open a page with a video and press ▶ to play it — the DCDownload icon shows how many videos it caught."],
  welUse2: ["Bấm biểu tượng DCDownload → chọn dòng video (dòng ▶ là video đang phát) → Tải xuống. Hoặc bấm nút Tải nổi trên video.",
            "Click the DCDownload icon → pick the video row (▶ marks the one playing) → Download. Or click the floating Download button on the video."],
  welUse3: ["File lưu vào thư mục Downloads\\DCDownload của trình duyệt; tiến trình xem ở trang Tác vụ.",
            "Files go to the browser's Downloads\\DCDownload folder; follow progress on the Jobs page."],
  welLimitsTitle: ["Tải được / không tải được", "What it can and can't download"],
  welLimits: ["✔ YouTube (cả Shorts, video nhúng, livestream), file MP4, luồng HLS (.m3u8) kể cả mã hoá AES-128, luồng DASH (.mpd), livestream HLS (ghi tới khi bấm Dừng ghi), video Facebook / Instagram tách hình – tiếng (tự ghép).\n✖ Video có DRM (Netflix, Disney+, phim YouTube mua / thuê...), DASH trực tiếp.",
              "✔ YouTube (including Shorts, embedded videos and livestreams), MP4 files, HLS streams (.m3u8) including AES-128 encrypted ones, DASH streams (.mpd), HLS livestreams (recorded until you press Stop), Facebook / Instagram videos with separate video and audio (merged for you).\n✖ DRM videos (Netflix, Disney+, bought / rented YouTube movies...), live DASH."],
  optSaveFolder: ["Thư mục Downloads\\DCDownload (thư mục tải về của trình duyệt)", "Downloads\\DCDownload (the browser's download folder)"],
  optSaveAs: ["Hỏi nơi lưu mỗi lần tải", "Ask where to save each download"],
  optQualityHint: ["Dùng cho YouTube và luồng HLS / DASH có nhiều chất lượng; file MP4 tải đúng bản đang phát.",
                   "Used for YouTube and HLS / DASH streams with several qualities; MP4 files are saved as played."],
  optAbout: ["Giới thiệu", "About"],
  optAboutText: ["Tiện ích tải video ngay trong trình duyệt, không cần cài ứng dụng nào.\nHLS được tải từng mảnh, giải mã và chuyển sang MP4 ngay trong trình duyệt; video cần nhiều RAM khi dựng file (khoảng bằng dung lượng video).",
                 "The extension downloads videos right in the browser — no app to install.\nHLS is fetched segment by segment, decrypted and converted to MP4 inside the browser; building the file needs about as much RAM as the video's size."],
  welLoaded: ["Tiện ích đã được nạp và chạy độc lập — không cần cài ứng dụng.", "The extension is loaded and works on its own — no app needed."],

  // ---------- thông báo ----------
  notifDone: ["Tải xong: {0}", "Downloaded: {0}"],
  notifFailed: ["Tải thất bại: {0}", "Download failed: {0}"],
  notifOpen: ["Mở video", "Open video"],
};

let current = "vi";

/** Ngôn ngữ đang dùng ("vi" | "en"). */
export const currentLanguage = () => current;

/** Đặt ngôn ngữ trong bộ nhớ (không ghi storage). */
export function setCurrent(lang) {
  current = lang === "en" ? "en" : "vi";
}

/** Dịch khoá, thay {0}, {1}... bằng tham số. Khoá không có thì trả chính khoá. */
export function t(key, ...args) {
  const v = S[key];
  let s = v ? v[current === "en" ? 1 : 0] : key;
  if (args.length) s = s.replace(/\{(\d+)\}/g, (m, i) => (args[i] !== undefined ? String(args[i]) : m));
  return s;
}

const hasChrome = () => typeof chrome !== "undefined" && chrome?.storage?.local;

/** Đọc settings.language từ chrome.storage.local và đặt làm ngôn ngữ hiện tại. */
export async function getLanguage() {
  if (!hasChrome()) return current;
  const { settings } = await chrome.storage.local.get("settings");
  setCurrent(settings?.language);
  return current;
}

/** Ghi settings.language (các trang đang mở tự vẽ lại qua onLanguageChanged). */
export async function setLanguage(lang) {
  setCurrent(lang);
  if (!hasChrome()) return;
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...(settings || {}), language: current } });
}

/** Gọi cb(lang) mỗi khi ngôn ngữ trong cài đặt đổi (từ bất kỳ trang nào). */
export function onLanguageChanged(cb) {
  if (!hasChrome()) return;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    const before = changes.settings.oldValue?.language;
    const after = changes.settings.newValue?.language;
    if (before === after) return;
    setCurrent(after);
    cb(current);
  });
}

/**
 * Điền chữ cho phần tử tĩnh: data-t="khoá" (textContent), data-t-title (tooltip),
 * data-t-placeholder (chữ gợi ý ô nhập).
 */
export function applyDataT(root = document) {
  for (const el of root.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of root.querySelectorAll("[data-t-title]")) el.title = t(el.dataset.tTitle);
  for (const el of root.querySelectorAll("[data-t-placeholder]")) el.placeholder = t(el.dataset.tPlaceholder);
  if (root === document) document.documentElement.lang = current;
}

/**
 * Chữ cho một mã lỗi (agent / tiện ích). Mã không có chữ riêng → "Có lỗi: <mã>".
 * @param {string} code
 */
export function errorText(code) {
  const key = ERROR_TEXT_KEY[code];
  if (!key || key === "failed") return t("errGeneric", code || "?");
  return t(key, "");
}
