// Mở video trên điện thoại bằng mã QR chứa link gốc (FR-031) — thuần, test bằng Node:
// tests/extension/phone.test.mjs.
//
// Điện thoại mở link gốc qua Internet, KHÔNG có Referer / cookie của trang. Nên chỉ cho phép link MP4
// đơn tự đứng được; còn lại trả lý do (khoá loc.js) để popup làm mờ nút kèm tooltip.
// Phần dò mạng (401/403 → phNaAuth) nằm ở service worker (route phone.link).

const MAX_URL = 1800;     // mã QR mức M chứa thoải mái, máy quét điện thoại vẫn đọc nhanh
const YOUTUBE_HOSTS = /(^|\.)(googlevideo\.com|youtube\.com)$/i;

/**
 * Link này mở thẳng trên điện thoại được không (chưa dò mạng).
 * @param {{ url: string, kind: string, hasPairedAudio?: boolean, inline?: boolean, ad?: boolean }} stream
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function phoneLinkCheck(stream) {
  const s = stream || {};
  if (s.kind !== "MP4") return { ok: false, why: "phNaStream" };
  if (s.hasPairedAudio) return { ok: false, why: "phNaSplit" };
  if (s.inline) return { ok: false, why: "phNaInline" };
  if (s.ad) return { ok: false, why: "phNaAd" };
  let u;
  try { u = new URL(s.url); } catch { return { ok: false, why: "phNaStream" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, why: "phNaInline" };
  if (YOUTUBE_HOSTS.test(u.hostname)) return { ok: false, why: "phNaYoutube" };
  if (s.url.length > MAX_URL) return { ok: false, why: "phNaLong" };
  return { ok: true };
}

/**
 * Mã QR dạng chuỗi <svg> vuông: ô đen vẽ bằng MỘT <path> (nhẹ, nét khi phóng to).
 * Cần vendor/qrcode.js đã nạp (global `qrcode`).
 * @param {string} text
 * @param {{ size?: number, margin?: number }} [opts] size = cạnh tính bằng px, margin = số ô viền trắng
 */
export function qrSvg(text, { size = 220, margin = 4 } = {}) {
  const qrcode = globalThis.qrcode;
  if (typeof qrcode !== "function") throw new Error("vendor/qrcode.js chưa được nạp");
  qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
  const qr = qrcode(0, "M");
  qr.addData(String(text), "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const full = n + margin * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      // gộp các ô đen liền nhau trên một hàng thành một hình chữ nhật
      let w = 1;
      while (c + w < n && qr.isDark(r, c + w)) w++;
      d += `M${c + margin} ${r + margin}h${w}v1h-${w}z`;
      c += w - 1;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges">`
    + `<rect width="${full}" height="${full}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}
