// Service worker của tiện ích: nối mọi mảnh lại với nhau.
//  - capture.js bắt luồng → tab-state.js giữ danh sách/lựa chọn theo tab;
//  - popup / trang tác vụ / cài đặt / content script nói chuyện qua chrome.runtime.sendMessage
//    (contracts/extension-internal.md);
//  - jobs.js tạo tác vụ: tải thẳng (direct-download.js) hoặc giao bộ máy tải trong offscreen
//    document (engine-host.js ⇄ offscreen/engine.js). Không cần ứng dụng DCDownload.
//
// MV3: mọi listener phải được đăng ký ĐỒNG BỘ ngay khi file nạp, nếu không sự kiện đánh thức worker
// sẽ bị lỡ. Dữ liệu nạp lại (tab-state, jobs, settings) thì chờ `boot` trước khi xử lý.

import { ErrorCode, ERROR_TEXT_KEY, Msg } from "../shared/protocol.js";
import { t, setCurrent, errorText } from "../shared/loc.js";
import { registerCapture } from "./capture.js";
import * as tabState from "./tab-state.js";
import * as jobs from "./jobs.js";
import * as engine from "./engine-host.js";
import * as appBridge from "./app-bridge.js";
import * as history from "./history.js";
import { createMenus, retitleMenus, registerMenus } from "./menus.js";
import { getSettings, onSettingsChanged, peekSettings } from "./settings.js";
import * as sn from "./sniffer.js";
import { youtubeVideoId } from "../shared/youtube.js";
import { noteDiag } from "./capture.js";
import { pickForFrame, pairedAudio } from "./selection.js";
import { phoneLinkCheck } from "../shared/phone.js";
import { probe } from "./direct-download.js";
import { broadcastUi } from "./ui.js";

// ================= đăng ký đồng bộ =================

registerCapture();

const boot = (async () => {
  const settings = await getSettings();      // nạp sẵn cho peekSettings() trong đường nóng
  setCurrent(settings.language);
  await tabState.restore();
  await jobs.init();
})();
boot.catch((e) => console.error("[sw] boot", e));

chrome.runtime.onInstalled.addListener((details) => {
  createMenus().catch(() => {});
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome/welcome.html") }).catch(() => {});
  }
});
chrome.runtime.onStartup.addListener(() => { createMenus().catch(() => {}); });

chrome.notifications.onClicked.addListener((id) => jobs.onNotificationClicked(id));
chrome.notifications.onButtonClicked.addListener((id) => jobs.onNotificationClicked(id));

// gửi cấu hình nút nổi khi trang (mọi frame) tải xong
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.tabId < 0 || !/^https?:/i.test(d.url)) return;
  sendOverlayConfig(d.tabId, d.frameId).catch(() => {});
});

onSettingsChanged((now, old) => {
  if (now.language !== old.language) {
    setCurrent(now.language);
    retitleMenus(now.language);
  }
  if (now.adFilter !== old.adFilter) tabState.whenReady(() => tabState.refilterAds(now.adFilter));
  if (now.language !== old.language || now.overlayButton !== old.overlayButton) broadcastOverlayConfig().catch(() => {});
});

registerMenus({
  onVideo: async (tab, frameId, vinfo, frameUrl) => {
    const res = await overlayDownload(tab.id, frameId, vinfo, frameUrl);
    feedback(tab.id, frameId, res);
  },
  onLink: async (tab, url) => {
    await boot;
    try { await jobs.createFromLink(tab?.id, url); } catch (e) { toastError(codeOf(e)); }
  },
  onPage: (tab) => downloadChosen(tab),
  onCommand: (tab) => downloadChosen(tab),
});

