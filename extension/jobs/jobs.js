// Trang tác vụ: Hàng đợi (tác vụ đang chạy + vừa xong) và Lịch sử, kèm hộp xem log.

import { t, applyDataT, getLanguage, onLanguageChanged, errorText } from "../shared/loc.js";
import { renderJob, stateText, send, openInstaller } from "../shared/job-view.js";
import { mountPhonePanel } from "../shared/phone-panel.js";
import { NEEDS_APP_CODES } from "../shared/protocol.js";

const $ = (id) => document.getElementById(id);
const PAGE = 50;

let jobs = [];
let historyItems = [];
let historyTotal = 0;
let pane = location.hash === "#history" ? "history" : "queue";

// ================= thông báo =================

function notice(text, kind = "bad", extra = "", action = null) {
  const n = $("notice");
  n.textContent = text;
  if (extra) {
    const p = document.createElement("p");
    p.textContent = extra;
    p.style.margin = "4px 0 0";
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
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => { n.className = "notice hidden"; }, 12_000);
}

function onError(code, path = "") {
  if (code === "FILE_GONE") notice(t("msgFileGone", path));
  // Gửi sang điện thoại cần ứng dụng (hoặc bản mới hơn) → nút tải ứng dụng
  else if (NEEDS_APP_CODES.includes(code)) notice(errorText(code), "bad", "", { key: "getApp", onClick: openInstaller });
  else notice(errorText(code));
}

// ================= hàng đợi =================

async function loadQueue() {
  const r = await send({ type: "jobs.list" });
  jobs = r?.jobs || [];
  renderQueue();
}

// ================= mã QR gửi sang điện thoại (2.3.0) =================

let phonePanel = null;

function showPhonePanel(o) {
  phonePanel?.destroy();
  const dlg = $("phoneDialog");
  phonePanel = mountPhonePanel($("phoneBox"), { ...o, send, onBack: () => dlg.close() });
  if (!dlg.open) dlg.showModal();
}

function onPhoneDialogClose() {
  phonePanel?.destroy();
  phonePanel = null;
  $("phoneBox").textContent = "";
}

function renderQueue() {
  const box = $("queue");
  box.textContent = "";
  for (const j of jobs) {
    box.append(renderJob(j, {
      send,
      onLog: openLog,
      phone: true,
      onShowQr: showPhonePanel,
      onError: (code) => onError(code, j.outputPath),
    }));
  }
  $("queueEmpty").classList.toggle("hidden", jobs.length > 0);
}

// ================= lịch sử =================

