// Bắt luồng video từ luồng mạng của mọi tab và mọi frame (research R2) — tương ứng
// OnResourceRequested / OnResponseReceived của CaptureWindow.xaml.cs.
//
// Listener chạy trên MỌI request nên phải nhẹ: không await storage trong đường nóng,
// request không giống video thì thoát ngay sau một phép thử regex.
//
//  onBeforeRequest  — nhận theo hình dạng URL; nhớ request vào `pending` để chờ header.
//  onSendHeaders    — có Referer / User-Agent / Range thật → thêm/chạm luồng (tính hoạt động).
//  onHeadersReceived — nhận theo Content-Type (link không đuôi) + kích thước file.

import * as sn from "./sniffer.js";
import * as tabState from "./tab-state.js";
import { peekSettings } from "./settings.js";

const FILTER = { urls: ["<all_urls>"], types: ["media", "xmlhttprequest", "other", "sub_frame"] };
const MAX_PENDING = 1000;

/** requestId -> {tabId, frameId, url, rawUrl, kind} của request video đang chờ onSendHeaders. */
const pending = new Map();

const adFilter = () => peekSettings()?.adFilter ?? true;
/** Host quảng cáo khi lọc quảng cáo bật: vẫn lấy (đôi khi chính là máy chủ video) nhưng gắn cờ `ad`. */
const isAd = (url) => adFilter() && sn.isAdUrl(url);

// Đo thời gian listener (T079): gõ `dcdPerf()` trong console của service worker để xem trung bình.
const perf = { calls: 0, totalMs: 0, maxMs: 0 };
function timed(fn) {
  return (d) => {
    const t0 = performance.now();
    try { fn(d); } finally {
      const ms = performance.now() - t0;
      perf.calls++;
      perf.totalMs += ms;
      if (ms > perf.maxMs) perf.maxMs = ms;
    }
  };
}
globalThis.dcdPerf = () => ({
  calls: perf.calls,
  avgMs: perf.calls ? +(perf.totalMs / perf.calls).toFixed(4) : 0,
  maxMs: +perf.maxMs.toFixed(3),
  pending: pending.size,
});

// ================= chẩn đoán =================
// Trang "phát được mà không bắt được link": gõ `dcdDebug()` trong console của service worker
// (chrome://extensions → DCDownload → "service worker") khi đang mở tab đó. Chỉ giữ trong RAM.

const DIAG_MAX = 80;
/** tabId -> [{t, source, url, info}] */
const diag = new Map();

export function noteDiag(tabId, source, url, info) {
  let list = diag.get(tabId);
  if (!list) { list = []; diag.set(tabId, list); }
  list.push({ t: new Date().toLocaleTimeString(), source, info, url: url.length > 160 ? url.slice(0, 160) + "…" : url });
  if (list.length > DIAG_MAX) list.shift();
}

function skipReason(url) {
  if (url.toLowerCase().includes("/cdn-cgi/")) return "bỏ: /cdn-cgi/";
  return "bỏ: mảnh lẻ (.ts/.m4s/seg)";
}

globalThis.dcdDebug = async (tabId) => {
  if (tabId == null) [{ id: tabId }] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const st = tabState.getTab(tabId);
  console.log(`tab ${tabId}: ${st?.pageUrl || "?"} — ${st?.streams.length || 0} luồng trong danh sách`);
  console.table(diag.get(tabId) || []);
  return (diag.get(tabId) || []).map((r) => `${r.t}\t${r.source}\t${r.info}\t${r.url}`).join("\n");
};

function onBeforeRequest(d) {
  if (d.tabId < 0) return;
  const url = sn.streamUrl(d.url, d.frameId);
  let kind = sn.kindFromUrl(url);
  if (!kind) {
    // link không đuôi đã nhận được nhờ Content-Type trước đó: vẫn phải đếm hoạt động của nó
    if (!tabState.findByUrl(d.tabId, url)) return;
    kind = "known";
  }
  if (sn.shouldSkip(url, { adFilter: false })) {
    if (kind !== "known") noteDiag(d.tabId, "url", url, skipReason(url));
    return;
  }
  const ad = isAd(url);
  if (kind !== "known" && !tabState.findByUrl(d.tabId, url)) noteDiag(d.tabId, "url", url, "lấy: " + kind + (ad ? " (host quảng cáo — không tự chọn)" : ""));

  tabState.whenReady(() => {
    if (kind !== "known" && !tabState.findByUrl(d.tabId, url)) {
      // thêm ngay (chưa tính hoạt động): request lấy từ bộ đệm sẽ không có onSendHeaders
      tabState.addOrTouch(d.tabId, { url, kind, frameId: d.frameId, countActivity: false, seenAt: d.timeStamp, ad });
    }
  });

  pending.set(d.requestId, { tabId: d.tabId, frameId: d.frameId, url, rawUrl: d.url, seenAt: d.timeStamp, ad });
  if (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value);
}

function header(headers, name) {
  if (!headers) return "";
  for (const h of headers) if (h.name.toLowerCase() === name) return h.value || "";
  return "";
}