/** Menu "trang" và phím tắt: tải luồng đang chọn của tab. */
async function downloadChosen(tab) {
  await boot;
  const st = tabState.getTab(tab.id);
  try {
    if (st?.drm) throw new jobs.JobError(ErrorCode.DRM);
    if (!st?.chosenId) {
      const ytUrl = await youtubePageOf(tab.id);
      if (!ytUrl) throw new jobs.JobError(ErrorCode.NO_STREAM);
      await jobs.createFromLink(tab.id, ytUrl);
    } else {
      await jobs.createFromStream(tab.id, st.chosenId);
    }
    feedback(tab.id, 0, { ok: true });
  } catch (e) {
    toastError(codeOf(e));
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !msg.type) return false;
  // tin từ trang web lạ không bao giờ tới đây (không có externally_connectable), nhưng vẫn chỉ
  // nhận tin từ chính tiện ích
  if (sender.id !== chrome.runtime.id) return false;

  // đường nóng: không chờ, không trả lời
  if (msg.type === Msg.playerReport) {
    const tabId = sender.tab?.id;
    if (tabId != null && tabId >= 0) {
      const { type, ...report } = msg;
      tabState.whenReady(() => tabState.playerReport(tabId, sender.frameId ?? 0, report));
    }
    return false;
  }

  // link HLS bị ngụy trang mà page-hook.js nhận ra bằng nội dung (#EXTM3U)
  if (msg.type === Msg.streamFound) {
    const tabId = sender.tab?.id;
    if (tabId != null && tabId >= 0 && typeof msg.url === "string") {
      onStreamFound(tabId, sender.frameId ?? 0, sender.url || sender.tab?.url || "", msg);
    }
    return false;
  }

  // bộ máy tải (offscreen) báo tiến trình / xong / lỗi
  if (msg.type === Msg.engineEvent) {
    jobs.onEngineEvent(msg).catch((e) => console.warn("[sw] engine.event", e));
    return false;
  }
  // bộ máy tải sắp tải từ host mới → gắn Referer / Origin trước rồi mới trả lời
  if (msg.type === Msg.engineHosts) {
    engine.allowHosts(msg.jobId, Array.isArray(msg.hosts) ? msg.hosts : [])
      .catch(() => {})
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  const handler = HANDLERS[msg.type];
  if (!handler) return false;
  boot
    .then(() => handler(msg, sender))
    .then((res) => sendResponse(res ?? {}))
    .catch((e) => {
      const code = codeOf(e);
      if (code !== ErrorCode.CANCELLED) console.warn("[sw]", msg.type, e);
      sendResponse({ error: code, detail: e?.detail || "" });
    });
  return true;   // trả lời bất đồng bộ
});

// ================= xử lý thông điệp =================

const codeOf = (e) => e?.code || ErrorCode.DOWNLOAD_FAILED;

