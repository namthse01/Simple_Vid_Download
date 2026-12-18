// Lưu file qua chrome.downloads — hai việc:
//  - start: tải thẳng một luồng MP4 trọn file (không cần ghép tiếng). Cookie trình duyệt tự gửi.
//    Request của chrome.downloads KHÔNG đi qua declarativeNetRequest (đã thử: không gắn được
//    Referer) và API cũng không cho đặt Referer — nên dò trước không kèm Referer; máy chủ từ chối
//    (401/403) thì báo NEEDS_REFERER để jobs.js chuyển sang bộ máy tải (offscreen, có Referer);
//  - saveBlob: lưu file mà bộ máy tải (offscreen) đã dựng xong trong RAM (blob: URL).
// File luôn lưu đuôi .mp4 (FR-015) vào Downloads\DCDownload\ — hoặc hỏi nơi lưu nếu bật saveAs
// (API không cho chọn sẵn thư mục ngoài Downloads).

import { safeFileName, mediaSignature } from "./sniffer.js";

/** downloadId -> {jobId, ruleId, blobUrl, stage} */
const active = new Map();
const RULE_MIN = 1000, RULE_MAX = 1999;   // 2000+ là của engine-host.js
let nextRuleId = RULE_MIN;
let pollTimer = 0;
let onUpdate = () => {};
let onRelease = () => {};

/** jobs.js đăng ký nơi nhận JobSnapshot cập nhật. */
export function setUpdateSink(fn) { onUpdate = fn; }

/** Gọi khi một lần lưu blob kết thúc (xong / lỗi / huỷ) để offscreen giải phóng Blob. */
export function setReleaseSink(fn) { onRelease = fn; }

export class DirectError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/** Tên file an toàn cho chrome.downloads (không chấm đầu/cuối, không rỗng). */
export function fileNameFor(title, ext = "mp4") {
  let name = safeFileName(title).replace(/^[.\s]+|[.\s]+$/g, "");
  if (!name) name = "video_" + new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  return "DCDownload/" + name + "." + ext;
}

/** File nhỏ hơn mức này sau khi tải xong thì chắc chắn không phải video (vd mã lỗi 96 byte của YouTube). */
const MIN_MEDIA_BYTES = 4096;

/**
 * Dò 16 byte đầu trước khi tải (từ service worker: có cookie, không Referer — như chrome.downloads):
 *  - máy chủ từ chối (401/403) → NEEDS_REFERER (có Referer để thử) hoặc SESSION_EXPIRED;
 *  - mảnh DASH rời (moof/styp/sidx) → FRAGMENT_ONLY (cùng quy tắc MediaFile.IsBareFragment);
 *  - không phải file media (trang lỗi, mã...) → NOT_MEDIA.
 * Lỗi mạng / máy chủ không trả lời Range thì cứ cho tải (kiểm lại kích thước khi xong).
 * anonymous: không gửi cookie — dò link như điện thoại sẽ mở bằng mã QR (route phone.link, spec 002).
 * @returns {Promise<string|null>} mã lỗi, hoặc null nếu cho tải
 */
export async function probe(url, hasReferer, { anonymous = false } = {}) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(url, { headers: { Range: "bytes=0-15" }, credentials: anonymous ? "omit" : "include", signal: ctl.signal, referrerPolicy: "no-referrer" });
    clearTimeout(timer);
    if (res.status === 401 || res.status === 403) return hasReferer ? "NEEDS_REFERER" : "SESSION_EXPIRED";
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer()).slice(0, 16);
    if (buf.length < 8) return "NOT_MEDIA";
    const sig = mediaSignature(buf);
    if (sig === "fragment") return "FRAGMENT_ONLY";
    if (sig === "other") return "NOT_MEDIA";
    return null;
  } catch {
    return null;
  }
}

async function removeRule(id) {
  if (!id) return;
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }); } catch { }
}

/**
 * Bắt đầu tải trực tiếp. Trả downloadId.
 * @param {{jobId: string, url: string, title: string, referer: string, saveAs?: boolean, ext?: string}} p
 */
