// Popup: danh sách video bắt được trên tab hiện tại, nút Tải xuống, tác vụ của tab.
// Không tự hỏi định kỳ — vẽ lại khi service worker phát ui.changed.

import { t, applyDataT, getLanguage, onLanguageChanged, errorText } from "../shared/loc.js";
import { isFinal } from "../shared/protocol.js";
import { renderJob, send, QUALITY_KEYS, openInstaller } from "../shared/job-view.js";
import { getSettings, updateSettings, onSettingsChanged } from "../background/settings.js";

const $ = (id) => document.getElementById(id);
const RECENT_MS = 30 * 60_000;      // tác vụ đã xong của tab còn hiện trong popup 30 phút

let tabId = null;
let tabView = null;
let settings = null;
let tabJobs = [];
let busy = false;
let lastError = null;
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

  if (drm) showNotice(t("errDrm"), "bad");
  else if (noApp) showNotice(t("popYoutubeNeedsApp"), "warn", "", { key: "getApp", onClick: openInstaller });
  else if (lastError) showError(lastError);
  else if (chosen && !chosen.supported) showNotice(t(chosen.why), "warn");
  else if (ytOnly) showNotice(t("popYoutubeReady"), "info");
  else hideNotice();
}

function renderJobs() {
  const box = $("jobs");
  box.textContent = "";
  const now = Date.now();
  const mine = tabJobs.filter((j) => !isFinal(j.state) || now - (j.finishedAt || 0) < RECENT_MS).slice(0, 5);
  $("jobsBox").classList.toggle("hidden", mine.length === 0);
  for (const j of mine) {
    box.append(renderJob(j, { send, compact: true, onError: (code) => { lastError = code; renderControls(); } }));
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
  if (action) {
    const b = document.createElement("button");
    b.className = "small primary";
    b.textContent = t(action.key);
    b.style.marginTop = "8px";
    b.addEventListener("click", action.onClick);
    n.append(document.createElement("br"), b);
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
  const host = chosenStream()?.host || "";
  return host === "googlevideo.com" || host.endsWith(".googlevideo.com");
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

async function doDownload() {
  const chosen = chosenStream();
  if (!chosen && !tabView?.youtubeId) return;
  busy = true;
  lastError = null;
  renderControls();
  const r = await send({
    type: "download.stream", tabId, streamId: chosen?.id || null, quality: Number($("quality").value),
  });
  busy = false;
  if (r?.error) lastError = r.error;
  renderControls();
  await loadJobs();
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

  $("download").addEventListener("click", doDownload);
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
