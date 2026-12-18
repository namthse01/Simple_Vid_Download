// Đọc manifest DASH (.mpd) — thuần JS, không dùng DOMParser (service worker và Node không có),
// test bằng Node (tests/extension/dash.test.mjs).
//
// Hỗ trợ: MPD tĩnh (VOD), SegmentTemplate ($Number$ / $Time$ + SegmentTimeline), SegmentList,
// SegmentBase / chỉ có BaseURL (cả file một lần). Chỉ container MP4 (fMP4) — WebM không ghép được.
// Không hỗ trợ: MPD động (live), luồng có ContentProtection (DRM — không phá khoá).

import { resolveUrl, phoneCodecs } from "./hls.js";

// ================= XML tối giản =================

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e] ?? m;
});
const local = (name) => name.slice(name.indexOf(":") + 1);

/**
 * XML → cây {name, attrs, children, text}. Tên thẻ / thuộc tính bỏ tiền tố namespace (cenc:pssh → pssh).
 * @param {string} xml
 */
export function parseXml(xml) {
  const root = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const rx = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gi;
  let m;
  while ((m = rx.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const node = { name: local(m[3]), attrs: {}, children: [], text: "" };
      for (const a of m[4].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[local(a[1])] = decode(a[2] ?? a[3]);
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined && stack.length > 1) top.text += decode(m[6]);
  }
  return root;
}

const kids = (node, name) => (node?.children || []).filter((c) => c.name === name);
const kid = (node, name) => (node?.children || []).find((c) => c.name === name) || null;

// ================= thời gian / khoảng byte =================

/** "PT1H2M3.5S" / "P1DT2H" → giây; không đọc được → 0. */
export function isoDuration(s) {
  const m = /^P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec((s || "").trim());
  if (!m) return 0;
  const [, y, mo, d, h, mi, sec] = m.map((x) => Number(x || 0));
  return y * 31536000 + mo * 2592000 + d * 86400 + h * 3600 + mi * 60 + sec;
}

/** "100-199" → {offset: 100, length: 100}; null nếu không có. */
export function byteRange(s) {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(s || "");
  return m ? { offset: Number(m[1]), length: Number(m[2]) - Number(m[1]) + 1 } : null;
}

/** Thay $RepresentationID$, $Number%05d$, $Time$, $Bandwidth$, $$ trong mẫu SegmentTemplate. */
export function fillTemplate(tpl, vars) {
  return tpl.replace(/\$(RepresentationID|Number|Time|Bandwidth|SubNumber)?(%0(\d+)d)?\$/g, (all, name, _f, width) => {
    if (!name) return "$";
    const v = vars[name];
    if (v === undefined) return all;
    const s = String(v);
    return width ? s.padStart(Number(width), "0") : s;
  });
}

// ================= MPD =================

/** Gộp thuộc tính SegmentTemplate / SegmentBase từ Period → AdaptationSet → Representation (cấp dưới thắng). */
function inherit(levels, name) {
  let merged = null;
  for (const lvl of levels) {
    const n = kid(lvl, name);
    if (!n) continue;
    merged = merged
      ? { ...n, attrs: { ...merged.attrs, ...n.attrs }, children: n.children.length ? n.children : merged.children }
      : n;
  }
  return merged;
}

function baseOf(levels, mpdUrl) {
  let base = mpdUrl;
  for (const lvl of levels) {
    const b = kid(lvl, "BaseURL");
    if (b && b.text.trim()) base = resolveUrl(b.text.trim(), base);
  }
  return base;
}

/**
 * Danh sách mảnh của một Representation.
 * @returns {{init: {url: string, byteRange: Object|null}|null, segments: {url: string, byteRange: Object|null}[]}}
 */
function segmentsOf(levels, base, rep, periodSec) {
  const vars = { RepresentationID: rep.attrs.id || "", Bandwidth: rep.attrs.bandwidth || "" };

  const tpl = inherit(levels, "SegmentTemplate");
  if (tpl) {
    const a = tpl.attrs;
    const timescale = Number(a.timescale || 1);
    const startNumber = Number(a.startNumber ?? 1);
    const init = a.initialization ? { url: resolveUrl(fillTemplate(a.initialization, vars), base), byteRange: null } : null;
    const segments = [];
    const timeline = kid(tpl, "SegmentTimeline");
    if (timeline && a.media) {
      let time = 0;
      let number = startNumber;
      const ss = kids(timeline, "S");
      const end = periodSec > 0 ? periodSec * timescale + Number(a.presentationTimeOffset || 0) : Infinity;
      ss.forEach((s, i) => {
        if (s.attrs.t !== undefined) time = Number(s.attrs.t);
        const d = Number(s.attrs.d || 0);
        let r = Number(s.attrs.r || 0);
        if (r < 0) {
          // lặp tới mảnh S kế tiếp, hoặc tới hết Period
          const next = ss[i + 1]?.attrs.t;
          const until = next !== undefined ? Number(next) : end;
          r = d > 0 && Number.isFinite(until) ? Math.max(0, Math.ceil((until - time) / d) - 1) : 0;
        }
        for (let k = 0; k <= r && d > 0; k++) {
          segments.push({ url: resolveUrl(fillTemplate(a.media, { ...vars, Number: number, Time: time }), base), byteRange: null, duration: d / timescale });
          time += d;
          number++;
        }
      });
    } else if (a.media && a.duration) {
      const dur = Number(a.duration) / timescale;
      const count = periodSec > 0 && dur > 0 ? Math.ceil(periodSec / dur - 1e-9) : 0;
      for (let k = 0; k < count; k++) {
        segments.push({ url: resolveUrl(fillTemplate(a.media, { ...vars, Number: startNumber + k, Time: Math.round(k * dur * timescale) }), base), byteRange: null, duration: dur });
      }
    }
    return { init, segments };
  }

  const list = inherit(levels, "SegmentList");
  if (list) {
    const ini = kid(list, "Initialization");
    const init = ini ? { url: resolveUrl(ini.attrs.sourceURL || "", base), byteRange: byteRange(ini.attrs.range) } : null;
    const segments = kids(list, "SegmentURL").map((s) => ({
      url: resolveUrl(s.attrs.media || "", base),
      byteRange: byteRange(s.attrs.mediaRange),
    }));
    return { init, segments };
  }

  // SegmentBase hoặc chỉ có BaseURL: cả file (đã gồm init + sidx + các mảnh)
  return { init: null, segments: [{ url: base, byteRange: null }] };
}

/**
 * @param {string} text nội dung .mpd
 * @param {string} mpdUrl địa chỉ .mpd (để giải BaseURL tương đối)
 * @returns {{live: boolean, duration: number, videos: Rep[], audios: Rep[], drm: boolean}}
 *   Rep = {id, bandwidth, width, height, codecs, mimeType, lang, isDefault, muxed, protected, init, segments}
 */
export function parseMpd(text, mpdUrl) {
  const mpd = kid(parseXml(text || ""), "MPD");
  if (!mpd) throw new Error("không phải MPD");
  const live = (mpd.attrs.type || "static").toLowerCase() === "dynamic";
  const total = isoDuration(mpd.attrs.mediaPresentationDuration);

  // nhiều Period (thường là quảng cáo chèn giữa): lấy Period dài nhất
  const periods = kids(mpd, "Period").map((p, i, all) => {
    let sec = isoDuration(p.attrs.duration);
    if (!sec) {
      const start = isoDuration(p.attrs.start);
      const nextStart = all[i + 1] ? isoDuration(all[i + 1].attrs.start) : 0;
      sec = nextStart > start ? nextStart - start : Math.max(0, total - start);
    }
    return { node: p, sec };
  });
  const period = periods.sort((a, b) => b.sec - a.sec)[0];
  const videos = [], audios = [];
  let drm = false;
  if (!period) return { live, duration: total, videos, audios, drm };

  for (const set of kids(period.node, "AdaptationSet")) {
    const setProtected = kids(set, "ContentProtection").length > 0;
    const role = kids(set, "Role").map((r) => r.attrs.value).join(",");
    for (const rep of kids(set, "Representation")) {
      const levels = [mpd, period.node, set, rep];
      const mimeType = (rep.attrs.mimeType || set.attrs.mimeType || "").toLowerCase();
      const codecs = rep.attrs.codecs || set.attrs.codecs || "";
      const contentType = (set.attrs.contentType || mimeType.split("/")[0] || "").toLowerCase();
      const isProtected = setProtected || kids(rep, "ContentProtection").length > 0;
      if (isProtected) drm = true;
      const base = baseOf(levels, mpdUrl);
      const entry = {
        id: rep.attrs.id || "",
        bandwidth: Number(rep.attrs.bandwidth || 0),
        width: Number(rep.attrs.width || set.attrs.width || 0),
        height: Number(rep.attrs.height || set.attrs.height || 0),
        codecs,
        mimeType,
        lang: set.attrs.lang || "",
        isDefault: /main/i.test(role),
        muxed: /avc|hev|hvc|av01|vp0?9/i.test(codecs) && /mp4a|ac-3|ec-3|opus/i.test(codecs),
        protected: isProtected,
        ...segmentsOf(levels, base, rep, period.sec),
      };
      if (contentType === "video" || (!contentType && entry.height)) videos.push(entry);
      else if (contentType === "audio") audios.push(entry);
    }
  }
  return { live, duration: period.sec || total, videos, audios, drm };
}

const isMp4 = (r) => !r.mimeType || r.mimeType.endsWith("/mp4");

/**
 * Chọn bản hình (≤ maxHeight, cao nhất; 0 = cao nhất có) và bản tiếng (mặc định / bitrate cao nhất).
 * Chỉ lấy bản MP4 không khoá DRM.
 * @returns {{video: Rep|null, audio: Rep|null, reason: string}}
 */
export function pickDash(mpd, maxHeight = 0, { compat = false } = {}) {
  let vs = mpd.videos.filter((r) => !r.protected && isMp4(r));
  if (!vs.length) {
    const reason = mpd.videos.some((r) => r.protected) ? "drm" : mpd.videos.length ? "webm" : "novideo";
    return { video: null, audio: null, reason };
  }
  // tải cho điện thoại: có bản H.264 / AAC thì chỉ xét các bản đó (HEVC / AV1 / Opus / E-AC-3 nhiều máy không phát)
  const friendly = (list) => (compat && list.some((r) => phoneCodecs(r.codecs)) ? list.filter((r) => phoneCodecs(r.codecs)) : list);
  vs = friendly(vs);
  const score = (r) => r.height * 1e9 + r.bandwidth;
  const sorted = [...vs].sort((a, b) => score(b) - score(a));
  const fit = maxHeight ? sorted.filter((r) => !r.height || r.height <= maxHeight) : sorted;
  const video = fit[0] || sorted[sorted.length - 1];
  if (video.muxed) return { video, audio: null, reason: "" };
  const as = friendly(mpd.audios.filter((r) => !r.protected && isMp4(r)));
  const pool = as.some((r) => r.isDefault) ? as.filter((r) => r.isDefault) : as;
  const audio = [...pool].sort((a, b) => b.bandwidth - a.bandwidth)[0] || null;
  return { video, audio, reason: "" };
}
