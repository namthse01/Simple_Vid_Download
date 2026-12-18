// Trạng thái theo tab: danh sách luồng + lựa chọn (data-model §1–§3).
//
// Service worker MV3 bị tắt khi rảnh (~30 s), nên trạng thái được sao vào chrome.storage.session
// (RAM, tự xoá khi tắt trình duyệt — không lưu lâu dài, đúng FR-035), gộp ghi tối đa 1 lần/500 ms/tab.
// Worker khởi động lại thì restore() đọc lại trước khi xử lý sự kiện đầu tiên (whenReady).
//
// SessionContext (Referer / User-Agent) nằm trong tab, KHÔNG có cookie — cookie chỉ lấy lúc tạo tác vụ.

import * as sn from "./sniffer.js";
import { youtubeVideoId } from "../shared/youtube.js";
import { phoneLinkCheck } from "../shared/phone.js";
import {
  emptyTab, onStreamActivity, onPlayerReport, onUserPick, onNavigate, pickBest, pairedAudio,
} from "./selection.js";
import { broadcastUi } from "./ui.js";

export const MAX_STREAMS = 200;
const PERSIST_MS = 500;
const KEY_PREFIX = "tab:";
const INLINE_PREFIX = "inl:";     // storage.session: nội dung playlist dựng trong trang (blob: / data:)
const MAX_INLINE_PER_TAB = 5;

/** @type {Map<number, import("./selection.js").TabState & {sessions: Object<string, Object>}>} */
const tabs = new Map();
/** tabId -> Map(url chữ thường -> streamId) — tra luồng theo URL trong đường nóng. */
const urlIndex = new Map();

let ready = false;
const queued = [];
const dirty = new Set();
let persistTimer = 0;
const badgeShown = new Map();

/** Chạy fn ngay nếu đã restore xong, không thì xếp hàng (giữ thứ tự sự kiện). */
export function whenReady(fn) {
  if (ready) fn();
  else queued.push(fn);
}

/** Đọc lại trạng thái các tab từ storage.session. Gọi một lần khi worker khởi động. */
export async function restore() {
  try {
    // Worker vừa thức dậy: mọi sự kiện webRequest đang xếp hàng chờ bước này, nên chỉ đọc khoá
    // "tab:" — khỏi kéo cả nội dung playlist (inl:) và tác vụ. getKeys có từ Chrome 130.
    const ss = chrome.storage.session;
    const [all, openList] = await Promise.all([
      typeof ss.getKeys === "function"
        ? ss.getKeys().then((keys) => ss.get(keys.filter((k) => k.startsWith(KEY_PREFIX))))
        : ss.get(null),
      chrome.tabs.query({}),
    ]);
    const openTabs = new Set(openList.map((t) => t.id));
    for (const [key, st] of Object.entries(all)) {
      if (!key.startsWith(KEY_PREFIX) || !st) continue;
      const tabId = Number(key.slice(KEY_PREFIX.length));
      if (!openTabs.has(tabId)) { chrome.storage.session.remove(key); continue; }
      if (tabs.has(tabId)) continue;   // sự kiện mới hơn đã kịp tạo tab này
      tabs.set(tabId, { sessions: {}, ...st });
      reindex(tabId);
    }
  } catch (e) {
    console.warn("[tab-state] restore", e);
  }
  ready = true;
  while (queued.length) {
    try { queued.shift()(); } catch (e) { console.error("[tab-state]", e); }
  }
}

function reindex(tabId) {
  const st = tabs.get(tabId);
  const idx = new Map();
  for (const s of st?.streams || []) idx.set(s.url.toLowerCase(), s.id);
  urlIndex.set(tabId, idx);
}

/** @returns {(import("./selection.js").TabState & {sessions: Object})|null} */
export const getTab = (tabId) => tabs.get(tabId) || null;

export function ensureTab(tabId, pageUrl = "") {
  let st = tabs.get(tabId);
  if (!st) {
    st = { ...emptyTab(tabId, pageUrl), sessions: {} };
    tabs.set(tabId, st);
    urlIndex.set(tabId, new Map());
  }
  return st;
}

/** Thay trạng thái tab, đánh dấu cần ghi, báo giao diện, cập nhật badge. */
function commit(tabId, st) {
  tabs.set(tabId, st);
  dirty.add(tabId);
  if (!persistTimer) persistTimer = setTimeout(flush, PERSIST_MS);
  updateBadge(tabId);
  broadcastUi("tab", tabId);
}