function onSendHeaders(d) {
  const p = pending.get(d.requestId);
  if (!p) return;
  pending.delete(d.requestId);
  const range = sn.rangeLength(p.rawUrl, header(d.requestHeaders, "range"));
  const referer = header(d.requestHeaders, "referer");
  const userAgent = header(d.requestHeaders, "user-agent");
  tabState.whenReady(() => {
    const known = tabState.findByUrl(p.tabId, p.url);
    tabState.addOrTouch(p.tabId, {
      url: p.url,
      kind: known?.kind ?? sn.kindFromUrl(p.url) ?? sn.MP4,
      frameId: p.frameId,
      range,
      countActivity: true,
      referer,
      userAgent,
      seenAt: p.seenAt,
      ad: p.ad,
    });
  });
}

/** Kích thước cả file: Content-Range "bytes a-b/TOTAL" nếu có, không thì Content-Length của 200. */
function fullSize(d) {
  const cr = header(d.responseHeaders, "content-range");
  const m = /\/(\d+)\s*$/.exec(cr);
  if (m) return Number(m[1]);
  if (d.statusCode === 200) return Number(header(d.responseHeaders, "content-length")) || 0;
  return 0;
}

const DIAG_CT = /video|audio|mpegurl|dash|octet-stream|text\/plain|binary/i;

function onHeadersReceived(d) {
  if (d.tabId < 0) return;
  const url = sn.streamUrl(d.url, d.frameId);
  const ct = header(d.responseHeaders, "content-type");
  const kindCt = sn.kindFromContentType(ct);
  const known = tabState.findByUrl(d.tabId, url);
  if (!kindCt && !known) {
    // ghi lại phản hồi "có thể là video" mà không nhận — để chẩn đoán trang ngụy trang link
    if (d.type !== "sub_frame" && (d.type === "media" || DIAG_CT.test(ct)) && !sn.shouldSkip(url, { adFilter: false })) {
      noteDiag(d.tabId, "header", url, `không nhận: ${d.type} ${ct || "(không Content-Type)"} ${d.statusCode}`);
    }
    return;
  }
  if (sn.shouldSkip(url, { adFilter: false })) return;
  const ad = isAd(url);
  if (kindCt && !known) noteDiag(d.tabId, "header", url, `lấy: ${kindCt} (${ct})${ad ? " (host quảng cáo — không tự chọn)" : ""}`);

  const size = fullSize(d);
  tabState.whenReady(() => {
    const st = tabState.getTab(d.tabId);
    tabState.addOrTouch(d.tabId, {
      url,
      kind: known?.kind ?? kindCt,
      frameId: d.frameId,
      countActivity: false,      // request đã được đếm ở onSendHeaders
      contentLength: size,
      seenAt: d.timeStamp,
      // link nhận theo Content-Type không có header của request — lấy trang làm Referer
      referer: st?.pageUrl || "",
      ad,
    });
  });
}

function onRequestDone(d) {
  pending.delete(d.requestId);
}

// ================= điều hướng =================

function onCommitted(d) {
  if (d.frameId !== 0 || d.tabId < 0) return;
  if (d.documentLifecycle && d.documentLifecycle !== "active") return;   // prerender, bfcache...
  const q = d.transitionQualifiers || [];
  tabState.whenReady(() => {
    if (q.includes("server_redirect") || q.includes("client_redirect")) tabState.setPageUrl(d.tabId, d.url);
    else { diag.delete(d.tabId); tabState.navigate(d.tabId, d.url, d.timeStamp); }
  });
}

function onHistoryStateUpdated(d) {
  if (d.frameId !== 0 || d.tabId < 0) return;
  tabState.whenReady(() => tabState.setPageUrl(d.tabId, d.url));
}

function onTabUpdated(tabId, change, tab) {
  if (change.title === undefined && change.status === undefined) return;
  tabState.whenReady(() =>
    tabState.setTabInfo(tabId, { title: tab.title, incognito: tab.incognito, url: tab.url }));
}

function onTabRemoved(tabId) {
  diag.delete(tabId);
  tabState.whenReady(() => tabState.removeTab(tabId));
}

/** Đăng ký mọi listener — phải gọi đồng bộ ngay khi worker nạp (yêu cầu của MV3). */
export function registerCapture() {
  chrome.webRequest.onBeforeRequest.addListener(timed(onBeforeRequest), FILTER);
  chrome.webRequest.onSendHeaders.addListener(timed(onSendHeaders), FILTER, ["requestHeaders", "extraHeaders"]);
  chrome.webRequest.onHeadersReceived.addListener(timed(onHeadersReceived), FILTER, ["responseHeaders"]);
  chrome.webRequest.onErrorOccurred.addListener(onRequestDone, FILTER);
  chrome.webRequest.onCompleted.addListener(onRequestDone, FILTER);
  chrome.webNavigation.onCommitted.addListener(onCommitted);
  chrome.webNavigation.onHistoryStateUpdated.addListener(onHistoryStateUpdated);
  chrome.tabs.onUpdated.addListener(onTabUpdated);
  chrome.tabs.onRemoved.addListener(onTabRemoved);
}
