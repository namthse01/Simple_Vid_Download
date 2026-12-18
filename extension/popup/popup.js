// Popup: danh sách video bắt được trên tab hiện tại, nút Tải xuống, tác vụ của tab.
// Không tự hỏi định kỳ — vẽ lại khi service worker phát ui.changed.

import { t, applyDataT, getLanguage, onLanguageChanged, errorText } from "../shared/loc.js";
import { isFinal, NEEDS_APP_CODES } from "../shared/protocol.js";
import { renderJob, send, QUALITY_KEYS, openInstaller } from "../shared/job-view.js";
import { getSettings, updateSettings, onSettingsChanged } from "../background/settings.js";
import { qrSvg } from "../shared/phone.js";
import { mountPhonePanel } from "../shared/phone-panel.js";

const $ = (id) => document.getElementById(id);
const RECENT_MS = 30 * 60_000;      // tác vụ đã xong của tab còn hiện trong popup 30 phút

let tabId = null;
let tabView = null;
let settings = null;
let tabJobs = [];
let busy = false;
let lastError = null;
let lastErrorPhone = false;  // lỗi vừa rồi là của nút Tải về điện thoại
let appOk = null;          // trang YouTube: máy có ứng dụng DCDownload không (null = chưa hỏi)

// ================= vẽ =================

function streamLine(s) {
  const li = document.createElement("li");
  li.dataset.id = s.id;
  if (s.chosen) li.classList.add("chosen");
  const head = (s.active ? "▶ " : "   ") + "[" + s.kind + (s.note ? " " : "");
  li.append(document.createTextNode(head));
  if (s.note) {
    const n = document.createElement("span");
    n.className = "note";
    n.textContent = s.note.replace("trọn bộ", t("noteFull"));
    li.append(n);
  }
  let tail = "] ";
  if (s.ad) {
    li.classList.add("ad");
    li.append(document.createTextNode("] "));
    const n = document.createElement("span");
    n.className = "note";
    n.textContent = t("popAdNote");
    li.append(n);
    tail = " ";
  }
  if (s.hasPairedAudio) tail += t("popPairAudio") + " ";
  if (s.sizeText) tail += s.sizeText + " ";
  tail += s.host + "  " + s.shortUrl;
  if (!s.supported) {
    // không tải được trong trình duyệt: ghi chú trước URL dài để khỏi bị cắt mất
    li.classList.add("disabled");
    const need = document.createElement("span");
    need.className = "need";
    need.textContent = t(s.why === "errPageOnly" ? "popNoYoutube" : "popNoDash") + " — ";
    tail = s.ad ? " " : "] ";
    li.append(document.createTextNode(tail), need);
    tail = (s.sizeText ? s.sizeText + " " : "") + s.host + "  " + s.shortUrl;
  }
  li.append(document.createTextNode(tail));
  li.title = s.shortUrl;
  li.addEventListener("click", async () => {
    await send({ type: "tab.pick", tabId, streamId: s.id });
    await loadTab();
  });
  return li;
}

function renderStreams() {
  const list = $("streams");
  list.textContent = "";
  const v = tabView;
  if (!v) return;
  if (!v.supportedPage) {
    $("streamsBox").classList.add("hidden");
    return;
  }
  for (const s of v.streams) list.append(streamLine(s));
  $("hint").textContent = v.streams.length ? t("popPlayHint") : t("popEmpty") + " " + t("msgNoLink").split("\n").slice(-1)[0];
  const chosen = list.querySelector("li.chosen");
  if (chosen) chosen.scrollIntoView({ block: "nearest" });
}

function chosenStream() {
  return tabView?.streams.find((s) => s.id === tabView.chosenId) || null;
}

