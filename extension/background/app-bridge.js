// Cầu nối tới ứng dụng DCDownload (native messaging) — dùng cho YouTube và Gửi sang điện thoại.
//
// YouTube chặn tải trong trình duyệt ("Sign in to confirm you're not a bot", PO token, SABR...), còn
// yt-dlp trong ứng dụng thì theo kịp các thay đổi đó. Nên video YouTube được giao cho ứng dụng: tiện
// ích gửi link trang (job.create, source.type = "page"), ứng dụng tải bằng yt-dlp + ffmpeg vào thư mục
// tải của ứng dụng và đẩy tiến trình về (job.update). Giao thức: contracts/native-messaging.md.
//
// Gửi sang điện thoại (spec 002): ứng dụng mở cửa sổ có mã QR và một máy chủ trong mạng nhà
// (phone.send / phone.open / phone.item), báo phone.ended khi đóng để tiện ích dọn bản tạm.
// Chỉ dùng khi hello trả features: ["phone"] — ứng dụng cũ thì báo APP_OUTDATED.
//
// Không gửi cookie hay header (FR-035) — yt-dlp tự lo với YouTube.
// Không có ứng dụng (chưa cài / chưa --register-host) thì báo lỗi để giao diện hiện nút tải ứng dụng.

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
let onPhoneEnded = () => {};
let idleTimer = 0;
let features = [];         // từ phản hồi hello

/** jobs.js đăng ký nơi nhận JobSnapshot (sự kiện job.update của ứng dụng). */
export function setUpdateSink(fn) { onUpdate = fn; }

/** jobs.js đăng ký nơi nhận phone.ended { sessionId, kept, received }. */
export function setPhoneEndedSink(fn) { onPhoneEnded = fn; }

/** Ứng dụng đang nối có tính năng này không (sau connect()). */
export function hasFeature(name) { return features.includes(name); }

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
  } else if (msg.type === "phone.ended" && msg.sessionId) {
    try { onPhoneEnded(msg); } catch (e) { console.warn("[app] phone.ended", e); }
  }
}

function onDisconnect() {
  const why = chrome.runtime.lastError?.message || "ứng dụng đã đóng kết nối";
  const code = codeOfDisconnect(why);
  port = null;
  ready = null;
  features = [];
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
    const hello = await rawRequest("hello", { protocol: PROTOCOL, extVersion: chrome.runtime.getManifest().version, language });
    features = Array.isArray(hello.features) ? hello.features.filter((f) => typeof f === "string") : [];
    return hello;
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
