// Tác vụ tải của tiện ích — chạy hoàn toàn trong trình duyệt, không cần ứng dụng DCDownload.
//
// Ba cách tải (meta.engine):
//  - "browser": luồng MP4 trọn file → chrome.downloads tải thẳng (direct-download.js);
//  - "engine":  HLS (.m3u8), DASH (.mpd), YouTube và hình + tiếng tách (Facebook / Instagram) → bộ máy
//               tải trong offscreen document (offscreen/engine.js) dựng file MP4 trong RAM, rồi
//               chrome.downloads lưu.
//  - "app":     YouTube → ứng dụng DCDownload (yt-dlp) qua native messaging (app-bridge.js); ứng dụng
//               lưu file vào thư mục tải của nó. Không có ứng dụng thì YouTube rơi về "engine".
// Bộ máy chạy tối đa settings.maxParallel tác vụ cùng lúc; tác vụ dư nằm "queued".
//
// Danh sách tác vụ nằm trong bộ nhớ + chrome.storage.session (RAM, mất khi tắt trình duyệt).
// Không đọc cookie: request tự mang cookie của trình duyệt. Referer chỉ ở storage.session (FR-035).

import { ErrorCode, isFinal } from "../shared/protocol.js";
import { t, setCurrent } from "../shared/loc.js";
import * as direct from "./direct-download.js";
import * as engine from "./engine-host.js";
import * as app from "./app-bridge.js";
import * as history from "./history.js";
import * as state from "./tab-state.js";
import { getSettings } from "./settings.js";
import { pairedAudio } from "./selection.js";
import { AUDIO, DASH, EMBED, HLS, MP4, isEmbedPage, isPageOnlyStream, kindFromUrl, safeFileName, cleanPageTitle } from "./sniffer.js";
import { youtubeVideoId } from "../shared/youtube.js";
import { resolve as resolveEmbed } from "./embed-resolver.js";
import { broadcastUi } from "./ui.js";

const STORE_KEY = "jobs";
const MAX_KEPT = 100;          // tác vụ đã xong giữ trong danh sách "Hàng đợi" tối đa bao nhiêu
const MAX_LOG = 500;
const PERSIST_MS = 500;

/**
 * jobId -> { snap: JobSnapshot, meta }
 * meta: { engine, tabId, pageUrl, incognito, quality, downloadId, referer, notified, recorded,
 *         spec: {kind, job}|null, started, blobUrl, logs: string[] }
 */
const jobs = new Map();
let ready = null;
let persistTimer = 0;

export class JobError extends Error {
  constructor(code, detail = "") { super(code); this.code = code; this.detail = detail; }
}

// ================= khởi động / lưu =================

/** Gọi một lần khi worker khởi động. Mọi hàm public chờ xong việc này. */
export function init() {
  if (ready) return ready;
  ready = (async () => {
    try {
      const { [STORE_KEY]: saved } = await chrome.storage.session.get(STORE_KEY);
      for (const j of saved || []) if (j?.snap?.jobId) jobs.set(j.snap.jobId, j);
    } catch (e) { console.warn("[jobs] restore", e); }

    direct.setUpdateSink((jobId, patch) => patch && applyPatch(jobId, patch));
    app.setUpdateSink(onAppUpdate);
    direct.setReleaseSink((jobId, blobUrl) => {
      engine.revoke(blobUrl);
      const j = jobs.get(jobId);
      if (j) j.meta.blobUrl = "";
      idleCheck();
    });

    // đang lưu file (chrome.downloads) khi worker bị tắt → theo dõi tiếp
    const saving = [...jobs.values()]
      .filter((j) => !isFinal(j.snap.state) && j.meta.downloadId != null)
      .map((j) => ({ jobId: j.snap.jobId, downloadId: j.meta.downloadId, blobUrl: j.meta.blobUrl, stage: j.meta.engine === "engine" ? "saving" : "stageBrowser" }));
    await direct.cleanupRules();
    if (saving.length) await direct.resume(saving);

    // tác vụ của bộ máy tải: offscreen còn chạy thì thôi, mất rồi (trình duyệt mở lại) → interrupted
    const alive = await engine.activeJobs();
    const keep = new Set(alive || []);
    for (const j of jobs.values()) {
      if (j.meta.engine !== "engine" || isFinal(j.snap.state) || !j.meta.started || j.meta.downloadId != null) continue;
      if (!keep.has(j.snap.jobId)) {
        j.snap = { ...j.snap, state: "interrupted", stage: "", finishedAt: Date.now() };
        finish(j);
      }
    }
    await engine.cleanup(keep);

    // tác vụ của ứng dụng: agent vẫn chạy khi worker / trình duyệt tắt → hỏi lại trạng thái
    const appJobs = [...jobs.values()].filter((j) => j.meta.engine === "app" && !isFinal(j.snap.state));
    if (appJobs.length) {
      try {
        const { jobs: snaps = [] } = await app.request("job.list");
        const byId = new Map(snaps.map((x) => [x.jobId, x]));
        for (const j of appJobs) {
          const snap = byId.get(j.snap.jobId);
          if (snap) onAppUpdate(snap);
          else applyPatch(j.snap.jobId, { state: "interrupted", stage: "", finishedAt: Date.now() });
        }
      } catch {
        for (const j of appJobs) applyPatch(j.snap.jobId, { state: "interrupted", stage: "", finishedAt: Date.now() });
      }
    }
    changed();
    pump();
  })();
  return ready;
}

