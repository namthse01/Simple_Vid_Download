// Đọc playlist HLS (RFC 8216) — thuần, không dùng chrome.* / DOM, để test bằng Node.
//
//  - master playlist: danh sách chất lượng (#EXT-X-STREAM-INF) + rendition tiếng riêng (#EXT-X-MEDIA);
//  - media playlist: danh sách mảnh, khoá AES-128 (#EXT-X-KEY), init fMP4 (#EXT-X-MAP),
//    byte-range (#EXT-X-BYTERANGE), live hay đã hết (#EXT-X-ENDLIST).

export const MAGIC = "#EXTM3U";

export function resolveUrl(url, base) {
  try { return new URL(url, base).href; } catch { return url; }
}

/** Danh sách thuộc tính kiểu A=1,B="x,y",C=0x1F → object. */
export function parseAttributes(s) {
  const out = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let m;
  while ((m = re.exec(s || ""))) out[m[1]] = m[3] !== undefined ? m[3] : m[2];
  return out;
}

const lines = (text) => (text || "").replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export const isPlaylist = (text) => (text || "").replace(/^﻿/, "").trimStart().startsWith(MAGIC);
export const isMaster = (text) => /#EXT-X-STREAM-INF/i.test(text || "");

/**
 * @returns {{variants: Array<{url, bandwidth, width, height, codecs, audio, frameRate}>,
 *            audio: Array<{groupId, name, language, isDefault, url}>}}
 */
export function parseMaster(text, baseUrl) {
  const variants = [];
  const audio = [];
  const ls = lines(text);
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (l.startsWith("#EXT-X-STREAM-INF:")) {
      const a = parseAttributes(l.slice(18));
      let j = i + 1;
      while (j < ls.length && ls[j].startsWith("#")) j++;
      if (j >= ls.length) break;
      const [w, h] = (a.RESOLUTION || "").split("x").map(Number);
      variants.push({
        url: resolveUrl(ls[j], baseUrl),
        bandwidth: Number(a["AVERAGE-BANDWIDTH"] || a.BANDWIDTH || 0),
        width: w || 0,
        height: h || 0,
        codecs: a.CODECS || "",
        audio: a.AUDIO || "",
        frameRate: Number(a["FRAME-RATE"] || 0),
      });
      i = j;
    } else if (l.startsWith("#EXT-X-MEDIA:")) {
      const a = parseAttributes(l.slice(13));
      if ((a.TYPE || "").toUpperCase() !== "AUDIO") continue;
      audio.push({
        groupId: a["GROUP-ID"] || "",
        name: a.NAME || "",
        language: a.LANGUAGE || "",
        isDefault: (a.DEFAULT || "").toUpperCase() === "YES",
        url: a.URI ? resolveUrl(a.URI, baseUrl) : "",
      });
    }
  }
  return { variants, audio };
}

/**
 * Chuỗi CODECS (HLS / DASH) mà điện thoại nào cũng phát: hình H.264 (avc1/avc3), tiếng AAC (mp4a.40.*)
 * hoặc MP3 (mp4a.69 / mp4a.6B). Rỗng = không biết → coi như được.
 */
export function phoneCodecs(codecs) {
  if (!codecs) return true;
  return codecs.split(",").map((c) => c.trim()).filter(Boolean)
    .every((c) => /^(avc[13](\.|$)|mp4a\.40(\.|$)|mp4a\.(69|6b)$)/i.test(c));
}

/**
 * Chọn chất lượng: cao nhất mà không vượt maxHeight (0 = không giới hạn). Không có bản nào đủ thấp
 * thì lấy bản thấp nhất. Bản không ghi độ phân giải xếp theo bitrate.
 */
export function pickVariant(variants, maxHeight = 0, { compat = false } = {}) {
  if (!variants?.length) return null;
  // tải cho điện thoại: có bản H.264 + AAC thì chỉ xét các bản đó (HEVC / AV1 / Opus nhiều máy không phát)
  if (compat && variants.some((v) => phoneCodecs(v.codecs))) variants = variants.filter((v) => phoneCodecs(v.codecs));
  const score = (v) => v.height * 1e9 + v.bandwidth;
  const sorted = [...variants].sort((a, b) => score(b) - score(a));
  if (!maxHeight) return sorted[0];
  const fit = sorted.filter((v) => !v.height || v.height <= maxHeight);
  return fit[0] || sorted[sorted.length - 1];
}

/** Rendition tiếng cho variant (chỉ khi tiếng nằm ở playlist riêng). */
export function pickAudio(master, variant) {
  if (!variant?.audio) return null;
  const group = master.audio.filter((a) => a.groupId === variant.audio && a.url);
  if (!group.length) return null;
  return group.find((a) => a.isDefault) || group[0];
}

/** IV mặc định của AES-128 = số thứ tự mảnh, 16 byte big-endian. */
export function ivFor(seq) {
  const iv = new Uint8Array(16);
  let n = BigInt(seq);
  for (let i = 15; i >= 0 && n > 0n; i--) { iv[i] = Number(n & 0xffn); n >>= 8n; }
  return iv;
}