function renderControls() {
  const chosen = chosenStream();
  const btn = $("download");
  btn.textContent = tabView?.live ? t("popLive") : t("popDownload");
  const drm = !!tabView?.drm;
  // trang YouTube: chưa bắt được luồng nào vẫn tải được theo mã video
  const ytOnly = !chosen && !!tabView?.youtubeId;
  const noApp = isYoutubeContext() && appOk === false;
  btn.disabled = busy || drm || noApp || (!ytOnly && (!chosen || !chosen.supported));
  // Tải về điện thoại (spec 002): cần ứng dụng; livestream thì không
  const phoneBtn = $("downloadPhone");
  phoneBtn.disabled = busy || drm || !!tabView?.live || (!ytOnly && (!chosen || !chosen.supported));
  phoneBtn.title = t("downloadToPhoneTip");
  renderPhoneLink(chosen);

  if (drm) showNotice(t("errDrm"), "bad");
  else if (lastError && lastErrorPhone && NEEDS_APP_CODES.includes(lastError)) {
    // không có ứng dụng: link gốc MP4 vẫn mở thẳng trên điện thoại được (cần Internet)
    const actions = [{ key: "getApp", onClick: openInstaller }];
    if (chosen?.phoneLink?.ok) actions.push({ key: "openOnPhone", onClick: () => openOnPhone(chosen), plain: true });
    showNotice(t("phoneNeedsAppBox"), "warn", errorText(lastError), actions);
  }
  else if (noApp) showNotice(t("popYoutubeNeedsApp"), "warn", "", { key: "getApp", onClick: openInstaller });
  else if (lastError) showError(lastError);
  else if (chosen && !chosen.supported) showNotice(t(chosen.why), "warn");
  else if (ytOnly) showNotice(t("popYoutubeReady"), "info");
  else hideNotice();
}

/** Liên kết "Mở trên điện thoại" (spec 002, FR-031): ẩn khi chưa chọn luồng, mờ + lý do khi không mở được. */
function renderPhoneLink(chosen) {
  const a = $("openOnPhone");
  const pl = chosen?.phoneLink;
  a.classList.toggle("hidden", !pl || !!tabView?.drm);
  if (!pl) return;
  a.classList.toggle("off", !pl.ok);
  a.setAttribute("aria-disabled", String(!pl.ok));
  a.title = pl.ok ? "" : t(pl.why);
}

function renderJobs() {
  const box = $("jobs");
  box.textContent = "";
  const now = Date.now();
  const mine = tabJobs.filter((j) => !isFinal(j.state) || now - (j.finishedAt || 0) < RECENT_MS).slice(0, 5);
  $("jobsBox").classList.toggle("hidden", mine.length === 0);
  for (const j of mine) {
    box.append(renderJob(j, {
      send, compact: true, phone: true, onShowQr: showPhonePanel,
      onError: (code) => { lastError = code; lastErrorPhone = true; renderControls(); },
    }));
  }
}

function showNotice(text, kind = "warn", extra = "", action = null) {
  const n = $("notice");
  n.textContent = text;
  if (extra) {
    const p = document.createElement("p");
    p.textContent = extra;
    n.append(p);
  }
  const actions = !action ? [] : Array.isArray(action) ? action : [action];
  if (actions.length) n.append(document.createElement("br"));
  for (const a of actions) {
    const b = document.createElement("button");
    b.className = a.plain ? "small" : "small primary";
    b.textContent = t(a.key);
    b.style.marginTop = "8px";
    b.addEventListener("click", a.onClick);
    n.append(b);
  }
  n.className = "notice" + (kind === "bad" ? " bad" : kind === "info" ? " info" : "");
}

function hideNotice() {
  $("notice").className = "notice hidden";
}

function showError(code) {
  showNotice(errorText(code), "bad");
}

function fillSelects() {
  const q = $("quality");
  const keepQ = q.value || String(settings.quality);
  q.textContent = "";
  QUALITY_KEYS.forEach((key, i) => q.add(new Option(t(key), String(i))));
  q.value = keepQ;
  q.title = t("popQualityTip");
}

function renderAll() {
  applyDataT();
  fillSelects();
  renderStreams();
  renderControls();
  renderJobs();
}

// ================= dữ liệu =================

/** Trang video YouTube, hoặc luồng đang chọn là googlevideo (YouTube nhúng) → cần ứng dụng. */
function isYoutubeContext() {
  if (tabView?.youtubeId) return true;
  return !!chosenStream()?.youtube;
}