function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = 0;
    trimFinished();
    chrome.storage.session.set({ [STORE_KEY]: [...jobs.values()] }).catch((e) => console.warn("[jobs] persist", e));
  }, PERSIST_MS);
}

function trimFinished() {
  const done = [...jobs.values()].filter((j) => isFinal(j.snap.state))
    .sort((a, b) => (b.snap.finishedAt || 0) - (a.snap.finishedAt || 0));
  for (const j of done.slice(MAX_KEPT)) jobs.delete(j.snap.jobId);
}

function changed() {
  persist();
  broadcastUi("jobs");
}

function logLine(entry, line) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  entry.meta.logs ||= [];
  entry.meta.logs.push(`${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}  ${line}`);
  if (entry.meta.logs.length > MAX_LOG) entry.meta.logs.splice(0, entry.meta.logs.length - MAX_LOG);
}

// ================= nhận cập nhật =================

/** Bản vá từ direct-download.js (chrome.downloads). */
function applyPatch(jobId, patch) {
  const cur = jobs.get(jobId);
  if (!cur) return;
  const { downloadId, errorDetail, ...rest } = patch;
  cur.snap = { ...cur.snap, ...rest };
  if (downloadId != null) cur.meta.downloadId = downloadId;
  if (isFinal(cur.snap.state)) {
    if (cur.snap.state === "done") logLine(cur, "đã lưu: " + (cur.snap.outputPath || "?"));
    else logLine(cur, "kết thúc: " + cur.snap.state + (cur.snap.errorCode ? " " + cur.snap.errorCode : "") + (errorDetail ? " (" + errorDetail + ")" : ""));
    finish(cur);
  }
  changed();
}

/** JobSnapshot từ ứng dụng (job.update / job.list). */
function onAppUpdate(snap) {
  const j = jobs.get(snap.jobId);
  if (!j || j.meta.engine !== "app" || isFinal(j.snap.state)) return;
  const patch = {};
  for (const k of ["state", "stage", "stageArgs", "progress", "speedBps", "etaSec", "liveElapsedSec",
    "outputPath", "requestedHeight", "actualHeight", "errorCode", "finishedAt", "live"]) {
    if (snap[k] !== undefined) patch[k] = snap[k];
  }
  if (snap.title) patch.title = snap.title;
  if (patch.stage && patch.stage !== j.snap.stage) logLine(j, "ứng dụng: " + patch.stage);
  applyPatch(snap.jobId, patch);
  if (isFinal(patch.state)) {
    app.request("job.ack", { jobIds: [snap.jobId] }).catch(() => {});
    appIdleCheck();
  }
}

function appIdleCheck() {
  const busy = () => [...jobs.values()].some((j) => j.meta.engine === "app" && !isFinal(j.snap.state));
  if (!busy()) app.closeWhenIdle(busy);
}

/**
 * Sự kiện từ offscreen (engine.event): progress / log / done / failed.
 * Gọi từ service-worker.js.
 */
