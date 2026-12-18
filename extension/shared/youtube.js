// YouTube — nhận mã video từ link trang (test bằng Node: tests/extension/youtube.test.mjs).
//
// Link googlevideo.com mà trang YouTube phát bị khoá theo phiên, và YouTube chặn tải ngay trong
// trình duyệt ("Sign in to confirm you're not a bot"). Nên tiện ích chỉ cần MÃ VIDEO: tác vụ YouTube
// giao cho ứng dụng DCDownload (yt-dlp) qua native messaging (background/app-bridge.js).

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