const HANDLERS = {
  [Msg.tabGet]: async ({ tabId }) => {
    let tab = null;
    try { tab = await chrome.tabs.get(tabId); } catch { }
    return tabState.view(tabId, tab);
  },

  [Msg.tabPick]: async ({ tabId, streamId }) => {
    tabState.pick(tabId, streamId);
    return {};
  },

  // toPhone (spec 002): Tải về điện thoại — ứng dụng mở cửa sổ gửi có mã QR ngay
  [Msg.downloadStream]: async ({ tabId, streamId, quality, toPhone }) => {
    const st = tabState.getTab(tabId);
    if (st?.drm) return { error: ErrorCode.DRM };
    const opts = { quality, toPhone: !!toPhone };
    try {
      const id = streamId || st?.chosenId;
      if (!id) {
        // trang YouTube chưa phát: tải theo mã video trong địa chỉ trang
        const ytUrl = await youtubePageOf(tabId);
        if (ytUrl) return await jobs.createFromLink(tabId, ytUrl, opts);
      }
      return await jobs.createFromStream(tabId, id, opts);
    } catch (e) {
      return { error: codeOf(e) };
    }
  },

  // spec 002: tác vụ đã xong → cửa sổ gửi sang điện thoại của ứng dụng
  [Msg.phoneSend]: ({ jobId }) => jobs.sendToPhone(jobId),
  // 2.3.0: khung mã QR trong popup / trang tác vụ — ứng dụng chạy ngầm, không mở cửa sổ
  [Msg.phoneState]: ({ sessionId, jobId }) => jobs.phoneState({ sessionId, jobId }),
  [Msg.phoneClose]: ({ sessionId }) => jobs.phoneRelay("phone.close", { sessionId }),
  [Msg.phoneWindow]: ({ sessionId }) => jobs.phoneRelay("phone.window", { sessionId }),
  [Msg.phoneFirewall]: () => jobs.phoneRelay("phone.firewall", {}),
  [Msg.phoneKeep]: ({ sessionId, key }) => jobs.phoneRelay("phone.keep", { sessionId, key }),

  // spec 002 (FR-031): link gốc cho mã QR — điện thoại mở qua Internet, không Referer / cookie.
  // Không lưu url vào đâu cả (chỉ trả về popup).
  [Msg.phoneLink]: async ({ tabId, streamId }) => {
    const st = tabState.getTab(tabId);
    const s = st?.streams.find((x) => x.id === streamId);
    if (!s) return { error: ErrorCode.PHONE_LINK_NA, why: "phNaStream" };
    const check = phoneLinkCheck({ ...s, hasPairedAudio: s.kind === sn.MP4 && !!pairedAudio(st.streams, s) });
    if (!check.ok) return { error: ErrorCode.PHONE_LINK_NA, why: check.why };
    const bad = await probe(s.url, false, { anonymous: true });
    if (bad === "FRAGMENT_ONLY") return { error: ErrorCode.PHONE_LINK_NA, why: "phNaStream" };
    if (bad) return { error: ErrorCode.PHONE_LINK_NA, why: "phNaAuth" };
    return { url: s.url };
  },

  [Msg.overlayDownload]: async (msg, sender) => {
    const { type, ...vinfo } = msg;
    return overlayDownload(sender.tab?.id, sender.frameId ?? 0, vinfo, sender.url || "");
  },

  [Msg.overlayQuery]: async () => overlayConfig(),

  [Msg.jobCancel]: ({ jobId }) => jobs.cancel(jobId),
  [Msg.jobStop]: ({ jobId }) => jobs.stop(jobId),
  [Msg.jobRetry]: ({ jobId }) => jobs.retry(jobId),
  [Msg.jobLog]: ({ jobId, fromLine }) => jobs.log(jobId, fromLine || 0),
  [Msg.jobsList]: async () => ({ jobs: await jobs.list() }),

  [Msg.historyQuery]: (q) => history.query(q),
  [Msg.historyRemove]: async ({ jobIds }) => { await history.remove(jobIds); broadcastUi("history"); return {}; },
  [Msg.historyClear]: async () => { await history.clear(); broadcastUi("history"); return {}; },

  // popup trên trang YouTube: máy có ứng dụng DCDownload (native messaging) không
  [Msg.appStatus]: async () => {
    try {
      const hello = await appBridge.connect();
      return { ok: true, appVersion: hello.appVersion || "" };
    } catch (e) {
      return { ok: false, code: e.code === "APP_MISSING" || !e.code ? ErrorCode.YT_NEEDS_APP : e.code };
    }
  },

  [Msg.fileOpen]: ({ jobId }) => jobs.open(jobId),
  [Msg.fileReveal]: ({ jobId }) => jobs.open(jobId, { reveal: true }),
};

// ================= nút tải nổi =================

/** Chữ nút nổi gửi kèm cấu hình (content script không nạp được loc.js). */
const OVERLAY_TEXT_KEYS = [...new Set(["ovlDownload", "ovlQueued", "ovlPlayFirst", "errNoStream", ...Object.values(ERROR_TEXT_KEY)])];

async function overlayConfig() {
  const s = await getSettings();
  setCurrent(s.language);
  const texts = {};
  for (const k of OVERLAY_TEXT_KEYS) texts[k] = t(k, "");
  return { type: Msg.overlayConfig, enabled: s.overlayButton, language: s.language, texts };
}

async function sendOverlayConfig(tabId, frameId) {
  const cfg = await overlayConfig();
  const opts = frameId != null ? { frameId } : undefined;
  await chrome.tabs.sendMessage(tabId, cfg, opts).catch(() => {});
}

async function broadcastOverlayConfig() {
  const cfg = await overlayConfig();
  const all = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  for (const tab of all) chrome.tabs.sendMessage(tab.id, cfg).catch(() => {});
}

/**
 * Tải đúng video người dùng bấm (nút nổi / menu video) — research R8.
 * @returns {Promise<{ok: boolean, jobId?: string, reason?: string, text?: string}>}
 */
