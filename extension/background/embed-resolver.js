// Giải trang player trung gian (vd blogger.com/video.g) ra link video thật (FR-008).
// Bản tiện ích của ResolveWindow.xaml.cs: mở trang trong một tab nền đã tắt tiếng, để capture.js
// bắt request video như mọi tab khác, rồi lấy luồng tốt nhất bằng selection.pickBest.
// Trang không tự phát thì nhắc nó phát (3 s) và bấm giữa player (6 / 10 / 15 s) — đúng nhịp
// ResolveWindow. Quá 20 s không thấy → null (embedFail).

import * as state from "./tab-state.js";
import { pickBest } from "./selection.js";
import { HLS, MP4 } from "./sniffer.js";

const LIMIT_MS = 20_000;
const POLL_MS = 400;
const NUDGES = [
  { at: 3000, play: true, click: false },
  { at: 6000, play: false, click: true },
  { at: 10_000, play: true, click: true },
  { at: 15_000, play: false, click: true },
];

/** Chạy trong trang (mọi frame): tắt tiếng và phát video đầu tiên. */
function playInPage() {
  try {
    const v = document.querySelector("video");
    if (v) { v.muted = true; v.play()?.catch?.(() => {}); }
  } catch { /* trang chặn */ }
}

/** Chạy trong trang: bấm vào giữa khung — nhiều player chỉ nạp video sau cú bấm đầu tiên. */
function clickCenter() {
  try {
    const x = innerWidth / 2, y = innerHeight / 2;
    const el = document.elementFromPoint(x, y);
    if (!el) return;
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window }));
    }
  } catch { /* bỏ qua */ }
}

async function inject(tabId, func) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func });
  } catch { /* trang chưa sẵn sàng / bị chặn */ }
}

/**
 * Mở trang nhúng ở tab nền, chờ luồng video thật.
 * @param {string} url
 * @param {{windowId?: number, openerTabId?: number}} [opts]  windowId: mở cùng cửa sổ (tab ẩn danh → cửa sổ ẩn danh)
 * @returns {Promise<{stream: Object, audio: null, session: Object, pageUrl: string, title: string}|null>}
 */
export async function resolve(url, opts = {}) {
  let tab;
  try {
    const create = { url, active: false };
    if (opts.windowId != null) create.windowId = opts.windowId;
    if (opts.openerTabId != null) create.openerTabId = opts.openerTabId;
    tab = await chrome.tabs.create(create);
  } catch {
    return null;
  }
  const tabId = tab.id;
  try { await chrome.tabs.update(tabId, { muted: true }); } catch { }

  const started = Date.now();
  let nudge = 0;
  try {
    while (Date.now() - started < LIMIT_MS) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const st = state.getTab(tabId);
      const best = st ? pickBest(st.streams.filter((s) => s.kind === HLS || s.kind === MP4), st.pageUrl) : null;
      if (best) {
        return {
          stream: { ...best },
          audio: null,
          session: { ...state.sessionOf(tabId, best) },
          pageUrl: st.pageUrl || url,
          title: st.pageTitle || "",
        };
      }
      const elapsed = Date.now() - started;
      while (nudge < NUDGES.length && elapsed >= NUDGES[nudge].at) {
        const n = NUDGES[nudge++];
        if (n.play) await inject(tabId, playInPage);
        if (n.click) await inject(tabId, clickCenter);
      }
    }
    return null;
  } finally {
    try { await chrome.tabs.remove(tabId); } catch { }
    state.removeTab(tabId);
  }
}