function flush() {
  persistTimer = 0;
  const batch = {};
  for (const tabId of dirty) {
    const st = tabs.get(tabId);
    if (st) batch[KEY_PREFIX + tabId] = st;
  }
  dirty.clear();
  if (Object.keys(batch).length) chrome.storage.session.set(batch).catch((e) => console.warn("[tab-state] persist", e));
}

let seq = 0;
const newId = () => Date.now().toString(36) + "-" + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);

/** Lấy (hoặc tạo) khoá SessionContext cho bộ header này trong tab. */
function sessionRefFor(st, referer, userAgent) {
  if (!referer && !userAgent) return "";
  for (const [ref, ctx] of Object.entries(st.sessions)) {
    if (ctx.referer === referer && ctx.userAgent === userAgent) return ref;
  }
  const ref = "c" + Object.keys(st.sessions).length;
  st.sessions[ref] = { referer: referer || "", userAgent: userAgent || "", cookieStoreId: "" };
  return ref;
}

/** Luồng theo URL (đã stripRange) trong tab; null nếu chưa có. */
export function findByUrl(tabId, url) {
  const id = urlIndex.get(tabId)?.get(url.toLowerCase());
  if (!id) return null;
  return tabs.get(tabId)?.streams.find((s) => s.id === id) || null;
}

export function findById(tabId, streamId) {
  return tabs.get(tabId)?.streams.find((s) => s.id === streamId) || null;
}

/**
 * Thêm luồng mới hoặc chạm luồng đã có — đường nóng, gọi trên mọi request video.
 * @param {number} tabId
 * @param {{url: string, kind: string, frameId: number, range?: number, countActivity: boolean,
 *          referer?: string, userAgent?: string, contentLength?: number, ad?: boolean,
 *          inline?: {text: string, base: string}}} info
 *   range: độ dài khúc byte (-1 = cả file); countActivity: lần này có tính là hoạt động không;
 *   ad: host quảng cáo (lọc quảng cáo bật) — vẫn giữ trong danh sách nhưng không tự được chọn;
 *   inline: playlist không có link mạng (blob: / data:) — giữ nội dung để bộ máy tải dùng.
 */
export function addOrTouch(tabId, info) {
  let st = ensureTab(tabId);
  const now = Date.now();
  const range = info.range ?? -1;
  const substantial = info.countActivity && sn.isSubstantial(range);
  let s = findByUrl(tabId, info.url);

  if (s) {
    let changed = false;
    if (!s.sessionRef && (info.referer || info.userAgent)) {
      s.sessionRef = sessionRefFor(st, info.referer, info.userAgent);
      changed = true;
    }
    if (info.contentLength > s.contentLength) { s.contentLength = info.contentLength; changed = true; }
    if (!info.countActivity) {
      if (changed) commit(tabId, st);
      return s;
    }
    if (range > 0) s.bytes += range;
    if (substantial) s.lastActivity = now;
  } else {
    let kind = info.kind;
    // luồng chỉ có tiếng (Facebook tách hình/tiếng) gắn loại AUDIO cho khỏi chọn nhầm
    if (kind === sn.MP4 && sn.looksLikeAudio(info.url)) kind = sn.AUDIO;
    const note = sn.qualityNote(info.url);
    s = {
      id: newId(),
      kind,
      url: info.url,
      frameId: info.frameId ?? 0,
      note,
      height: sn.noteHeight(note),
      durationSec: sn.durationSeconds(info.url),
      videoId: sn.videoId(info.url),
      progressive: sn.isProgressive(info.url),
      bytes: info.countActivity && range > 0 ? range : 0,
      contentLength: info.contentLength || 0,
      lastActivity: now,          // như CapturedLink: mới thấy cũng tính là "vừa hoạt động"
      firstSeen: info.seenAt || now,   // thời điểm request bắt đầu (webRequest timeStamp) nếu có
      live: false,
      sessionRef: sessionRefFor(st, info.referer, info.userAgent),
      ad: !!info.ad,
      inline: false,
    };
    if (info.inline?.text) {
      if (st.streams.filter((x) => x.inline).length >= MAX_INLINE_PER_TAB) return null;
      s.inline = true;
      chrome.storage.session.set({ [inlineKey(tabId, s.id)]: { text: info.inline.text, base: info.inline.base || "" } })
        .catch((e) => console.warn("[tab-state] inline", e));
    }
    st.streams = [...st.streams, s];
    urlIndex.get(tabId).set(s.url.toLowerCase(), s.id);
    trim(st);
  }

  st = onStreamActivity(st, s.id, substantial);
  commit(tabId, st);
  return s;
}

