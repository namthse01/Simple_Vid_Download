// Vẽ một tác vụ (JobSnapshot) — dùng chung cho popup và trang tác vụ.
// Tác vụ chỉ mang mã (state / stage / errorCode); chữ hiển thị dịch ở đây.

import { t, errorText } from "./loc.js";
import { isFinal, INSTALLER_URL, NEEDS_APP_CODES } from "./protocol.js";

/** Mã stage → khoá loc. */
const STAGE_KEY = {
  fetching: "fetching",
  probing: "stageProbing",
  merging: "merging",
  dlSegments: "stageSegments",
  dlFile: "stageDownloading",
  phoneSending: "stagePhoneUpload",
  dlVideo: "dlVideo",
  dlAudio: "dlAudio",
  mergeAv: "mergeAv",
  saving: "stageSaving",
  recording: "stageRecording",
  stageBrowser: "stageBrowser",
};

/** Ô chất lượng q0..q4 — chiều cao tối đa khi chọn bản trong playlist HLS. */
export const QUALITY_KEYS = ["q0", "q1", "q2", "q3", "q4"];

const STATE_KEY = {
  queued: "stQueued", running: "stRunning", merging: "stMerging", upscaling: "stUpscaling",
  done: "stDone", failed: "stFailed", cancelled: "stCancelled", interrupted: "stInterrupted",
};

export const stateText = (state) => t(STATE_KEY[state] || "stQueued");

export function stageText(snap) {
  const key = STAGE_KEY[snap.stage];
  if (!key) return stateText(snap.state);
  return t(key, ...(snap.stageArgs || []));
}

export function fmtBytes(n) {
  if (!(n > 0)) return "";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toFixed(i >= 2 ? 1 : 0) + " " + u[i];
}

export function fmtDuration(sec) {
  if (sec == null || !isFinite(sec) || sec < 0) return "";
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (x) => String(x).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

/** Dòng phụ: giai đoạn / % / tốc độ / thời gian còn lại, hoặc lỗi. */
export function metaText(snap) {
  if (snap.state === "done") {
    const fell = snap.actualHeight > 0 && snap.requestedHeight > 0 && snap.actualHeight < snap.requestedHeight;
    return stateText("done") + (fell ? " — " + t("errFellBack", snap.actualHeight) : "");
  }
  if (snap.state === "failed") return errorText(snap.errorCode);
  if (snap.state === "interrupted") return t("jobInterrupted");
  if (snap.state === "cancelled") return stateText("cancelled");
  if (snap.live && snap.stage === "recording") return t("jobRecording", fmtDuration(snap.liveElapsedSec || 0));
  const parts = [stageText(snap)];
  if (snap.progress != null) parts.push(snap.progress.toFixed(1) + "%");
  if (snap.speedBps > 0) parts.push(fmtBytes(snap.speedBps) + "/s");
  if (snap.etaSec != null && snap.etaSec > 0) parts.push(t("jobLeft", fmtDuration(snap.etaSec)));
  return parts.join(" · ");
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(textKey, onClick, cls = "small") {
  const b = el("button", cls, t(textKey));
  b.dataset.action = textKey;
  b.addEventListener("click", onClick);
  return b;
}

/**
 * Phần tử .job cho một tác vụ.
 * @param {Object} snap JobSnapshot (+ engine)
 * @param {{send: (msg: Object) => Promise<Object>, onLog?: (snap) => void, onError?: (code: string) => void,
 *          compact?: boolean, phone?: boolean, onShowQr?: (o: {jobId?: string, sessionId?: string}) => void}} ctx
 *   phone: hiện nút 📱 Gửi sang điện thoại; onShowQr: mở khung mã QR (shared/phone-panel.js)
 */
export function renderJob(snap, ctx) {
  const box = el("div", "job");
  box.dataset.jobId = snap.jobId;
  box.append(el("div", "title", snap.title || snap.url || snap.jobId));

  const meta = el("div", "meta", metaText(snap));
  if (snap.state === "failed" || snap.state === "interrupted") meta.classList.add("bad");
  if (snap.state === "done") meta.classList.add("ok");
  box.append(meta);

  // Tải về điện thoại (spec 002): đang gửi → đã gửi, bản trên máy đã xoá / đã giữ lại
  const ph = snap.phone;
  if (ph) {
    const key = !ph.ended ? "phoneSending" : ph.kept ? "phoneKept" : "phoneSentDeleted";
    box.append(el("div", "meta phone", "📱 " + t(key)));
  }
  // uploaded: file đã gửi thẳng vào thư mục tạm của ứng dụng (không có trong Tải xuống) → không có nút mở
  const fileGone = !!(ph && ((ph.ended && !ph.kept) || ph.uploaded));

  if (!isFinal(snap.state)) {
    const bar = el("div", "bar");
    const fill = el("span");
    if (snap.progress == null) bar.classList.add("indeterminate");
    else fill.style.width = Math.max(0, Math.min(100, snap.progress)) + "%";
    bar.append(fill);
    box.append(bar);
  }

  const act = el("div", "actions");
  const run = (msg) => ctx.send(msg).then((r) => { if (r?.error) ctx.onError?.(r.error); });
  // phiên gửi sang điện thoại còn mở → mở lại mã QR (ứng dụng chạy ngầm, không có cửa sổ)
  if (ph && !ph.ended && ctx.onShowQr) {
    act.append(button("showQr", () => ctx.onShowQr({ jobId: snap.jobId }), "small primary"));
  }
  if (!isFinal(snap.state)) {
    if (snap.live) act.append(button("jobStop", () => run({ type: "job.stop", jobId: snap.jobId })));
    act.append(button("jobCancel", () => run({ type: "job.cancel", jobId: snap.jobId }), "small danger"));
  } else {
    if (snap.state === "done" && !fileGone) {
      act.append(button("openVideo", () => run({ type: "file.open", jobId: snap.jobId }), "small primary"));
      act.append(button("jobReveal", () => run({ type: "file.reveal", jobId: snap.jobId })));
      if (ctx.phone) {
        act.append(button("sendToPhone", async () => {
          const r = await ctx.send({ type: "phone.send", jobId: snap.jobId });
          if (r?.error) ctx.onError?.(r.error);
          else ctx.onShowQr?.({ sessionId: r?.sessionId || "" });
        }));
      }
    }
    if (NEEDS_APP_CODES.includes(snap.errorCode)) {
      act.append(button("getApp", () => openInstaller(), "small primary"));
    }
    if (snap.state === "failed" || snap.state === "interrupted" || snap.state === "cancelled") {
      act.append(button("jobRetry", () => run({ type: "job.retry", jobId: snap.jobId })));
    }
  }
  if (!ctx.compact && ctx.onLog) act.append(button("jobLog", () => ctx.onLog(snap), "small ghost"));
  if (act.childElementCount) box.append(act);
  return box;
}

/** Mở trang tải bộ cài ứng dụng DCDownload (cần cho YouTube). */
export function openInstaller() {
  chrome.tabs.create({ url: INSTALLER_URL }).catch(() => window.open(INSTALLER_URL, "_blank"));
}

/** Gửi tin cho service worker; lỗi kênh (worker đang khởi động lại) → {error}. */
export function send(msg) {
  return chrome.runtime.sendMessage(msg).catch((e) => ({ error: "DISCONNECTED", detail: String(e?.message || e) }));
}
