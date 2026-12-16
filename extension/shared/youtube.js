// YouTube trong trình duyệt — phần thuần logic (test bằng Node: tests/extension/youtube.test.mjs).
//
// Link googlevideo.com mà trang YouTube phát bị khoá theo phiên (SABR), tải lại không được. Thay vào
// đó bộ máy tải (offscreen/engine.js → runYoutube) hỏi InnerTube API /youtubei/v1/player bằng một
// client ứng dụng (không cần giải chữ ký bằng mã JS của player), lấy link định dạng thật rồi tải hình
// + tiếng và ghép (mp4merge). Client nào hỏng thì thử client sau; client iOS trả playlist HLS.
// YouTube đổi API thường xuyên — hỏng thì sửa CLIENTS ở đây trước.

/** Mã video 11 ký tự từ link trang YouTube (watch, youtu.be, shorts, embed, live, music); "" nếu không phải. */
export function youtubeVideoId(url) {
  let u;
  try { u = new URL(url); } catch { return ""; }
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, "");
  const ok = (id) => (/^[\w-]{11}$/.test(id || "") ? id : "");
  if (host === "youtu.be") return ok(u.pathname.split("/")[1]);
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") return "";
  if (u.pathname === "/watch") return ok(u.searchParams.get("v"));
  const m = /^\/(?:shorts|embed|live|v|e)\/([\w-]{11})(?:[/?#]|$)/.exec(u.pathname);
  return m ? m[1] : "";
}

export const isYoutubePage = (url) => !!youtubeVideoId(url);

/**
 * Client InnerTube, thử theo thứ tự. Không gửi cookie (client ứng dụng không nhận cookie trình duyệt).
 * format: "url" = định dạng có link thẳng; "hls" = chỉ dùng hlsManifestUrl.
 */
export const CLIENTS = [
  {
    key: "android_vr",
    format: "url",
    nameId: 28,
    userAgent: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    client: {
      clientName: "ANDROID_VR", clientVersion: "1.65.10", deviceMake: "Oculus", deviceModel: "Quest 3",
      androidSdkVersion: 32, osName: "Android", osVersion: "12L",
    },
  },
  {
    key: "ios",
    format: "hls",
    nameId: 5,
    userAgent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    client: {
      clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2",
      osName: "iPhone", osVersion: "18.3.2.22D82",
    },
  },
];

/** Thân request /youtubei/v1/player. */
export function playerRequest(client, videoId) {
  return {
    context: { client: { ...client.client, hl: "en", gl: "US", timeZone: "UTC", utcOffsetMinutes: 0 } },
    videoId,
    playbackContext: { contentPlaybackContext: { html5Preference: "HTML5_PREF_WANTS" } },
    contentCheckOk: true,
    racyCheckOk: true,
  };
}

/** Lý do không phát được (playabilityStatus); "" nếu phát được. */
export function unplayableReason(resp) {
  const p = resp?.playabilityStatus;
  if (!p) return "không có playabilityStatus";
  if (p.status === "OK") return "";
  return [p.status, p.reason || p.messages?.join(" ") || ""].filter(Boolean).join(": ");
}

const parseMime = (m) => {
  const [type, rest = ""] = (m || "").split(";");
  const codecs = /codecs="([^"]*)"/.exec(rest)?.[1] || "";
  return { container: type.trim().toLowerCase(), codecs };
};

/** Ưu tiên codec khi cùng độ phân giải: H.264 phát được ở mọi nơi. */
const codecRank = (c) => (/^avc1/i.test(c) ? 3 : /^av01/i.test(c) ? 2 : /^(hev1|hvc1)/i.test(c) ? 1 : 0);

/**
 * Chọn định dạng từ streamingData:
 *  - hình: MP4 adaptive ≤ maxHeight (0 = cao nhất), cùng độ cao thì avc1 > av01, rồi fps, rồi bitrate;
 *  - tiếng: MP4 (m4a), track tiếng mặc định, không phải bản DRC, bitrate cao nhất;
 *  - không có adaptive dùng được → bản progressive (có sẵn tiếng).
 * Chỉ nhận định dạng có `url` (không cần giải chữ ký).
 * @returns {{video: Object|null, audio: Object|null, progressive: Object|null}}
 */
export function pickYoutubeFormats(sd, maxHeight = 0) {
  const usable = (f) => typeof f?.url === "string" && f.url.startsWith("http") && !f.drmFamilies;
  const adaptive = (sd?.adaptiveFormats || []).filter(usable).map((f) => ({ ...f, ...parseMime(f.mimeType) }));
  const videos = adaptive.filter((f) => f.container === "video/mp4" && f.height);
  const audios = adaptive.filter((f) => f.container === "audio/mp4");

  const vScore = (f) => f.height * 1e12 + codecRank(f.codecs) * 1e10 + (f.fps || 0) * 1e7 + (f.bitrate || 0);
  const vs = [...videos].sort((a, b) => vScore(b) - vScore(a));
  const fit = maxHeight ? vs.filter((f) => f.height <= maxHeight) : vs;
  const video = fit[0] || vs[vs.length - 1] || null;

  const aScore = (f) => (f.audioTrack ? (f.audioTrack.audioIsDefault ? 2 : 0) : 1) * 1e9 + (f.isDrc ? 0 : 1e8) + (f.bitrate || 0);
  const audio = [...audios].sort((a, b) => aScore(b) - aScore(a))[0] || null;

  let progressive = null;
  if (!video || !audio) {
    const prog = (sd?.formats || []).filter(usable).map((f) => ({ ...f, ...parseMime(f.mimeType) }))
      .filter((f) => f.container === "video/mp4")
      .sort((a, b) => (b.height || 0) - (a.height || 0));
    progressive = (maxHeight ? prog.find((f) => (f.height || 0) <= maxHeight) : null) || prog[0] || null;
  }
  if (!video || !audio) return { video: null, audio: null, progressive };
  return { video, audio, progressive: null };
}

/** Cỡ một khúc tải từ googlevideo. */
export const YT_CHUNK = 10 << 20;

/**
 * Chia file thành các khúc byte (googlevideo bóp tốc độ / trả 403 nếu tải một mạch cả file lớn).
 * YouTube nhận khoảng byte qua tham số `range` trên URL (như yt-dlp).
 * @returns {{url: string}[]}
 */
export function chunkUrls(url, length, chunk = YT_CHUNK) {
  if (!(length > 0) || !(chunk > 0)) return [{ url }];
  const out = [];
  const sep = url.includes("?") ? "&" : "?";
  for (let start = 0; start < length; start += chunk) {
    out.push({ url: `${url}${sep}range=${start}-${Math.min(length, start + chunk) - 1}` });
  }
  return out;
}