/** Quá 200 luồng: bỏ luồng cũ nhất không phải luồng đang chọn / đang phát. */
function trim(st) {
  while (st.streams.length > MAX_STREAMS) {
    const i = st.streams.findIndex((x) => x.id !== st.chosenId && x.id !== st.activeId);
    if (i < 0) break;
    const [gone] = st.streams.splice(i, 1);
    urlIndex.get(st.tabId)?.delete(gone.url.toLowerCase());
    dropInline(st.tabId, [gone]);
  }
  st.streams = [...st.streams];
}

const inlineKey = (tabId, streamId) => `${INLINE_PREFIX}${tabId}:${streamId}`;

function dropInline(tabId, streams) {
  const keys = (streams || []).filter((s) => s.inline).map((s) => inlineKey(tabId, s.id));
  if (keys.length) chrome.storage.session.remove(keys).catch(() => {});
}

/** Nội dung playlist của luồng inline: {text, base}; null nếu không có. */
export async function inlineOf(tabId, streamId) {
  const key = inlineKey(tabId, streamId);
  try { return (await chrome.storage.session.get(key))[key] || null; } catch { return null; }
}

/**
 * Khung chính sang trang mới (không phải redirect): xoá sạch luồng của trang cũ.
 * Chrome không bảo đảm sự kiện webNavigation.onCommitted tới trước các webRequest đầu tiên của
 * trang mới — trang nhanh (bộ đệm, máy chủ gần) có thể báo request video trước khi báo đã sang
 * trang. Nên giữ lại luồng có request bắt đầu từ lúc commit (committedAt = timeStamp của sự kiện).
 */
export function navigate(tabId, pageUrl, committedAt = 0) {
  const st = ensureTab(tabId, pageUrl);
  // timeStamp của webRequest và webNavigation đến từ hai nơi, lệch nhau vài ms → chừa 300 ms
  const kept = committedAt ? st.streams.filter((s) => s.firstSeen >= committedAt - 300) : [];
  dropInline(tabId, st.streams.filter((s) => !kept.includes(s)));
  let next = { ...onNavigate(st, pageUrl), sessions: kept.length ? st.sessions : {} };
  urlIndex.set(tabId, new Map(kept.map((s) => [s.url.toLowerCase(), s.id])));
  if (kept.length) {
    next = onStreamActivity({ ...next, streams: kept }, kept[kept.length - 1].id, false);
  }
  commit(tabId, next);
}

/** Trang đổi địa chỉ mà không tải lại (pushState) hoặc redirect: chỉ đổi pageUrl. */
export function setPageUrl(tabId, pageUrl) {
  const st = ensureTab(tabId, pageUrl);
  if (st.pageUrl === pageUrl) return;
  commit(tabId, { ...st, pageUrl });
}

export function setTabInfo(tabId, { title, incognito, url }) {
  const st = ensureTab(tabId, url || "");
  const next = { ...st };
  let changed = false;
  if (title !== undefined && title !== st.pageTitle) { next.pageTitle = title; changed = true; }
  if (incognito !== undefined && incognito !== st.incognito) { next.incognito = incognito; changed = true; }
  if (url && !st.pageUrl) { next.pageUrl = url; changed = true; }
  if (changed) commit(tabId, next);
}

export function pick(tabId, streamId) {
  const st = tabs.get(tabId);
  if (!st) return false;
  const next = onUserPick(st, streamId);
  if (next === st) return false;
  commit(tabId, next);
  return true;
}

export function playerReport(tabId, frameId, report) {
  const st = ensureTab(tabId);
  const next = onPlayerReport(st, { ...report, frameId });
  if (next.activeId === st.activeId && next.chosenId === st.chosenId
      && next.drm === st.drm && next.live === st.live) {
    tabs.set(tabId, next);   // chỉ đổi player — khỏi báo giao diện
    return;
  }
  commit(tabId, next);
}

export function removeTab(tabId) {
  dropInline(tabId, tabs.get(tabId)?.streams);
  tabs.delete(tabId);
  urlIndex.delete(tabId);
  dirty.delete(tabId);
  badgeShown.delete(tabId);
  chrome.storage.session.remove(KEY_PREFIX + tabId).catch(() => {});
}

/**
 * Bật / tắt lọc quảng cáo: đánh dấu lại cờ `ad` của mọi luồng (không xoá — host trong danh sách
 * quảng cáo đôi khi chính là máy chủ video). Luồng đang chọn tự động mà thành quảng cáo thì chọn lại.
 */