export async function onEngineEvent(msg) {
  await init();
  const j = jobs.get(msg.jobId);
  if (!j) {
    // tác vụ đã bị xoá khỏi danh sách: trả Blob lại cho offscreen
    if (msg.ev === "done") engine.revoke(msg.blobUrl);
    return;
  }
  switch (msg.ev) {
    case "progress": {
      if (isFinal(j.snap.state)) return;
      const { title, ...p } = msg.patch || {};
      // YouTube: bộ máy báo tiêu đề thật của video (đẹp hơn tiêu đề tab)
      const better = title ? safeFileName(String(title)) : "";
      j.snap = { ...j.snap, ...p, ...(better ? { title: better } : {}), state: p.stage === "mergeAv" ? "merging" : (p.stage ? "running" : j.snap.state) };
      changed();
      return;
    }
    case "log":
      logLine(j, String(msg.line || ""));
      changed();
      return;
    case "done": {
      logLine(j, `dựng xong ${(msg.size / 1048576).toFixed(1)} MB — đang lưu`);
      j.meta.blobUrl = msg.blobUrl;
      j.snap = { ...j.snap, state: "running", stage: "saving", progress: null, speedBps: null, etaSec: null };
      changed();
      await engine.release(j.snap.jobId);
      if (j.meta.cancelRequested) {
        engine.revoke(msg.blobUrl);
        applyPatch(j.snap.jobId, { state: "cancelled", errorCode: ErrorCode.CANCELLED, finishedAt: Date.now() });
        pump();
        return;
      }
      const settings = await getSettings();
      try {
        const downloadId = await direct.saveBlob({ jobId: j.snap.jobId, blobUrl: msg.blobUrl, title: j.snap.title, saveAs: settings.saveAs });
        j.meta.downloadId = downloadId;
        changed();
      } catch (e) {
        const code = e?.code || ErrorCode.DISK;
        applyPatch(j.snap.jobId, { state: code === ErrorCode.CANCELLED ? "cancelled" : "failed", errorCode: code, finishedAt: Date.now() });
      }
      pump();
      return;
    }
    case "failed": {
      let code = msg.errorCode || ErrorCode.DOWNLOAD_FAILED;
      // YouTube trong trình duyệt bị chặn và máy không có ứng dụng → hướng dẫn cài ứng dụng
      if (j.meta.spec?.kind === "youtube" && j.meta.appMissing && code !== ErrorCode.CANCELLED && code !== ErrorCode.DRM) {
        code = ErrorCode.YT_NEEDS_APP;
      }
      if (msg.detail && code !== ErrorCode.CANCELLED) logLine(j, "lỗi: " + msg.detail);
      await engine.release(j.snap.jobId);
      applyPatch(j.snap.jobId, {
        state: code === ErrorCode.CANCELLED ? "cancelled" : "failed",
        errorCode: code, stage: "", speedBps: null, etaSec: null, finishedAt: Date.now(),
      });
      pump();
      return;
    }
  }
}

/** Tác vụ vừa kết thúc: thông báo, ghi lịch sử. */
async function finish(entry) {
  const { snap, meta } = entry;
  if (meta.recorded) return;
  meta.recorded = true;
  idleCheck();
  await notify(entry);
  if (!meta.incognito) {
    await history.add({
      jobId: snap.jobId,
      title: snap.title || "",
      pageUrl: meta.pageUrl || snap.url || "",
      quality: meta.quality,
      engine: meta.engine,
      outputPath: snap.outputPath || "",
      upscaledPath: "",
      downloadId: meta.downloadId,
      result: snap.state,
      errorCode: snap.errorCode ?? null,
      finishedAt: snap.finishedAt || Date.now(),
    }).catch((e) => console.warn("[jobs] history", e));
    broadcastUi("history");
  }
}

// ================= hàng đợi của bộ máy tải =================

const engineBusy = (j) => j.meta.engine === "engine" && j.meta.started && !isFinal(j.snap.state) && j.meta.downloadId == null;