async function overlayDownload(tabId, frameId, vinfo = {}, frameUrl = "") {
  await boot;
  const settings = await getSettings();
  setCurrent(settings.language);
  const st = tabState.getTab(tabId);
  if (vinfo.drm || st?.drm) return { ok: false, reason: ErrorCode.DRM };
  const { stream, makeFromSrc } = pickForFrame(st?.streams || [], frameId, vinfo);
  try {
    let res;
    if (stream) res = await jobs.createFromStream(tabId, stream.id);
    else if (makeFromSrc) res = await jobs.createFromSrc(tabId, makeFromSrc);
    else {
      // video YouTube (src là blob:) chưa bắt được luồng: tải theo mã video của frame / trang
      const ytUrl = youtubeVideoId(frameUrl) ? frameUrl : await youtubePageOf(tabId);
      if (!ytUrl) return { ok: false, reason: ErrorCode.NO_STREAM };
      res = await jobs.createFromLink(tabId, ytUrl);
    }
    return { ok: true, jobId: res.jobId };
  } catch (e) {
    const code = codeOf(e);
    return { ok: false, reason: code, text: errorText(code) };
  }
}

function feedback(tabId, frameId, res) {
  if (tabId == null || !res) return;
  const msg = res.ok
    ? { type: Msg.overlayFeedback, state: "queued", textKey: "ovlQueued" }
    : { type: Msg.overlayFeedback, state: "error", textKey: res.reason === ErrorCode.NO_STREAM ? "ovlPlayFirst" : (ERROR_TEXT_KEY[res.reason] || "errNoStream") };
  chrome.tabs.sendMessage(tabId, msg, { frameId }).catch(() => {});
  if (!res.ok && res.reason !== ErrorCode.NO_STREAM && res.reason !== ErrorCode.DRM) toastError(res.reason);
}

// ================= luồng bắt theo nội dung =================

/**
 * Luồng page-hook.js nhận ra bằng nội dung: playlist HLS / manifest DASH ngụy trang, link video
 * trong JSON của API (via "json"), playlist dựng trong trang (blob: / data:, kèm `text`).
 */
function onStreamFound(tabId, frameId, frameUrl, msg) {
  const kind = { HLS: sn.HLS, DASH: sn.DASH, MP4: sn.MP4 }[msg.kind] || sn.HLS;
  const inline = typeof msg.text === "string" && kind === sn.HLS && /^(blob|data):/i.test(msg.url)
    ? { text: msg.text.slice(0, 2_000_000), base: typeof msg.base === "string" ? msg.base : frameUrl }
    : null;
  const url = inline ? msg.url.slice(0, 300) : sn.streamUrl(msg.url, frameId);
  if (!inline && !/^https?:/i.test(url)) return;
  if (!inline && sn.shouldSkip(url, { adFilter: false })) return;
  // link đọc được trong JSON của API / trong trang (thẻ <video>, script) — chưa chắc đang phát
  const notPlaying = msg.via === "json" || msg.via === "dom";
  const what = inline ? "HLS dựng trong trang (blob:/data:)"
    : msg.via === "json" ? `${kind} trong JSON của API`
    : msg.via === "dom" ? `${kind} có sẵn trong trang (chưa phát)`
    : `${kind} (nhận theo nội dung)`;
  noteDiag(tabId, "content", url, what);
  const adFilter = peekSettings()?.adFilter ?? true;
  tabState.whenReady(() => {
    tabState.addOrTouch(tabId, {
      url,
      kind,
      frameId,
      countActivity: !notPlaying,   // không giành lựa chọn của luồng đang phát thật
      // player trong iframe khác tên miền: Referer đúng là địa chỉ của chính iframe đó
      referer: frameUrl,
      userAgent: navigator.userAgent,
      ad: !inline && adFilter && sn.isAdUrl(url),
      inline,
    });
  });
}

// ================= khác =================

/** Địa chỉ trang nếu tab đang mở một video YouTube; "" nếu không. */
async function youtubePageOf(tabId) {
  let url = tabState.getTab(tabId)?.pageUrl || "";
  if (!youtubeVideoId(url)) {
    try { url = (await chrome.tabs.get(tabId)).url || ""; } catch { url = ""; }
  }
  return youtubeVideoId(url) ? url : "";
}

/** Lỗi khi không có popup nào mở để hiện (menu chuột phải, phím tắt) → thông báo hệ thống. */
async function toastError(code) {
  const s = await getSettings();
  setCurrent(s.language);
  chrome.notifications.create("err:" + Date.now(), {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title: "DCDownload",
    message: errorText(code),
  }).catch(() => {});
}
