// Cầu nối tới ứng dụng DCDownload (native messaging) — chỉ dùng cho YouTube.
//
// YouTube chặn tải trong trình duyệt ("Sign in to confirm you're not a bot", PO token, SABR...), còn
// yt-dlp trong ứng dụng thì theo kịp các thay đổi đó. Nên video YouTube được giao cho ứng dụng: tiện
// ích gửi link trang (job.create, source.type = "page"), ứng dụng tải bằng yt-dlp + ffmpeg vào thư mục
// tải của ứng dụng và đẩy tiến trình về (job.update). Giao thức: contracts/native-messaging.md.
//
// Không gửi cookie hay header (FR-035) — yt-dlp tự lo với YouTube.
// Không có ứng dụng (chưa cài / chưa --register-host) thì jobs.js quay về bộ máy tải trong trình duyệt.

import { getSettings } from "./settings.js";

const HOST = "com.dcdownload.host";
const PROTOCOL = 1;
const REQUEST_TIMEOUT_MS = 20_000;
const IDLE_CLOSE_MS = 60_000;

export class BridgeError extends Error {
  constructor(code, detail = "") { super(code + (detail ? ": " + detail : "")); this.code = code; this.detail = detail; }
}

let port = null;
let ready = null;          // Promise<hello reply>
let seq = 0;
const pending = new Map(); // reqId -> {resolve, reject, timer}
let onUpdate = () => {};
let idleTimer = 0;

/** jobs.js đăng ký nơi nhận JobSnapshot (sự kiện job.update của ứng dụng). */
export function setUpdateSink(fn) { onUpdate = fn; }

/** Lỗi của chrome.runtime khi nối → mã lỗi cho người dùng. */
function codeOfDisconnect(message) {
  if (/not found|forbidden|not registered/i.test(message || "")) return "APP_MISSING";
  return "AGENT_START_FAILED";
}

function onMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.reqId != null && pending.has(String(msg.reqId))) {
    const p = pending.get(String(msg.reqId));
    pending.delete(String(msg.reqId));
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg);
    else p.reject(new BridgeError(msg.errorCode || "DOWNLOAD_FAILED", msg.detail || ""));
    return;
  }
  if (msg.type === "job.update" && msg.jobId) {
    try { onUpdate(msg); } catch (e) { console.warn("[app] job.update", e); }
  }
}

function onDisconnect() {
  const why = chrome.runtime.lastError?.message || "ứng dụng đã đóng kết nối";
  const code = codeOfDisconnect(why);
  port = null;
  ready = null;
  for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new BridgeError(code, why)); }
  pending.clear();
}

function rawRequest(type, payload = {}) {
  if (!port) return Promise.reject(new BridgeError("APP_MISSING", "chưa nối"));
  const reqId = String(++seq);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new BridgeError("AGENT_START_FAILED", `${type}: ứng dụng không trả lời`));
    }, REQUEST_TIMEOUT_MS);
    pending.set(reqId, { resolve, reject, timer });
    try {
      port.postMessage({ type, reqId, ...payload });
    } catch (e) {
      pending.delete(reqId);
      clearTimeout(timer);
      reject(new BridgeError("APP_MISSING", String(e?.message || e)));
    }
  });
}

/**
 * Nối (nếu chưa) và bắt tay. Trả phản hồi hello: {appVersion, engine, defaultFolder, jobs}.
 * Lỗi: APP_MISSING (chưa cài / chưa đăng ký host), AGENT_START_FAILED, PROTOCOL_MISMATCH.
 */
export function connect() {
  clearTimeout(idleTimer);
  if (ready) return ready;
  ready = (async () => {
    try {
      port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      throw new BridgeError("APP_MISSING", String(e?.message || e));
    }
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
    const language = (await getSettings()).language || "vi";
    return rawRequest("hello", { protocol: PROTOCOL, extVersion: chrome.runtime.getManifest().version, language });
  })();
  ready.catch(() => {
    ready = null;
    try { port?.disconnect(); } catch { }
    port = null;
  });
  return ready;
}

/** Gửi yêu cầu (tự nối nếu cần). */
export async function request(type, payload = {}) {
  await connect();
  return rawRequest(type, payload);
}

/** Không còn tác vụ nào của ứng dụng cần theo dõi → đóng cổng sau một lúc (host thoát; agent vẫn chạy). */
export function closeWhenIdle(busy) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (busy() || !port) return;
    try { port.disconnect(); } catch { }
    port = null;
    ready = null;
  }, IDLE_CLOSE_MS);
}