/** Khởi động tác vụ đang chờ nếu còn chỗ (settings.maxParallel). */
async function pump() {
  const settings = await getSettings();
  let running = [...jobs.values()].filter(engineBusy).length;
  const waiting = [...jobs.values()]
    .filter((j) => j.meta.engine === "engine" && !j.meta.started && j.snap.state === "queued")
    .sort((a, b) => (a.snap.createdAt || 0) - (b.snap.createdAt || 0));
  for (const j of waiting) {
    if (running >= settings.maxParallel) break;
    running++;
    j.meta.started = true;
    j.snap = { ...j.snap, state: "running", stage: "fetching", progress: null };
    logLine(j, {
      pair: "bắt đầu: tải hình + tiếng rồi ghép",
      file: "bắt đầu: tải file qua bộ máy tải (máy chủ đòi Referer)",
      dash: "bắt đầu: tải manifest DASH",
      youtube: "bắt đầu: hỏi YouTube link video",
    }[j.meta.spec.kind] || "bắt đầu: tải playlist HLS");
    changed();
    engine.start(j.snap.jobId, j.meta.spec.kind, j.meta.spec.job, j.meta.referer).catch((e) => {
      console.warn("[jobs] engine.start", e);
      onEngineEvent({ jobId: j.snap.jobId, ev: "failed", errorCode: ErrorCode.DOWNLOAD_FAILED, detail: String(e?.message || e) });
    });
  }
}

/** Không còn gì chạy trong offscreen (kể cả Blob đang lưu) → đóng nó sau một lúc. */
function idleCheck() {
  const busy = () => [...jobs.values()].some((j) => j.meta.engine === "engine" && !isFinal(j.snap.state)) || direct.savingBlobs();
  if (!busy()) engine.closeWhenIdle(busy);
}

// ================= thông báo =================

async function notify(entry) {
  const { snap, meta } = entry;
  if (meta.notified) return;
  meta.notified = true;
  if (snap.state !== "done" && snap.state !== "failed") return;
  const settings = await getSettings();
  if (!settings.notifications) return;
  setCurrent(settings.language);
  const title = snap.title || snap.url || "";
  const done = snap.state === "done";
  const opts = {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title: "DCDownload",
    message: done ? t("notifDone", title) : t("notifFailed", title),
    priority: 0,
  };
  if (done) opts.buttons = [{ title: t("notifOpen") }];
  try { await chrome.notifications.create("job:" + snap.jobId, opts); } catch (e) { console.warn("[jobs] notify", e); }
}

/** Bấm vào thông báo (hoặc nút "Mở") → mở file; lỗi thì mở trang tác vụ. */
export function onNotificationClicked(notificationId) {
  if (!notificationId.startsWith("job:")) return;
  const jobId = notificationId.slice(4);
  chrome.notifications.clear(notificationId).catch(() => {});
  const entry = jobs.get(jobId);
  if (entry?.snap.state === "done") {
    open(jobId).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL("jobs/jobs.html") }));
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL("jobs/jobs.html") });
  }
}

// ================= tên file =================

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Tên file từ tiêu đề trang. Tiêu đề quá ngắn / chung chung (vd "Facebook") thì thêm mã video
 * cho khỏi trùng tên; rỗng thì video_yyyyMMdd_HHmmss.
 */
function titleFor(pageTitle, vid) {
  let title = safeFileName(cleanPageTitle(pageTitle));
  if (title && title.length < 16 && vid) title += " " + vid;
  return title || "video_" + stamp();
}

/** Chất lượng 0..4 → chiều cao tối đa khi chọn bản trong playlist HLS (0 = cao nhất có). */
export function maxHeightFor(q) {
  return [0, 1440, 1080, 720, 480][q] ?? 0;
}

const hostOnly = (url) => { try { return new URL(url).hostname; } catch { return "?"; } };

// ================= tạo tác vụ =================

function addLocal(jobId, snap, meta) {
  const entry = {
    snap: {
      jobId, state: "queued", stage: "", progress: null, speedBps: null, etaSec: null,
      title: "", url: "", outputPath: "", upscaledPath: "", errorCode: null,
      requestedHeight: 0, actualHeight: 0, createdAt: Date.now(), finishedAt: null, live: false,
      ...snap,
    },
    meta: {
      engine: "browser", tabId: null, pageUrl: "", incognito: false, quality: 0, downloadId: null,
      referer: "", notified: false, recorded: false, spec: null, started: false, blobUrl: "", logs: [],
      ...meta,
    },
  };
  jobs.set(jobId, entry);
  changed();
  return entry;
}

