// Khung mã QR "Gửi sang điện thoại" (2.3.0) — dùng chung cho popup và trang tác vụ.
//
// Ứng dụng DCDownload chạy NGẦM làm máy chủ trong mạng Wi-Fi (không mở cửa sổ); tiện ích hỏi
// phone.state mỗi giây rồi tự vẽ mã QR + tiến độ. URL (có mã bí mật) chỉ nằm trong biến của khung
// này — không ghi vào chrome.storage, lịch sử hay log (FR-025). Cần vendor/qrcode.js đã nạp.

import { t, errorText } from "./loc.js";
import { qrSvg } from "./phone.js";

const POLL_MS = 1000;

function el(tag, cls = "", text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function button(key, onClick, cls = "small") {
  const b = el("button", cls, t(key));
  b.addEventListener("click", onClick);
  return b;
}

function itemStatus(it) {
  switch (it.state) {
    case "preparing":
      return typeof it.progress === "number"
        ? t("pqPreparingPct", Math.max(0, Math.min(100, Math.round(it.progress * 100))))
        : t("pqPreparing");
    case "converting":
      return typeof it.progress === "number" && it.progress > 0
        ? t("pqConvertingPct", Math.max(0, Math.min(100, Math.round(it.progress * 100))))
        : t("pqConverting");
    case "ready": return it.received ? t("pqReceived") : t("pqReady");
    default: return t("pqFailed");
  }
}

/**
 * Vẽ khung vào `root` và bắt đầu hỏi trạng thái.
 * @param {HTMLElement} root
 * @param {{ jobId?: string, sessionId?: string, send: (msg: Object) => Promise<Object>, onBack: () => void }} o
 *   jobId: tác vụ "Tải về điện thoại" (worker tìm phiên của nó — với YouTube phiên tới sau vài trăm ms)
 * @returns {{ destroy: () => void }}
 */
export function mountPhonePanel(root, { jobId = "", sessionId = "", send, onBack }) {
  root.textContent = "";
  root.classList.add("phone-panel");
  const qr = el("div", "qr");
  const wait = el("p", "muted center", t("pqWaiting"));
  const note = el("p", "muted small-text center", t("pqSameWifi"));
  const warn = el("div", "notice hidden");
  const items = el("div", "pq-items");
  const recv = el("p", "muted small-text center");
  const acts = el("div", "row center pq-actions");
  const btnEnd = button("pqEnd", async () => {
    stop();
    if (sid) await send({ type: "phone.close", sessionId: sid });
    onBack();
  }, "small danger");
  const btnWindow = button("pqOpenWindow", () => sid && send({ type: "phone.window", sessionId: sid }), "small ghost");
  acts.append(button("back", () => { stop(); onBack(); }), btnEnd, btnWindow);
  root.append(el("h3", "center", t("pqTitle")), qr, wait, note, warn, items, recv, acts);

  let sid = sessionId;
  let url = null;
  const rows = new Map();   // key → {row, st, keep, note}: cập nhật tại chỗ, không vẽ lại nút mỗi giây
  let warnKey = "";
  let timer = 0;
  let stopped = false;

  function stop() {
    stopped = true;
    clearTimeout(timer);
  }

  function setWarn(key, action = null) {
    if (key === warnKey) return;   // không vẽ lại mỗi giây (giữ nút bấm được)
    warnKey = key;
    warn.textContent = "";
    warn.classList.toggle("hidden", !key);
    if (!key) return;
    warn.append(el("span", "", t(key)));
    if (action) warn.append(el("br"), action);
  }

  function ended(textKey, code = "") {
    stop();
    qr.textContent = "";
    url = null;
    wait.classList.remove("hidden");
    wait.textContent = t(textKey) + (code ? " — " + errorText(code) : "");
    note.classList.add("hidden");
    btnEnd.disabled = true;
    btnWindow.disabled = true;
    setWarn("");
  }

  function render(r) {
    if (r.sessionId) sid = r.sessionId;
    if (r.url !== url) {
      url = r.url || "";
      // chuỗi SVG do qrSvg dựng (chỉ số + toạ độ), không chứa chữ của trang
      qr.innerHTML = url ? qrSvg(url) : "";
    }
    wait.classList.toggle("hidden", !!url);
    if (!url) wait.textContent = t(r.state === "failed" ? "pqPortFail" : "pqNoNet");

    if (!url) setWarn("pqNoNetHelp", button("pqOpenWindow", () => send({ type: "phone.window", sessionId: sid })));
    else if (r.firewall && r.firewall !== "ok") {
      setWarn("pqFirewall", button("pqFirewallFix", async () => {
        warnKey = "";   // vẽ lại theo kết quả
        await send({ type: "phone.firewall" });
      }, "small primary"));
    } else if (r.network?.isPublic) setWarn("pqPublicNet");
    else setWarn("");

    const seen = new Set();
    for (const it of r.items || []) {
      const k = it.key || it.name || "";
      seen.add(k);
      let v = rows.get(k);
      if (!v) {
        v = { row: el("div", "pq-item"), name: el("span", "pq-name"), st: el("span", "pq-st"), keep: null, note: el("div", "pq-note muted small-text hidden") };
        const head = el("div", "pq-head");
        head.append(v.name, v.st);
        v.row.append(head, v.note);
        if (it.key) {
          // Giữ lại trên máy tính: bản tạm chuyển sang thư mục tải của ứng dụng (không thì xoá khi kết thúc gửi)
          v.keep = button("pqKeep", async () => {
            v.keep.disabled = true;
            const k2 = await send({ type: "phone.keep", sessionId: sid, key: it.key });
            if (k2?.path) {
              v.note.textContent = t("pqKept", k2.path);
              v.note.classList.remove("hidden");
              v.keep.classList.add("hidden");
            } else {
              v.keep.disabled = false;
              if (k2?.error) { v.note.textContent = errorText(k2.error); v.note.classList.remove("hidden"); }
            }
          }, "small ghost pq-keep hidden");
          v.row.append(v.keep);
        }
        rows.set(k, v);
        items.append(v.row);
      }
      v.row.className = "pq-item" + (it.state === "failed" ? " bad" : it.received ? " ok" : "");
      v.name.textContent = it.name || "video";
      v.st.textContent = itemStatus(it);
      if (v.keep) v.keep.classList.toggle("hidden", !it.canKeep);
    }
    for (const [k, v] of rows) if (!seen.has(k)) { v.row.remove(); rows.delete(k); }
    recv.textContent = r.receivers ? t("pqReceivers", r.receivers) : t("pqNoReceivers");
  }

  async function tick() {
    if (stopped) return;
    let r;
    try { r = await send({ type: "phone.state", sessionId: sid, jobId }); } catch (e) { r = { error: "DOWNLOAD_FAILED" }; }
    if (stopped) return;
    if (r?.ended) return ended("pqEnded", r.error || "");
    if (r?.waiting) {
      wait.classList.remove("hidden");
      wait.textContent = t("pqWaiting");
    } else if (r?.error) {
      setWarn("");
      wait.classList.remove("hidden");
      wait.textContent = errorText(r.error);
    } else if (r) {
      render(r);
    }
    timer = setTimeout(tick, POLL_MS);
  }

  tick();
  return { destroy: stop };
}