/** "0x0123..." → Uint8Array(16). */
export function hexToBytes(hex) {
  const h = (hex || "").replace(/^0x/i, "").padStart(32, "0");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

function parseByteRange(s, lastEnd) {
  const [len, off] = s.split("@");
  const length = Number(len);
  const offset = off !== undefined ? Number(off) : lastEnd;
  return { offset, length };
}

/**
 * @returns {{segments: Array<{url, duration, seq, byteRange: {offset,length}|null,
 *            key: {method, url, iv: Uint8Array|null}|null, map: {url, byteRange}|null, discontinuity: boolean}>,
 *            targetDuration: number, mediaSequence: number, endList: boolean, totalDuration: number,
 *            unsupportedKey: string}}
 *   unsupportedKey: tên phương thức mã hoá không giải được (SAMPLE-AES, DRM...) — rỗng nếu ổn.
 */
export function parseMedia(text, baseUrl) {
  const segments = [];
  let targetDuration = 0, mediaSequence = 0, endList = false, unsupportedKey = "";
  let key = null, map = null, duration = 0, byteRange = null, discontinuity = false;
  const lastEnd = new Map();   // url -> offset kết thúc của byte-range trước (cho BYTERANGE không có @)
  let seq = null;

  for (const l of lines(text)) {
    if (l.startsWith("#EXT-X-TARGETDURATION:")) targetDuration = Number(l.slice(22)) || 0;
    else if (l.startsWith("#EXT-X-MEDIA-SEQUENCE:")) mediaSequence = Number(l.slice(22)) || 0;
    else if (l.startsWith("#EXT-X-ENDLIST")) endList = true;
    else if (l.startsWith("#EXT-X-PLAYLIST-TYPE:VOD")) endList = endList || false;
    else if (l.startsWith("#EXTINF:")) duration = parseFloat(l.slice(8)) || 0;
    else if (l.startsWith("#EXT-X-DISCONTINUITY") && !l.startsWith("#EXT-X-DISCONTINUITY-SEQUENCE")) discontinuity = true;
    else if (l.startsWith("#EXT-X-BYTERANGE:")) byteRange = l.slice(17);
    else if (l.startsWith("#EXT-X-KEY:")) {
      const a = parseAttributes(l.slice(11));
      const method = (a.METHOD || "NONE").toUpperCase();
      if (method === "NONE") key = null;
      else if (method === "AES-128") key = { method, url: resolveUrl(a.URI || "", baseUrl), iv: a.IV ? hexToBytes(a.IV) : null };
      else { unsupportedKey = method; key = { method, url: a.URI ? resolveUrl(a.URI, baseUrl) : "", iv: null }; }
    } else if (l.startsWith("#EXT-X-MAP:")) {
      const a = parseAttributes(l.slice(11));
      const url = resolveUrl(a.URI || "", baseUrl);
      map = { url, byteRange: a.BYTERANGE ? parseByteRange(a.BYTERANGE, 0) : null };
    } else if (!l.startsWith("#")) {
      if (seq === null) seq = mediaSequence;
      const url = resolveUrl(l, baseUrl);
      let br = null;
      if (byteRange) {
        br = parseByteRange(byteRange, lastEnd.get(url) || 0);
        lastEnd.set(url, br.offset + br.length);
      }
      segments.push({ url, duration, seq, byteRange: br, key, map, discontinuity });
      seq++;
      duration = 0; byteRange = null; discontinuity = false;
    }
  }
  const totalDuration = segments.reduce((s, x) => s + x.duration, 0);
  return { segments, targetDuration, mediaSequence, endList, totalDuration, unsupportedKey };
}

/** Mảnh là MPEG-TS (cần chuyển sang MP4) hay fMP4 (ghép thẳng)? */
export function segmentsAreFmp4(media) {
  if (media.segments.some((s) => s.map)) return true;
  const first = media.segments[0]?.url || "";
  return /\.(m4s|mp4|m4v|m4a|cmfv|cmfa)(\?|#|$)/i.test(first);
}

/**
 * Playlist bị ngụy trang bằng base64 ("I0VYVE0zVQ..." = base64 của "#EXTM3U") → giải ra chữ.
 * Không phải thì trả nguyên văn.
 * @param {string} text
 */
export function decodePlaylist(text) {
  const t = (text || "").replace(/^﻿/, "").trim();
  if (isPlaylist(t) || !t.startsWith("I0VYVE0zVQ")) return text;
  try {
    const bin = atob(t.replace(/\s+/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const out = new TextDecoder().decode(bytes);
    return isPlaylist(out) ? out : text;
  } catch {
    return text;
  }
}

const TS_PACKET = 188;

/**
 * Vị trí gói MPEG-TS đầu tiên. Nhiều trang gắn phần đầu giả (ảnh PNG / JPEG / GIF...) trước mỗi
 * mảnh .ts để ngụy trang thành file ảnh — mux.js không đọc được, phải bỏ phần đó.
 * Gói TS bắt đầu bằng 0x47 và cứ 188 byte lại có 0x47; đòi khớp liên tiếp vài gói cho chắc.
 * @param {Uint8Array} u8
 * @returns {number} 0 nếu đã đúng, -1 nếu không tìm thấy
 */
export function tsStart(u8) {
  if (!u8 || u8.length < TS_PACKET) return -1;
  const need = Math.min(4, Math.floor(u8.length / TS_PACKET));
  const limit = Math.min(u8.length - TS_PACKET * (need - 1), 64 * 1024);
  for (let i = 0; i < limit; i++) {
    if (u8[i] !== 0x47) continue;
    let ok = true;
    for (let k = 1; k < need; k++) if (u8[i + k * TS_PACKET] !== 0x47) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

/** Bỏ phần đầu giả trước dữ liệu MPEG-TS (nếu có). */
export function stripTsPrefix(u8) {
  const at = tsStart(u8);
  return at > 0 ? u8.subarray(at) : u8;
}