/**
 * Tạo tác vụ từ một luồng đã bắt được (đã giải xong nếu là EMBED).
 * @param {{stream: Object, audio: Object|null, session: Object, pageUrl: string, pageTitle: string,
 *          tabId: number|null, incognito: boolean, live: boolean, inline?: {text: string, base: string}|null}} src
 * @param {{quality?: number}} overrides
 */
async function createStreamJob(src, overrides = {}) {
  const settings = await getSettings();
  const quality = overrides.quality ?? settings.quality;
  const { stream, audio, session } = src;
  if (isPageOnlyStream(stream.url)) {
    // link googlevideo khoá theo phiên → tải theo mã video của trang (trang YouTube, hoặc iframe
    // youtube.com/embed/… nhúng trong trang khác)
    const videoId = youtubeVideoId(src.pageUrl) || youtubeVideoId(session.referer);
    if (!videoId) throw new JobError(ErrorCode.PAGE_ONLY);
    return createYoutubeJob(videoId, src, overrides);
  }

  const title = titleFor(src.pageTitle, stream.videoId);
  const referer = session.referer || src.pageUrl || "";
  const jobId = crypto.randomUUID();
  const base = { tabId: src.tabId, pageUrl: src.pageUrl, incognito: !!src.incognito, quality, referer };

  // DASH (.mpd) → bộ máy tải đọc manifest
  if (stream.kind === DASH) {
    const entry = addLocal(jobId,
      { title, url: stream.url, requestedHeight: maxHeightFor(quality), engine: "engine" },
      { ...base, engine: "engine", spec: { kind: "dash", job: { url: stream.url, maxHeight: maxHeightFor(quality) } } });
    logLine(entry, `DASH · ${hostOnly(stream.url)} · trang ${hostOnly(src.pageUrl)}`);
    pump();
    return { jobId, engine: "engine" };
  }

  // HLS hoặc hình + tiếng tách → bộ máy tải
  if (stream.kind === HLS || (stream.kind === MP4 && audio)) {
    const spec = stream.kind === HLS
      ? { kind: "hls", job: { url: stream.url, maxHeight: maxHeightFor(quality), live: !!src.live, ...(src.inline || {}) } }
      : { kind: "pair", job: { videoUrl: stream.url, audioUrl: audio.url } };
    const entry = addLocal(jobId,
      { title, url: stream.url, live: stream.kind === HLS && !!src.live, requestedHeight: maxHeightFor(quality), engine: "engine" },
      { ...base, engine: "engine", spec });
    logLine(entry, `${spec.kind === "hls" ? "HLS" : "MP4 + tiếng"} · ${hostOnly(stream.url)} · trang ${hostOnly(src.pageUrl)}`);
    pump();
    return { jobId, engine: "engine" };
  }

  // MP4 (hoặc file tiếng) trọn vẹn → trình duyệt tải thẳng
  if (stream.kind === MP4 || stream.kind === AUDIO) {
    const ext = stream.kind === AUDIO ? "m4a" : "mp4";
    const entry = addLocal(jobId, { title, url: stream.url, stage: "stageBrowser", engine: "browser" },
      { ...base, engine: "browser", ext });
    logLine(entry, `tải thẳng · ${hostOnly(stream.url)}`);
    try {
      const downloadId = await direct.start({ jobId, url: stream.url, title, referer, saveAs: settings.saveAs, ext });
      applyPatch(jobId, { state: "running", downloadId });
    } catch (e) {
      if (e?.code === "NEEDS_REFERER") {
        // máy chủ chống hotlink: chrome.downloads không gắn được Referer → bộ máy tải làm
        logLine(entry, "máy chủ đòi Referer — chuyển sang bộ máy tải");
        entry.meta.engine = "engine";
        entry.meta.spec = { kind: "file", job: { url: stream.url } };
        entry.snap = { ...entry.snap, engine: "engine", stage: "" };
        changed();
        pump();
        return { jobId, engine: "engine" };
      }
      jobs.delete(jobId);
      changed();
      throw new JobError(e?.code || ErrorCode.DOWNLOAD_FAILED);
    }
    return { jobId, engine: "browser" };
  }
  throw new JobError(ErrorCode.UNSUPPORTED_FORMAT);
}

/**
 * Video YouTube theo mã: bộ máy tải hỏi InnerTube API lấy link thật (offscreen/engine.js runYoutube).
 * @param {string} videoId
 * @param {{pageTitle?: string, tabId?: number|null, incognito?: boolean, live?: boolean}} src
 */
