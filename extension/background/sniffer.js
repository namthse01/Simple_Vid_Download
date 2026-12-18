// Nhận diện luồng video trong luồng mạng của trình duyệt — port NGUYÊN logic của
// src/SimpleVidDownload/Services/MediaSniffer.cs (research R2). Hai bản phải sửa cùng nhau,
// và cập nhật tests/extension/fixtures/urls.json.
//
// File thuần: KHÔNG dùng chrome.* để test được bằng Node (node --test tests/extension).

export const HLS = "HLS";
export const DASH = "DASH";
export const MP4 = "MP4";
export const AUDIO = "AUDIO";
export const EMBED = "EMBED";

// Facebook / Instagram phát video theo từng khúc byte: cùng một file nhưng mỗi request kèm
// bytestart=..&byteend=.. khác nhau. Tải đúng link đó thì chỉ được một khúc giữa file.
// Bỏ hai tham số này đi là ra link cả file.
const RANGE_PARAM = /[?&](bytestart|byteend)=\d*/gi;
const RANGE_PARAM_TEST = /[?&](bytestart|byteend)=\d*/i;
const RANGE_START = /[?&]bytestart=(\d+)/i;
const RANGE_END = /[?&]byteend=(\d+)/i;
const RANGE_HEADER = /bytes\s*=\s*(\d*)\s*-\s*(\d*)/i;

/** Link này là một khúc byte của file lớn hơn? */
export const isRangeChunk = (url) => RANGE_PARAM_TEST.test(url || "");

/**
 * Độ dài khúc byte trang xin (end − start + 1); -1 nếu xin cả file.
 * Hiểu cả tham số kiểu Facebook lẫn header chuẩn "Range: bytes=a-b" (bản máy tính chỉ hiểu kiểu đầu).
 */