export async function start({ jobId, url, title, referer, saveAs = false, ext = "mp4" }) {
  const ruleId = 0;
  const bad = await probe(url, !!referer);
  if (bad) throw new DirectError(bad);
  let downloadId;
  try {
    downloadId = await chrome.downloads.download({
      url, filename: fileNameFor(title, ext), conflictAction: "uniquify", saveAs: !!saveAs,
    });
  } catch (e) {
    await removeRule(ruleId);
    throw new DirectError("DOWNLOAD_FAILED");
  }
  active.set(downloadId, { jobId, ruleId, blobUrl: "", stage: "stageBrowser" });
  ensurePolling();
  return downloadId;
}

/**
 * Lưu file bộ máy tải đã dựng xong (blob: URL của offscreen document).
 * @param {{jobId: string, blobUrl: string, title: string, saveAs?: boolean}} p
 * @returns {Promise<number>} downloadId
 */
export async function saveBlob({ jobId, blobUrl, title, saveAs = false }) {
  let downloadId;
  try {
    downloadId = await chrome.downloads.download({
      url: blobUrl, filename: fileNameFor(title), conflictAction: "uniquify", saveAs: !!saveAs,
    });
  } catch (e) {
    // người dùng đóng hộp "Lưu thành" cũng rơi vào đây
    onRelease(jobId, blobUrl);
    throw new DirectError(/cancel/i.test(String(e?.message)) ? "CANCELLED" : "DISK");
  }
  active.set(downloadId, { jobId, ruleId: 0, blobUrl, stage: "saving" });
  ensurePolling();
  return downloadId;
}

/** Ánh xạ DownloadItem → phần cập nhật của JobSnapshot. */
function toPatch(item, stage = "stageBrowser") {
  const total = item.totalBytes > 0 ? item.totalBytes : item.fileSize;
  const progress = total > 0 ? Math.min(100, (item.bytesReceived / total) * 100) : null;
  let eta = null;
  if (item.estimatedEndTime) eta = Math.max(0, Math.round((Date.parse(item.estimatedEndTime) - Date.now()) / 1000));
  const base = { outputPath: item.filename || "", downloadId: item.id };
  if (item.state === "complete" && (item.fileSize || item.bytesReceived) < MIN_MEDIA_BYTES) {
    // tải xong mà chỉ được vài byte: máy chủ trả mã lỗi chứ không phải video → xoá file rác
    chrome.downloads.removeFile(item.id).catch(() => {});
    return { ...base, state: "failed", errorCode: "NOT_MEDIA", speedBps: null, etaSec: null, finishedAt: Date.now() };
  }
  if (item.state === "complete") {
    return { ...base, state: "done", stage: "", progress: 100, speedBps: null, etaSec: null, finishedAt: Date.now() };
  }
  if (item.state === "interrupted") {
    const cancelled = item.error === "USER_CANCELED";
    const disk = /^FILE_(NO_SPACE|ACCESS_DENIED|TOO_LARGE|FAILED)/.test(item.error || "");
    const auth = /^SERVER_(UNAUTHORIZED|FORBIDDEN)/.test(item.error || "");
    return {
      ...base,
      errorDetail: item.error || "",
      state: cancelled ? "cancelled" : "failed",
      errorCode: cancelled ? "CANCELLED" : disk ? "DISK" : auth ? "SESSION_EXPIRED" : "DOWNLOAD_FAILED",
      speedBps: null, etaSec: null, finishedAt: Date.now(),
    };
  }
  return { ...base, state: "running", stage, progress, etaSec: eta };
}