async function createYoutubeJob(videoId, src, overrides = {}) {
  const settings = await getSettings();
  const quality = overrides.quality ?? settings.quality;
  const jobId = crypto.randomUUID();
  const watchUrl = "https://www.youtube.com/watch?v=" + videoId;
  const live = !!src.live;
  const title = titleFor(src.pageTitle, videoId);
  const base = { tabId: src.tabId ?? null, pageUrl: watchUrl, incognito: !!src.incognito, quality, referer: "" };

  // 1) ứng dụng DCDownload (yt-dlp) — cách tải YouTube chắc chắn nhất
  let appError = null;
  try {
    const hello = await app.connect();
    const entry = addLocal(jobId,
      { title, url: watchUrl, live, requestedHeight: maxHeightFor(quality), engine: "app", state: "queued", stage: "fetching" },
      { ...base, engine: "app" });
    logLine(entry, `YouTube · ${videoId} → ứng dụng DCDownload ${hello.appVersion || ""} (yt-dlp)`);
    try {
      await app.request("job.create", {
        jobId,
        source: { type: "page", url: watchUrl },
        pageUrl: watchUrl,
        title,
        quality,              // 0..4 trùng nghĩa với ô chất lượng của ứng dụng
        playlist: false,
        upscaleTarget: 0,
        folder: "",           // thư mục tải mặc định của ứng dụng
        live,
        incognito: !!src.incognito,
      });
    } catch (e) {
      logLine(entry, "ứng dụng từ chối: " + (e.code || "") + (e.detail ? " (" + e.detail + ")" : ""));
      applyPatch(jobId, { state: "failed", errorCode: e.code || ErrorCode.DOWNLOAD_FAILED, stage: "", finishedAt: Date.now() });
    }
    return { jobId, engine: "app" };
  } catch (e) {
    appError = e;
  }

  // 2) không có ứng dụng → thử trong trình duyệt (YouTube hay chặn cách này)
  const entry = addLocal(jobId,
    { title, url: watchUrl, live, requestedHeight: maxHeightFor(quality), engine: "engine" },
    { ...base, engine: "engine", appMissing: true, spec: { kind: "youtube", job: { videoId, maxHeight: maxHeightFor(quality), live } } });
  logLine(entry, `YouTube · ${videoId}${live ? " · trực tiếp" : ""} — không nối được ứng dụng DCDownload (${appError?.code || "?"}), thử tải trong trình duyệt`);
  pump();
  return { jobId, engine: "engine" };
}

/**
 * download.stream: tải luồng streamId của tab.
 * @returns {Promise<{jobId: string}>}
 */
export async function createFromStream(tabId, streamId, overrides = {}) {
  await init();
  const st = state.getTab(tabId);
  if (st?.drm) throw new JobError(ErrorCode.DRM);
  const stream = streamId ? state.findById(tabId, streamId) : null;
  if (!st || !stream || (stream.kind === AUDIO && !overrides.allowAudio)) throw new JobError(ErrorCode.NO_STREAM);

  if (stream.kind === EMBED) {
    return createFromEmbed(stream.url, { ...overrides, tabId, pageTitle: st.pageTitle });
  }
  // tiêu đề / địa chỉ trang chưa kịp ghi (worker vừa thức dậy) → hỏi thẳng tab
  let pageTitle = st.pageTitle;
  let pageUrl = st.pageUrl;
  if (!pageTitle || !pageUrl) {
    try {
      const tab = await chrome.tabs.get(tabId);
      pageTitle ||= tab.title || "";
      pageUrl ||= tab.url || "";
    } catch { }
  }
  let inline = null;
  if (stream.inline) {
    // playlist dựng trong trang (blob: / data:): bộ máy tải dùng nội dung đã bắt
    inline = await state.inlineOf(tabId, stream.id);
    if (!inline?.text) throw new JobError(ErrorCode.NO_STREAM);
  }
  return createStreamJob({
    stream,
    inline,
    audio: stream.kind === MP4 ? pairedAudio(st.streams, stream) : null,
    session: state.sessionOf(tabId, stream),
    pageUrl,
    pageTitle,
    tabId,
    incognito: !!st.incognito,
    live: !!st.live,
  }, overrides);
}