async function loadHistory(append = false) {
  const r = await send({
    type: "history.query", text: $("search").value, limit: PAGE, offset: append ? historyItems.length : 0,
  });
  historyItems = append ? [...historyItems, ...(r?.items || [])] : (r?.items || []);
  historyTotal = r?.total || 0;
  renderHistory();
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function btn(key, onClick, cls = "small") {
  const b = el("button", cls, t(key));
  b.addEventListener("click", onClick);
  return b;
}

function renderHistory() {
  const box = $("history");
  box.textContent = "";
  const lang = document.documentElement.lang === "en" ? "en-GB" : "vi-VN";
  for (const h of historyItems) {
    const item = el("div", "job hist");
    item.append(el("div", "title", h.title || h.pageUrl || h.jobId));
    const when = new Date(h.finishedAt).toLocaleString(lang);
    let result = stateText(h.result);
    if (h.result === "failed") result = errorText(h.errorCode);
    const meta = el("div", "meta", `${result} · ${hostOf(h.pageUrl)} · ${when}`);
    meta.classList.add(h.result === "done" ? "ok" : h.result === "failed" ? "bad" : "muted");
    item.append(meta);
    // Tải về điện thoại (spec 002): bản tạm đã xoá khi hết phiên, hoặc đã giữ lại
    if (h.phoneSessionId && (h.phoneCleaned || h.phoneKept)) {
      item.append(el("div", "meta phone", "📱 " + t(h.phoneKept ? "phoneKept" : "phoneSentDeleted")));
    }

    const act = el("div", "actions");
    // tác vụ điện thoại gửi thẳng vào thư mục tạm của ứng dụng (không có downloadId): không có file để mở
    const phoneOnly = h.phoneTemp && h.downloadId == null && h.engine !== "app";
    if (h.result === "done" && !(h.phoneCleaned && !h.phoneKept) && !phoneOnly) {
      const open = async (msg) => {
        const r = await send(msg);
        if (r?.error) onError(r.error, h.outputPath);
      };
      act.append(btn("openVideo", () => open({ type: "file.open", jobId: h.jobId }), "small primary"));
      act.append(btn("jobReveal", () => open({ type: "file.reveal", jobId: h.jobId })));
      act.append(btn("sendToPhone", async () => {
        const r = await send({ type: "phone.send", jobId: h.jobId });
        if (r?.error) onError(r.error, h.outputPath);
        else showPhonePanel({ sessionId: r?.sessionId || "" });
      }));
    }
    if (/^https?:/i.test(h.pageUrl || "")) act.append(btn("historyRedo", () => redo(h)));
    act.append(btn("historyRemove", async () => {
      await send({ type: "history.remove", jobIds: [h.jobId] });
      loadHistory();
    }, "small ghost"));
    item.append(act);
    box.append(item);
  }
  $("historyEmpty").classList.toggle("hidden", historyItems.length > 0);
  $("historyMore").classList.toggle("hidden", historyItems.length >= historyTotal);
}

/**
 * Tải lại: link luồng cũ thường đã hết hạn, nên mở lại trang — người dùng bấm phát rồi tải
 * từ popup / nút nổi trên video.
 */
function redo(h) {
  chrome.tabs.create({ url: h.pageUrl });
  notice(t("historyRedoHint"), "info");
}

// ================= log =================

let logJob = null;
let logLines = [];
let logNext = 0;
let logTotal = 0;

async function openLog(snap) {
  logJob = snap;
  logLines = [];
  logNext = 0;
  $("logTitle").textContent = snap.title || snap.url || snap.jobId;
  $("logText").textContent = "";
  $("logDialog").showModal();
  await loadLogPage();
}

async function loadLogPage() {
  const r = await send({ type: "job.log", jobId: logJob.jobId, fromLine: logNext });
  if (r?.error) {
    $("logText").textContent = errorText(r.error);
    return;
  }
  logLines.push(...(r.lines || []));
  logNext = r.nextLine ?? logLines.length;
  logTotal = r.total ?? logLines.length;
  $("logText").textContent = logLines.length ? logLines.join("\n") : t("logEmpty");
  $("logInfo").textContent = logTotal ? `${logLines.length} / ${logTotal}` : "";
  $("logMore").classList.toggle("hidden", logNext >= logTotal);
}

/** Copy / Lưu luôn lấy TOÀN BỘ log (tải nốt các trang còn lại). */
async function fullLog() {
  while (logNext < logTotal) {
    const before = logNext;
    await loadLogPage();
    if (logNext <= before) break;
  }
  return logLines.join("\r\n");
}

async function copyLog() {
  await navigator.clipboard.writeText(await fullLog());
  $("logInfo").textContent = t("logCopied");
}

async function saveLog() {
  const text = await fullLog();
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  try {
    await chrome.downloads.download({ url, filename: `DCDownload/log-${logJob.jobId}.txt`, saveAs: true });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

// ================= khung =================

function showPane(which) {
  pane = which;
  $("queuePane").classList.toggle("hidden", which !== "queue");
  $("historyPane").classList.toggle("hidden", which !== "history");
  $("tabQueue").classList.toggle("active", which === "queue");
  $("tabHistory").classList.toggle("active", which === "history");
  history.replaceState(null, "", which === "history" ? "#history" : "#");
  if (which === "history") loadHistory(); else loadQueue();
}

function renderAll() {
  applyDataT();
  document.title = t("jobsTitle");
  renderQueue();
  renderHistory();
}

async function main() {
  await getLanguage();
  renderAll();
  showPane(pane);

  $("phoneDialog").addEventListener("close", onPhoneDialogClose);
  $("tabQueue").addEventListener("click", () => showPane("queue"));
  $("tabHistory").addEventListener("click", () => showPane("history"));
  let searchTimer = 0;
  $("search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadHistory(), 200);
  });
  $("clearHistory").addEventListener("click", async () => {
    await send({ type: "history.clear" });
    loadHistory();
  });
  $("historyMore").addEventListener("click", () => loadHistory(true));
  $("logMore").addEventListener("click", loadLogPage);
  $("logCopy").addEventListener("click", copyLog);
  $("logSave").addEventListener("click", saveLog);
  $("logClose").addEventListener("click", () => $("logDialog").close());

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "ui.changed") return;
    if (msg.scope === "jobs") loadQueue();
    if (msg.scope === "history" && pane === "history") loadHistory();
  });
  onLanguageChanged(() => renderAll());
}

main();