async function poll() {
  if (active.size === 0) { clearInterval(pollTimer); pollTimer = 0; return; }
  for (const [downloadId, meta] of [...active]) {
    let item;
    try { [item] = await chrome.downloads.search({ id: downloadId }); } catch { item = null; }
    if (!item) {
      active.delete(downloadId);
      await removeRule(meta.ruleId);
      if (meta.blobUrl) onRelease(meta.jobId, meta.blobUrl);
      onUpdate(meta.jobId, { state: "failed", errorCode: "FILE_GONE", finishedAt: Date.now() });
      continue;
    }
    const patch = toPatch(item, meta.stage);
    // tốc độ tự tính giữa hai lần hỏi
    if (patch.state === "running") {
      const now = Date.now();
      if (meta.lastBytes != null && now > meta.lastAt) {
        patch.speedBps = Math.max(0, Math.round((item.bytesReceived - meta.lastBytes) * 1000 / (now - meta.lastAt)));
      }
      meta.lastBytes = item.bytesReceived;
      meta.lastAt = now;
    }
    if (patch.state !== "running") {
      active.delete(downloadId);
      await removeRule(meta.ruleId);
      if (meta.blobUrl) onRelease(meta.jobId, meta.blobUrl);
    }
    onUpdate(meta.jobId, patch);
  }
}

function ensurePolling() {
  if (!pollTimer) pollTimer = setInterval(poll, 1000);
}

/**
 * Worker vừa khởi động lại: theo dõi tiếp các tải trực tiếp còn dở; cái nào trình duyệt báo
 * interrupted (vd trình duyệt đã đóng giữa chừng) thì thành interrupted.
 * @param {Array<{jobId: string, downloadId: number, blobUrl?: string, stage?: string}>} jobs
 */
export async function resume(jobs) {
  for (const j of jobs) {
    if (j.downloadId == null) continue;
    let item;
    try { [item] = await chrome.downloads.search({ id: j.downloadId }); } catch { item = null; }
    const stage = j.stage || "stageBrowser";
    if (item?.state === "in_progress") {
      active.set(item.id, { jobId: j.jobId, ruleId: 0, blobUrl: j.blobUrl || "", stage });
      ensurePolling();
      continue;
    }
    if (j.blobUrl) onRelease(j.jobId, j.blobUrl);
    if (!item) onUpdate(j.jobId, { state: "interrupted", finishedAt: Date.now() });
    else if (item.state === "interrupted" && item.error !== "USER_CANCELED") {
      onUpdate(j.jobId, { state: "interrupted", errorCode: null, finishedAt: Date.now(), outputPath: item.filename || "" });
    } else onUpdate(j.jobId, toPatch(item, stage));
  }
}

/** Còn lần lưu blob nào đang chạy không (để biết đóng offscreen được chưa). */
export const savingBlobs = () => [...active.values()].some((m) => m.blobUrl);

export async function cancel(downloadId) {
  try { await chrome.downloads.cancel(downloadId); } catch { }
  await poll();
}

/** Mở file đã tải (trình duyệt tự kiểm file còn không). */
export async function open(downloadId) {
  const [item] = await chrome.downloads.search({ id: downloadId });
  if (!item || !item.exists || item.state !== "complete") throw new DirectError("FILE_GONE");
  chrome.downloads.open(downloadId);
}

export async function show(downloadId) {
  const [item] = await chrome.downloads.search({ id: downloadId });
  if (!item || !item.exists) throw new DirectError("FILE_GONE");
  chrome.downloads.show(downloadId);
}

/** Tải lại: tiếp tục được thì tiếp tục, không thì tải mới cùng URL. */
export async function retry(downloadId, jobId) {
  let item;
  try { [item] = await chrome.downloads.search({ id: downloadId }); } catch { item = null; }
  if (item?.canResume) {
    await chrome.downloads.resume(downloadId);
    active.set(downloadId, { jobId, ruleId: 0, blobUrl: "", stage: "stageBrowser" });
    ensurePolling();
    return downloadId;
  }
  return null;
}

/** Gỡ quy tắc DNR sót lại từ lần chạy trước của worker (không còn tải nào đang dở). */
export async function cleanupRules() {
  try {
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    const mine = rules.map((r) => r.id).filter((id) => id >= RULE_MIN && id <= RULE_MAX);
    if (mine.length && active.size === 0) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: mine });
    else if (mine.length) nextRuleId = Math.min(RULE_MAX, Math.max(nextRuleId, ...mine.map((id) => id + 1)));
  } catch { }
}