/** Tải một URL bắt từ thẻ <video> (currentSrc) chưa có trong danh sách luồng. */
export async function createFromSrc(tabId, url, overrides = {}) {
  await init();
  const st = state.getTab(tabId);
  if (st?.drm) throw new JobError(ErrorCode.DRM);
  const stream = state.addOrTouch(tabId, { url, kind: kindFromUrl(url) === HLS ? HLS : MP4, frameId: 0, countActivity: false, referer: st?.pageUrl || "" });
  return createFromStream(tabId, stream.id, overrides);
}

/**
 * Menu chuột phải trên một link: link video (.mp4 / .m3u8 / .mpd) thì tải luôn, link YouTube tải
 * theo mã video, link trang player trung gian thì giải trước. Link trang thường khác không tải được
 * trong trình duyệt.
 */
export async function createFromLink(tabId, url, overrides = {}) {
  await init();
  if (!/^https?:/i.test(url || "")) throw new JobError(ErrorCode.UNSUPPORTED_URL);
  const ytId = youtubeVideoId(url);
  if (ytId) {
    let incognito = false;
    try { incognito = (await chrome.tabs.get(tabId)).incognito; } catch { }
    return createYoutubeJob(ytId, { tabId, incognito, pageTitle: "" }, overrides);
  }
  if (isEmbedPage(url)) return createFromEmbed(url, { ...overrides, tabId });
  const kind = kindFromUrl(url);
  if (kind !== HLS && kind !== MP4 && kind !== DASH) throw new JobError(ErrorCode.UNSUPPORTED_URL);
  let pageUrl = "";
  try { pageUrl = (await chrome.tabs.get(tabId)).url || ""; } catch { }
  state.ensureTab(tabId, pageUrl);
  const stream = state.addOrTouch(tabId, { url, kind, frameId: 0, countActivity: false, referer: pageUrl });
  return createFromStream(tabId, stream.id, overrides);
}

/**
 * Trang player trung gian (vd blogger.com/video.g): mở ẩn, chờ luồng thật rồi tải luồng đó.
 * @param {string} url
 * @param {{quality?: number, tabId?: number, pageTitle?: string}} opts
 */
export async function createFromEmbed(url, opts = {}) {
  await init();
  if (!/^https?:/i.test(url || "")) throw new JobError(ErrorCode.UNSUPPORTED_URL);
  let incognito = false;
  let windowId;
  if (opts.tabId != null) {
    try { const tab = await chrome.tabs.get(opts.tabId); incognito = tab.incognito; windowId = tab.windowId; } catch { }
  }
  const got = await resolveEmbed(url, { openerTabId: opts.tabId, windowId });
  if (!got) throw new JobError(ErrorCode.EMBED_FAILED);
  return createStreamJob({
    stream: got.stream, audio: null, session: got.session, pageUrl: got.pageUrl,
    pageTitle: opts.pageTitle || got.title, tabId: opts.tabId ?? null, incognito, live: false,
  }, opts);
}

// ================= điều khiển =================

function need(jobId) {
  const j = jobs.get(jobId);
  if (!j) throw new JobError(ErrorCode.FILE_GONE);
  return j;
}

export async function cancel(jobId) {
  await init();
  const j = need(jobId);
  if (isFinal(j.snap.state)) return {};
  if (j.meta.engine === "app") {
    await app.request("job.cancel", { jobId }).catch(() => {
      applyPatch(jobId, { state: "cancelled", errorCode: ErrorCode.CANCELLED, finishedAt: Date.now() });
    });
    return {};
  }
  if (j.meta.downloadId != null) {
    await direct.cancel(j.meta.downloadId);
  } else if (j.meta.engine === "engine" && j.meta.started) {
    j.meta.cancelRequested = true;
    await engine.cancel(jobId);
  } else {
    applyPatch(jobId, { state: "cancelled", errorCode: ErrorCode.CANCELLED, finishedAt: Date.now() });
  }
  return {};
}

/** Livestream: dừng ghi, lưu phần đã ghi. */
export async function stop(jobId) {
  await init();
  const j = need(jobId);
  if (j.meta.engine === "engine") {
    logLine(j, "dừng ghi theo yêu cầu");
    await engine.stop(jobId);
  } else if (j.meta.engine === "app") {
    logLine(j, "dừng ghi theo yêu cầu");
    await app.request("job.stop", { jobId });
  }
  return {};
}

