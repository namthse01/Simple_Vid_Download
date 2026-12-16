// Chạy trong "MAIN world" của trang (và mọi iframe), trước script của trang.
// Mục đích: bắt luồng video mà webRequest không nhận ra vì link bị ngụy trang — nhìn vào NỘI DUNG:
//  - playlist HLS ("#EXTM3U") ở link không đuôi .m3u8 (".txt", ".png", không đuôi...), Content-Type sai;
//  - playlist HLS mã hoá base64 (bắt đầu "I0VYVE0zVQ" = base64 của "#EXTM3U");
//  - manifest DASH ("<MPD") ở link không đuôi .mpd;
//  - link .m3u8 / .mpd / .mp4 nằm trong JSON mà API của trang trả về (player lấy link qua API);
//  - playlist dựng ngay trong trang rồi đưa cho player bằng blob: / data: URL (không có link mạng
//    nào để bắt) → gửi kèm NỘI DUNG playlist.
//
// Không sửa phản hồi, không chặn gì. Báo sang content script (hook-relay.js, world cách ly) qua
// window.postMessage; content script mới được nói chuyện với tiện ích.
(() => {
  if (window.__dcdPageHook) return;
  Object.defineProperty(window, "__dcdPageHook", { value: true });

  const MAX_BYTES = 5_000_000;       // không soi phản hồi lớn hơn (chắc là media, không phải playlist)
  const MAX_JSON = 2_000_000;
  const MAX_INLINE = 2_000_000;      // playlist gửi kèm nội dung tối đa
  const seen = new Set();

  function report(url, kind, text, via = "content") {
    let abs;
    try { abs = new URL(url, location.href).href; } catch { return; }
    const inline = typeof text === "string";
    if (!inline && !/^https?:/i.test(abs)) return;
    if (seen.has(abs) || seen.size > 2000) return;
    seen.add(abs);
    const msg = { __dcd: "stream", url: abs, kind, via };
    if (inline) { msg.text = text.slice(0, MAX_INLINE); msg.base = location.href; }
    window.postMessage(msg, "*");
  }

  // ---------- nhận dạng theo nội dung ----------

  const B64_HLS = "I0VYVE0zVQ";            // base64("#EXTM3U")
  const head = (text) => (typeof text === "string" ? text.replace(/^﻿/, "").trimStart().slice(0, 256) : "");

  /** Loại theo vài trăm ký tự đầu: "HLS" | "DASH" | "HLS64" (base64) | "JSON" | null. */
  function sniffText(text) {
    const h = head(text);
    if (h.startsWith("#EXTM3U")) return "HLS";
    if (h.startsWith(B64_HLS)) return "HLS64";
    if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<MPD[\s>]/i.test(h)) return "DASH";
    if (h.startsWith("{") || h.startsWith("[")) return "JSON";
    return null;
  }

  function sniffBytes(u8) {
    if (!u8 || !u8.length) return null;
    let s = "";
    for (let i = 0; i < Math.min(u8.length, 256); i++) s += String.fromCharCode(u8[i]);
    const k = sniffText(s);
    return k === "JSON" ? null : k;
  }

  /** Link media (.m3u8 / .mpd / .mp4...) trong văn bản JSON — kể cả dạng "https:\/\/..." đã escape. */
  const RX_MEDIA = /https?:(?:\\?\/){2}[^"'\s<>\\]*(?:\\\/[^"'\s<>\\]*)*?\.(m3u8|mpd|mp4|m4v|webm|mov)(?:\?[^"'\s<>]*)?(?=["'\s<>]|$)/gi;
  function scanJson(text) {
    if (typeof text !== "string" || text.length > MAX_JSON) return;
    let n = 0;
    for (const m of text.matchAll(RX_MEDIA)) {
      if (++n > 50) break;
      const url = m[0].replace(/\\\//g, "/").replace(/\\u0026/gi, "&");
      const ext = m[1].toLowerCase();
      report(url, ext === "m3u8" ? "HLS" : ext === "mpd" ? "DASH" : "MP4", undefined, "json");
    }
  }

  function onText(url, text) {
    const k = sniffText(text);
    if (!k) return;
    if (k === "JSON") return scanJson(text);
    if (/^(blob|data):/i.test(url)) {
      // không tải lại được từ ngoài trang → gửi nội dung
      if (k === "HLS") report(url, "HLS", text);
      else if (k === "HLS64") { try { report(url, "HLS", atob(text.trim())); } catch { } }
      return;
    }
    report(url, k === "HLS64" ? "HLS" : k);
  }

  // ---------- XMLHttpRequest (hls.js mặc định dùng XHR) ----------
  const XP = XMLHttpRequest.prototype;
  const origOpen = XP.open;
  const origSend = XP.send;
  XP.open = function (method, url) {
    try { this.__dcdUrl = String(url); } catch { }
    return origOpen.apply(this, arguments);
  };
  XP.send = function () {
    try {
      this.addEventListener("load", function () {
        try {
          const url = this.responseURL || this.__dcdUrl;
          if (!url || seen.has(url)) return;
          const rt = this.responseType;
          if (rt === "" || rt === "text") {
            const text = this.responseText;
            if (text.length < MAX_BYTES) onText(url, text);
          } else if (rt === "json") {
            if (this.response && typeof this.response === "object") scanJson(JSON.stringify(this.response));
          } else if (rt === "arraybuffer" && this.response && this.response.byteLength < MAX_BYTES) {
            const k = sniffBytes(new Uint8Array(this.response, 0, Math.min(256, this.response.byteLength)));
            if (k) onText(url, new TextDecoder().decode(this.response));
          }
        } catch { /* responseText không đọc được với một số kiểu — bỏ qua */ }
      });
    } catch { }
    return origSend.apply(this, arguments);
  };

  // ---------- fetch (shaka, hls.js fetch loader, API của trang...) ----------
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function () {
      const p = origFetch.apply(this, arguments);
      p.then((res) => {
        try {
          if (!res || !res.ok || !res.body) return;
          const url = res.url || "";
          if (url && seen.has(url)) return;
          const len = Number(res.headers.get("content-length") || 0);
          const ct = (res.headers.get("content-type") || "").toLowerCase();
          // chắc chắn không phải playlist / API — khỏi nhân đôi luồng dữ liệu
          if (/^(video|audio|image|font)\/|javascript|ecmascript|css|wasm|html/.test(ct)) return;
          if (ct.includes("json")) {
            if (len <= MAX_JSON) res.clone().text().then(scanJson, () => {});
            return;
          }
          if (len > MAX_BYTES) return;
          const reader = res.clone().body.getReader();
          reader.read().then(({ value }) => {
            reader.cancel().catch(() => {});
            const k = sniffBytes(value && value.subarray(0, 256));
            if (!k) return;
            if (/^(blob|data):/i.test(url) || k === "HLS64") res.clone().text().then((t) => onText(url, t), () => {});
            else report(url, k);
          }).catch(() => {});
        } catch { }
      }, () => {});
      return p;
    };
  }

  // ---------- playlist dựng trong trang: URL.createObjectURL(new Blob(["#EXTM3U..."])) ----------
  const origCreate = URL.createObjectURL;
  if (typeof origCreate === "function") {
    URL.createObjectURL = function (obj) {
      const out = origCreate.apply(this, arguments);
      try {
        // Blob nhỏ dạng chữ; MediaSource (player MSE) thì bỏ qua
        if (obj instanceof Blob && obj.size > 0 && obj.size < MAX_INLINE && !/^(video|audio|image)\//i.test(obj.type)) {
          obj.slice(0, 256).text().then((h) => {
            const k = sniffText(h);
            if (k === "HLS" || k === "HLS64") obj.text().then((t) => onText(out, t), () => {});
          }, () => {});
        }
      } catch { }
      return out;
    };
  }
})();