async function loadTab() {
  const v = await send({ type: "tab.get", tabId });
  if (!v?.error) tabView = v;
  renderStreams();
  renderControls();
  if (appOk === null && isYoutubeContext()) {
    appOk = false === (await send({ type: "app.status" }))?.ok ? false : true;
    renderControls();
  }
}

async function loadJobs() {
  const r = await send({ type: "jobs.list" });
  tabJobs = (r?.jobs || []).filter((j) => j.tabId === tabId);
  renderJobs();
}

// ================= hành động =================

async function doDownload(toPhone = false) {
  const chosen = chosenStream();
  if (!chosen && !tabView?.youtubeId) return;
  busy = true;
  lastError = null;
  lastErrorPhone = toPhone;
  renderControls();
  const r = await send({
    type: "download.stream", tabId, streamId: chosen?.id || null, quality: Number($("quality").value),
    ...(toPhone ? { toPhone: true } : {}),
  });
  busy = false;
  if (r?.error) lastError = r.error;
  renderControls();
  await loadJobs();
  // ứng dụng chạy ngầm: mã QR hiện ngay trong popup, không mở cửa sổ nào
  if (toPhone && r?.jobId) showPhonePanel({ jobId: r.jobId });
}

let phonePanel = null;

/** Khung mã QR của phiên gửi (tác vụ "Tải về điện thoại" hoặc file vừa "Gửi sang điện thoại"). */
function showPhonePanel(o) {
  closeQr();
  phonePanel?.destroy();
  document.body.classList.add("qr-mode");
  const box = $("phoneBox");
  box.classList.remove("hidden");
  phonePanel = mountPhonePanel(box, { ...o, send, onBack: hidePhonePanel });
}

function hidePhonePanel() {
  phonePanel?.destroy();
  phonePanel = null;
  const box = $("phoneBox");
  box.classList.add("hidden");
  box.textContent = "";
  document.body.classList.remove("qr-mode");
  loadJobs();
}

/** Hỏi worker link gốc (đã dò không Referer / cookie) rồi vẽ mã QR. Link không lưu ở đâu cả. */
async function openOnPhone(stream) {
  if (!stream?.phoneLink?.ok || busy) return;
  busy = true;
  renderControls();
  const r = await send({ type: "phone.link", tabId, streamId: stream.id });
  busy = false;
  if (r?.url) {
    // chuỗi SVG do qrSvg dựng (chỉ có số + toạ độ), không chứa chữ của trang
    $("qr").innerHTML = qrSvg(r.url);
    document.body.classList.add("qr-mode");
    $("qrBox").classList.remove("hidden");
  } else {
    lastError = null;
    renderControls();
    showNotice(t(r?.why || "phNaStream"), "warn");
    return;
  }
  renderControls();
}

function closeQr() {
  $("qrBox").classList.add("hidden");
  $("qr").textContent = "";
  document.body.classList.remove("qr-mode");
}

function openPage(path) {
  chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  window.close();
}

// ================= khởi động =================

async function main() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? null;
  await getLanguage();
  settings = await getSettings();
  renderAll();

  await Promise.all([loadTab(), loadJobs()]);

  $("download").addEventListener("click", () => doDownload(false));
  $("downloadPhone").addEventListener("click", () => doDownload(true));
  $("openOnPhone").addEventListener("click", (e) => { e.preventDefault(); openOnPhone(chosenStream()); });
  $("qrBack").addEventListener("click", closeQr);
  $("openJobs").addEventListener("click", () => openPage("jobs/jobs.html"));
  $("openOptions").addEventListener("click", () => openPage("options/options.html"));
  $("quality").addEventListener("change", () => {
    updateSettings({ quality: Number($("quality").value) });
    renderControls();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "ui.changed") return;
    if (msg.scope === "tab" && msg.tabId === tabId) loadTab();
    else if (msg.scope === "jobs") loadJobs();
  });
  onSettingsChanged((now) => { settings = now; });
  onLanguageChanged(() => renderAll());
}

main();
