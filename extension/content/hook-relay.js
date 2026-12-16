// World cách ly, chạy từ document_start: nhận luồng mà page-hook.js (MAIN world) tìm thấy bằng nội
// dung rồi chuyển cho service worker. Trang có thể tự postMessage giả — không sao: chỉ thêm một dòng
// vào danh sách của chính tab đó, người dùng vẫn là người chọn.
(() => {
  if (window.__dcdRelay) return;
  window.__dcdRelay = true;
  const KINDS = new Set(["HLS", "DASH", "MP4"]);
  const sent = new Set();
  window.addEventListener("message", (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || (d.__dcd !== "stream" && d.__dcd !== "hls") || typeof d.url !== "string" || d.url.length > 4096) return;
    const kind = d.__dcd === "hls" ? "HLS" : d.kind;
    if (!KINDS.has(kind)) return;
    const inline = typeof d.text === "string";
    // playlist gửi kèm nội dung (blob: / data:) — chỉ HLS, tối đa 2 MB
    if (inline && (kind !== "HLS" || d.text.length > 2_000_000 || !d.text.trimStart().startsWith("#EXTM3U"))) return;
    if (!inline && !/^https?:/i.test(d.url)) return;
    if (sent.has(d.url) || sent.size > 500) return;
    sent.add(d.url);
    const msg = { type: "stream.found", url: d.url, kind, via: d.via === "json" || d.via === "dom" ? d.via : "content" };
    if (inline) { msg.text = d.text; msg.base = typeof d.base === "string" ? d.base : location.href; }
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch { /* tiện ích vừa được tải lại */ }
  });
})();