export function rangeLength(url, rangeHeader) {
  const s = RANGE_START.exec(url || "");
  const e = RANGE_END.exec(url || "");
  if (s && e) {
    const a = Number(s[1]), b = Number(e[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return -1;
    return b >= a ? b - a + 1 : 0;
  }
  const m = RANGE_HEADER.exec(rangeHeader || "");
  if (m && m[1] !== "" && m[2] !== "") {
    const a = Number(m[1]), b = Number(m[2]);
    return b >= a ? b - a + 1 : 0;
  }
  return -1;   // không có range, hoặc "bytes=a-" (xin tới hết file)
}

/**
 * Khúc từ cỡ này trở lên mới coi là "đang phát". Khúc khởi tạo / mục lục chỉ vài trăm byte,
 * và video trang tải sẵn cho lượt kế cũng chỉ bị xin chừng đó.
 */
export const SUBSTANTIAL_BYTES = 16 * 1024;
export const isSubstantial = (len) => len < 0 || len >= SUBSTANTIAL_BYTES;

/** Bỏ bytestart/byteend để link trỏ vào cả file. Link thường thì trả về nguyên. */
export function stripRange(url) {
  if (!url || !RANGE_PARAM_TEST.test(url)) return url;
  let s = url.replace(RANGE_PARAM, "");
  // xoá mất tham số đầu tiên thì dấu "&" kế tiếp phải thành "?"
  if (!s.includes("?") && s.includes("&")) {
    const i = s.indexOf("&");
    s = s.slice(0, i) + "?" + s.slice(i + 1);
  }
  return s;
}

const LONG_NUMBER = /\d{10,}/g;
const B64_SEG = /^[A-Za-z0-9+/]+$/;

/** Giải base64 thành chuỗi byte (mỗi ký tự một byte); hỏng thì null. */
function b64Bytes(b64) {
  try {
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    return atob(padded);
  } catch {
    return null;
  }
}

/**
 * Mọi mã số dài trong địa chỉ trang, kể cả mã giấu trong đoạn base64 (story Facebook:
 * /stories/<bucket>/UzpfSVNDOjQ1...= giải ra "S:_ISC:4549365958631252"). Dùng để
 * nhận ra stream nào là của chính trang đang xem.
 * @returns {Set<string>}
 */
export function idsInPageUrl(pageUrl) {
  const ids = new Set();
  if (!pageUrl) return ids;
  let plain;
  try { plain = decodeURIComponent(pageUrl); } catch { plain = pageUrl; }

  for (const m of plain.matchAll(LONG_NUMBER)) ids.add(m[0]);

  for (const seg of plain.split(/[/?&#]/)) {
    const b64 = seg.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
    if (b64.length < 12 || !B64_SEG.test(b64)) continue;
    const bytes = b64Bytes(b64);
    if (bytes === null) continue;
    // như Encoding.ASCII của C#: byte ≥ 0x80 thành '?' (vẫn là chữ); ký tự điều khiển -> không phải mã
    let text = "";
    let ok = true;
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes.charCodeAt(i);
      if (c >= 0x80) { text += "?"; continue; }
      if (c < 0x20 || c > 0x7e) { ok = false; break; }
      text += bytes[i];
    }
    if (!ok) continue;
    for (const m of text.matchAll(LONG_NUMBER)) ids.add(m[0]);
  }
  return ids;
}

// Facebook mô tả từng stream trong tham số efg = base64 của JSON {"vencode_tag":"..."}:
// "dash_ln_heaac_vbr3_audio" là tiếng, "dash_vp9-basic-gen2_720p" là hình 720p.
const EFG_PARAM = /[?&]efg=([^&#]+)/i;
const HEIGHT_TAG = /(\d{3,4})p\b/;
// "xpv_progressive.FACEBOOK..C3.360.sve_sd" -> 360p
const HEIGHT_DOTTED = /\.(\d{3,4})\./;
// Facebook có HAI kiểu stream: "dash_..." (hình/tiếng tách, phải ghép) và "xpv_progressive..."
// (một file trọn bộ, xin đúng lúc người dùng chuyển tới thẻ đó) — ưu tiên kiểu sau.
const PROGRESSIVE_TAG = /xpv_progressive/i;
const VIDEO_ID_TAG = /"video_id"\s*:\s*"?(\d+)/;
// link trọn bộ không có video_id, thay bằng xpv_asset_id
const ASSET_ID_TAG = /"xpv_asset_id"\s*:\s*"?(\d+)/;
const DUR_TAG = /"duration_s"\s*:\s*(\d+(?:\.\d+)?)/;

/** Nội dung JSON trong tham số efg (rỗng nếu không có / hỏng). */
export function decodeEfg(url) {
  const m = EFG_PARAM.exec(url || "");
  if (!m) return "";
  try {
    const b64 = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
    const bin = b64Bytes(b64);
    if (bin === null) return "";
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return "";
  }
}

/** Stream chỉ có tiếng (Facebook tách hình và tiếng thành hai file DASH riêng). */
export const looksLikeAudio = (url) => decodeEfg(url).toLowerCase().includes("audio");

/** Ghi chú ngắn cho người dùng, ví dụ "720p trọn bộ". Không đoán được thì rỗng. */
export function qualityNote(url) {
  const efg = decodeEfg(url);
  const m = HEIGHT_TAG.exec(efg) || HEIGHT_DOTTED.exec(efg);
  let note = m ? m[1] + "p" : "";
  if (PROGRESSIVE_TAG.test(efg)) note = (note + " trọn bộ").trim();
  return note;
}

/** Link kiểu "trọn bộ": một file có sẵn cả hình và tiếng, không cần ghép. */
export const isProgressive = (url) => PROGRESSIVE_TAG.test(decodeEfg(url));

/** Độ dài video (giây) ghi trong efg; 0 nếu không có. */
export function durationSeconds(url) {
  const m = DUR_TAG.exec(decodeEfg(url));
  return m ? Number(m[1]) : 0;
}

/** Mã video Facebook ghi trong efg — hình và tiếng của cùng một video mang cùng mã. */
export function videoId(url) {
  const efg = decodeEfg(url);
  const m = VIDEO_ID_TAG.exec(efg) || ASSET_ID_TAG.exec(efg);
  return m ? m[1] : "";
}

/** Chiều cao đọc từ ghi chú ("720p" → 720), 0 nếu không có. */
export function noteHeight(note) {
  const m = HEIGHT_TAG.exec(note || "");
  return m ? Number(m[1]) : 0;
}

// Hợp của AdHosts (MediaSniffer.cs — khớp bất kỳ đâu trong URL) và AdHost (AdBlock.cs — khớp tên miền).
const AD_HOSTS_ANYWHERE = /vietadx|doubleclick|googlesyndication|adsystem|adnxs|popads|exoclick|juicyads|trafficjunky/i;
const AD_HOST_DOMAIN = new RegExp(
  "(^|\\.)(" +
  "doubleclick\\.net|googlesyndication\\.com|googleadservices\\.com|adservice\\.google\\.\\w+|" +
  "adnxs\\.com|rubiconproject\\.com|pubmatic\\.com|openx\\.net|criteo\\.(com|net)|" +
  "popads\\.net|popcash\\.net|poptm\\.com|propellerads\\.com|propu\\.sh|" +
  "exoclick\\.com|exosrv\\.com|realsrv\\.com|juicyads\\.com|trafficjunky\\.(net|com)|" +
  "trafficfactory\\.biz|adsterra\\.com|hilltopads\\.net|clickadu\\.com|adcash\\.com|" +
  "ad-maven\\.com|onclickalgo\\.com|onclickperformance\\.com|zeropark\\.com|" +
  "mgid\\.com|taboola\\.com|outbrain\\.com|revcontent\\.com|bidvertiser\\.com|" +
  "adform\\.net|smartadserver\\.com|adroll\\.com|scorecardresearch\\.com|" +
  "vietadx\\.\\w+|admicro\\.vn|adtima\\.vn" +
  ")", "i");

/** Tên miền của URL (chữ thường), rỗng nếu không đọc được. */
export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

/** URL thuộc host quảng cáo / theo dõi. */
export function isAdUrl(url) {
  if (!url) return false;
  if (AD_HOSTS_ANYWHERE.test(url)) return true;
  const h = hostOf(url);
  return h !== "" && AD_HOST_DOMAIN.test(h);
}

const SEGMENT_FILE = /\.(ts|m4s)(\?|#|$)/i;
const SEGMENT_NAME = /(seg|segment|chunk|frag)[-_/]?\d+/i;

/** Trang player trung gian: yt-dlp không đọc được, phải mở bằng trình duyệt mới ra link thật. */
const EMBED_PAGE = /blogger\.com\/video\.g/i;
export const isEmbedPage = (url) => EMBED_PAGE.test(url || "");

/**
 * Bỏ qua: mảnh stream lẻ (.ts/.m4s, seg-N...), /cdn-cgi/ — luôn bỏ;
 * host quảng cáo — chỉ khi bật lọc quảng cáo.
 */
export function shouldSkip(url, { adFilter = true } = {}) {
  if (!url) return true;
  if (url.toLowerCase().includes("/cdn-cgi/")) return true;
  if (SEGMENT_FILE.test(url) || SEGMENT_NAME.test(url)) return true;
  return adFilter && isAdUrl(url);
}

const RX_HLS = /\.m3u8(\?|#|$)/i;
const RX_DASH = /\.mpd(\?|#|$)/i;
const RX_MP4 = /\.(mp4|m4v|webm|mov)(\?|#|$)/i;

/** Đoán loại từ hình dạng URL; null nếu không giống video. */
export function kindFromUrl(url) {
  if (!url) return null;
  if (RX_HLS.test(url)) return HLS;
  if (RX_DASH.test(url)) return DASH;
  if (RX_MP4.test(url)) return MP4;
  if (url.toLowerCase().includes("googlevideo.com/videoplayback")) return MP4;
  if (EMBED_PAGE.test(url)) return EMBED;
  return null;
}

/** Đoán loại từ Content-Type của phản hồi — bắt được cả link không có đuôi file. */
export function kindFromContentType(contentType) {
  if (!contentType) return null;
  const ct = contentType.toLowerCase();
  if (ct.includes("mpegurl")) return HLS;
  if (ct.includes("dash+xml")) return DASH;
  if (ct.startsWith("video/")) return MP4;
  return null;
}

/**
 * Luồng chỉ tải được theo link trang, không tải thẳng được link đã bắt:
 * YouTube (googlevideo.com/videoplayback) — link bị khoá theo phiên phát, tải thẳng chỉ nhận về
 * vài chục byte mã lỗi chứ không phải video. Phải để yt-dlp tải theo link trang.
 */
export function isPageOnlyStream(url) {
  const h = hostOf(url);
  return h === "googlevideo.com" || h.endsWith(".googlevideo.com");
}

/**
 * Link dùng làm khoá của một luồng trong danh sách: stripRange, và gom mọi request YouTube.
 * Trình phát YouTube xin từng khúc bằng một URL khác nhau (rn=1, rn=2…, range=, máy chủ rr1/rr14…,
 * itag hình / itag tiếng), nên một video thành hàng chục dòng. Mà link googlevideo không tải thẳng
 * được — tải theo mã video của trang / iframe — nên mỗi khung (frame) chỉ cần MỘT dòng.
 * Bản máy tính: MediaSniffer.StreamKey (không có frameId: gom cả trang).
 */
export function streamUrl(url, frameId = 0) {
  const s = stripRange(url);
  return isPageOnlyStream(s) ? YT_STREAM + (frameId | 0) : s;
}
const YT_STREAM = "https://googlevideo.com/videoplayback?frame=";

/**
 * Nhận dạng file media từ vài byte đầu (tải thẳng bằng trình duyệt):
 *  "media"    — MP4/MOV (ftyp, moov, mdat, free, wide), WebM/MKV, MPEG-TS, FLV, MP3, OGG;
 *  "fragment" — mảnh DASH rời (moof / styp / sidx): không phát được một mình;
 *  "other"    — không phải media (trang lỗi, mã, JSON...).
 * @param {Uint8Array} b ít nhất 8 byte đầu
 */
export function mediaSignature(b) {
  if (!b || b.length < 4) return "other";
  const box = b.length >= 8 ? String.fromCharCode(b[4], b[5], b[6], b[7]) : "";
  if (["moof", "styp", "sidx"].includes(box)) return "fragment";
  if (["ftyp", "moov", "mdat", "free", "wide", "skip"].includes(box)) return "media";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "media";   // WebM / MKV
  if (b[0] === 0x47) return "media";                                                        // MPEG-TS
  if (b[0] === 0x46 && b[1] === 0x4c && b[2] === 0x56) return "media";                      // FLV
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return "media";                      // MP3 (ID3)
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "media";                              // MP3 / AAC frame
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return "media";     // OGG
  return "other";
}

/** Bỏ số thông báo trình duyệt chèn vào đầu tiêu đề tab, vd "(455) Tên video - YouTube". */
export function cleanPageTitle(title) {
  return (title || "").replace(/^\s*\(\d+\+?\)\s*/, "").trim();
}

/** Bỏ ký tự Windows cấm để dùng tiêu đề trang làm tên file. */
export function safeFileName(title) {
  if (!title || !title.trim()) return "";
  const cleaned = title.replace(/[\\/:*?"<>|%]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > 120 ? cleaned.slice(0, 120).trim() : cleaned;
}