export function refilterAds(adFilter) {
  for (const [tabId, st] of tabs) {
    let changed = false;
    const streams = st.streams.map((s) => {
      const ad = !!adFilter && sn.isAdUrl(s.url);
      if (ad === !!s.ad) return s;
      changed = true;
      return { ...s, ad };
    });
    if (!changed) continue;
    const next = { ...st, streams };
    if (!next.userPicked) {
      const chosen = streams.find((s) => s.id === next.chosenId);
      if (!chosen || chosen.ad) next.chosenId = pickBest(streams, next.pageUrl)?.id ?? null;
    }
    commit(tabId, next);
  }
}

export function sessionOf(tabId, stream) {
  const st = tabs.get(tabId);
  return (stream?.sessionRef && st?.sessions?.[stream.sessionRef]) || { referer: "", userAgent: "", cookieStoreId: "" };
}

// ================= hiển thị =================

const ACCENT = "#89B4FA";
const BAD = "#F38BA8";

function updateBadge(tabId) {
  const st = tabs.get(tabId);
  if (!st) return;
  const n = st.streams.filter((s) => s.kind !== sn.AUDIO && !s.ad).length;
  const text = n > 0 ? String(n) : "";
  const color = st.drm ? BAD : ACCENT;
  const shown = badgeShown.get(tabId);
  if (shown && shown.text === text && shown.color === color) return;
  badgeShown.set(tabId, { text, color });
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setBadgeTextColor?.({ tabId, color: "#11111B" })?.catch?.(() => {});
}

function sizeText(n) {
  return n >= 100_000 ? (n / 1048576).toFixed(1) + " MB" : "";
}

/**
 * Tải được trong trình duyệt không, và vì sao không (khoá loc.js):
 *  - YouTube (googlevideo) khoá link theo phiên phát → tải theo mã video của trang / iframe nhúng;
 *    không tìm được mã video thì chịu.
 */
function supportOf(st, s, pageUrl) {
  if (sn.isPageOnlyStream(s.url)) {
    const ok = youtubeVideoId(pageUrl) || youtubeVideoId(st.sessions?.[s.sessionRef]?.referer);
    return ok ? { supported: true } : { supported: false, why: "errPageOnly" };
  }
  return { supported: true };
}

/**
 * Dữ liệu cho popup (tab.get). StreamView theo contracts/extension-internal.md.
 * @returns {Object}
 */
export function view(tabId, tab) {
  const st = tabs.get(tabId) || emptyTab(tabId, tab?.url || "");
  const pageUrl = st.pageUrl || tab?.url || "";
  const streams = st.streams.map((s) => {
    const hasPairedAudio = s.kind === sn.MP4 && !!pairedAudio(st.streams, s);
    // YouTube: một dòng gom mọi khúc (sniffer.streamUrl) — hiện link video của trang / iframe,
    // không hiện kích thước (chỉ là tổng các khúc hình + tiếng đã phát, không phải cỡ file)
    const yt = sn.isPageOnlyStream(s.url)
      ? youtubeVideoId(pageUrl) || youtubeVideoId(st.sessions?.[s.sessionRef]?.referer) || "?"
      : "";
    const shortUrl = yt ? (yt === "?" ? "" : "youtube.com/watch?v=" + yt)
      : s.url.length > 110 ? s.url.slice(0, 110) + "..." : s.url;
    return {
      id: s.id,
      kind: s.kind,
      note: yt ? "YouTube" : s.note,
      sizeText: yt ? "" : sizeText(s.contentLength || s.bytes),
      host: s.inline ? "(trong trang)" : yt ? "" : sn.hostOf(s.url),
      shortUrl,
      youtube: !!yt,
      active: s.id === st.activeId,
      chosen: s.id === st.chosenId,
      hasPairedAudio,
      ad: !!s.ad,
      inline: !!s.inline,
      ...supportOf(st, s, pageUrl),
      // mở thẳng trên điện thoại bằng mã QR được không (chưa dò mạng) — popup làm mờ nút kèm lý do
      phoneLink: phoneLinkCheck({ ...s, hasPairedAudio }),
    };
  });
  return {
    pageUrl,
    pageTitle: st.pageTitle || tab?.title || "",
    streams,
    chosenId: st.chosenId,
    activeId: st.activeId,
    drm: st.drm,
    live: st.live,
    supportedPage: /^https?:/i.test(pageUrl),
    // trang video YouTube: tải được cả khi chưa bắt được luồng nào (theo mã video)
    youtubeId: youtubeVideoId(pageUrl),
  };
}