export async function retry(jobId) {
  await init();
  const j = need(jobId);
  j.meta.recorded = false;
  j.meta.notified = false;
  j.meta.cancelRequested = false;
  logLine(j, "tải lại");
  if (j.meta.engine === "app") {
    j.snap = { ...j.snap, state: "queued", stage: "fetching", errorCode: null, finishedAt: null, progress: null, outputPath: "" };
    changed();
    try {
      await app.request("job.retry", { jobId });
    } catch (e) {
      if (e.code !== ErrorCode.SESSION_EXPIRED) throw new JobError(e.code || ErrorCode.DOWNLOAD_FAILED);
      // ứng dụng đã quên tác vụ (khởi động lại) → tạo lại với cùng mã
      await app.request("job.create", {
        jobId, source: { type: "page", url: j.snap.url }, pageUrl: j.snap.url, title: j.snap.title,
        quality: j.meta.quality, playlist: false, upscaleTarget: 0, folder: "", live: !!j.snap.live, incognito: !!j.meta.incognito,
      }).catch((e2) => { throw new JobError(e2.code || ErrorCode.DOWNLOAD_FAILED); });
    }
    return {};
  }
  if (j.meta.engine === "engine") {
    j.meta.started = false;
    j.meta.downloadId = null;
    j.meta.blobUrl = "";
    j.snap = { ...j.snap, state: "queued", stage: "", errorCode: null, finishedAt: null, progress: null, outputPath: "" };
    changed();
    pump();
    return {};
  }
  const settings = await getSettings();
  let id = j.meta.downloadId != null ? await direct.retry(j.meta.downloadId, jobId) : null;
  if (id == null) {
    id = await direct.start({ jobId, url: j.snap.url, title: j.snap.title, referer: j.meta.referer, saveAs: settings.saveAs, ext: j.meta.ext || "mp4" });
  }
  applyPatch(jobId, { state: "running", errorCode: null, finishedAt: null, progress: null, downloadId: id });
  return {};
}

export async function log(jobId, fromLine = 0) {
  await init();
  const j = jobs.get(jobId);
  if (j?.meta.engine === "app") {
    // log của tiện ích + log yt-dlp của ứng dụng
    let appLines = [];
    try { appLines = (await app.request("job.log", { jobId, fromLine: 0, maxLines: 2000 })).lines || []; } catch { }
    const all = [...(j.meta.logs || []), ...(appLines.length ? ["— log của ứng dụng (yt-dlp) —", ...appLines] : [])];
    const from = Math.max(0, fromLine);
    return { lines: all.slice(from, from + 500), nextLine: Math.min(all.length, from + 500), total: all.length };
  }
  const lines = j?.meta.logs || [];
  const from = Math.max(0, fromLine);
  return { lines: lines.slice(from, from + 500), nextLine: Math.min(lines.length, from + 500), total: lines.length };
}

export async function list() {
  await init();
  return [...jobs.values()]
    .map(({ snap, meta }) => ({ ...snap, engine: meta.engine, tabId: meta.tabId, pageUrl: meta.pageUrl, quality: meta.quality }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Mở file / thư mục của tác vụ (trong hàng đợi hoặc trong lịch sử) — qua chrome.downloads.
 * @param {string} jobId
 * @param {{reveal?: boolean}} [opts]
 */
export async function open(jobId, opts = {}) {
  await init();
  const live = jobs.get(jobId);
  const h = live ? null : await history.get(jobId);
  if ((live?.meta.engine ?? h?.engine) === "app") {
    const path = live?.snap.outputPath || h?.outputPath || "";
    if (!path) throw new JobError(ErrorCode.FILE_GONE);
    await app.request(opts.reveal ? "file.reveal" : "file.open", { path })
      .catch((e) => { throw new JobError(e.code || ErrorCode.FILE_GONE); });
    return {};
  }
  const downloadId = live?.meta.downloadId ?? h?.downloadId;
  if (downloadId == null) throw new JobError(ErrorCode.FILE_GONE);
  if (opts.reveal) await direct.show(downloadId); else await direct.open(downloadId);
  return {};
}
