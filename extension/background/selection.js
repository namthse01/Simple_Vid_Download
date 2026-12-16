// Chọn luồng: port PickBest / Sharpest / ByDuration / PairedAudio của MediaSniffer.cs và máy trạng
// thái lựa chọn của CaptureWindow (Add / SetChoice / WatchPlayingAsync) — data-model §2.
// File thuần: không dùng chrome.* (test bằng node --test).
//
// Luồng (DetectedStream) được tham chiếu theo `id`, không so sánh theo giá trị — cùng lý do
// CapturedLink dùng reference equality: luồng bị sửa liên tục (bytes, lastActivity).

import { HLS, MP4, AUDIO, idsInPageUrl, noteHeight } from "./sniffer.js";

/**
 * @typedef {Object} DetectedStream
 * @property {string} id
 * @property {string} kind
 * @property {string} url
 * @property {number} frameId
 * @property {string} note
 * @property {number} height
 * @property {number} durationSec
 * @property {string} videoId
 * @property {boolean} progressive
 * @property {number} bytes
 * @property {number} contentLength
 * @property {number} lastActivity
 * @property {number} firstSeen
 * @property {boolean} live
 * @property {string} sessionRef
 * @property {boolean} [ad]      host quảng cáo (lọc quảng cáo bật): giữ trong danh sách, không tự chọn
 *                               khi còn luồng khác — chỉ có ở tiện ích (ứng dụng chặn hẳn request quảng cáo)
 * @property {boolean} [inline]  playlist không có link mạng (blob: / data:), nội dung lưu riêng
 */

/**
 * @typedef {Object} TabState
 * @property {number} tabId
 * @property {string} pageUrl
 * @property {string} pageTitle
 * @property {boolean} incognito
 * @property {DetectedStream[]} streams
 * @property {string|null} activeId
 * @property {string|null} chosenId
 * @property {boolean} userPicked
 * @property {Object|null} player
 * @property {boolean} drm
 * @property {boolean} live
 */

const heightOf = (s) => s.height || noteHeight(s.note);

/** Phần tử có khoá lớn nhất; bằng nhau thì giữ phần tử đứng trước (như OrderByDescending ổn định của LINQ). */
function maxBy(list, ...keys) {
  let best = null;
  for (const item of list) {
    if (best === null) { best = item; continue; }
    for (const k of keys) {
      const a = k(item), b = k(best);
      if (a > b) { best = item; break; }
      if (a < b) break;
    }
  }
  return best;
}

/** Bản nét nhất; bằng nhau thì bản hoạt động gần nhất. */
export function sharpest(same) {
  return maxBy(same, heightOf, (s) => s.lastActivity);
}

/**
 * Ưu tiên khi người dùng chưa chọn gì: HLS > MP4 > còn lại (link nhúng xếp cuối).
 * Trang có nhiều video thì: luồng trọn bộ → luồng mang mã trùng địa chỉ trang → luồng đang phát.
 * Cùng một video có nhiều bản thì lấy bản nét nhất.
 * Luồng chỉ có tiếng KHÔNG BAO GIỜ tự được chọn (bản C# lùi về link cuối kể cả AUDIO; ở đây trả null).
 * Luồng quảng cáo (`ad`) chỉ được xét khi không còn luồng nào khác.
 * @param {DetectedStream[]} streams
 * @param {string} [pageUrl]
 * @returns {DetectedStream|null}
 */
export function pickBest(streams, pageUrl = "") {
  if (!streams || streams.length === 0) return null;
  if (streams.some((s) => s.ad) && streams.some((s) => !s.ad && s.kind !== AUDIO)) streams = streams.filter((s) => !s.ad);
  const hls = streams.find((s) => s.kind === HLS);
  if (hls) return hls;

  const mp4s = streams.filter((s) => s.kind === MP4);
  if (mp4s.length === 0) {
    for (let i = streams.length - 1; i >= 0; i--) if (streams[i].kind !== AUDIO) return streams[i];
    return null;
  }

  // Link trọn bộ chỉ xuất hiện khi người dùng chuyển tới đúng thẻ đó -> tin nhất
  const prog = mp4s.filter((s) => s.progressive);
  if (prog.length > 0) return maxBy(prog, (s) => s.lastActivity);

  const pageIds = idsInPageUrl(pageUrl);
  const ofPage = mp4s.filter((s) => s.videoId && pageIds.has(s.videoId));
  if (ofPage.length > 0) return sharpest(ofPage);

  const active = maxBy(mp4s, (s) => s.lastActivity);
  const id = active.videoId;
  return sharpest(id ? mp4s.filter((s) => s.videoId === id) : [active]);
}

/**
 * Luồng ứng với video đang hiện, nhận theo ĐỘ DÀI (story nhiều thẻ phát từ bộ đệm, không còn
 * request mạng để đoán). Lệch ≤ 1.5 s coi là cùng video; nhiều bản thì ưu tiên trọn bộ rồi bản nét nhất.
 * @returns {DetectedStream|null}
 */
export function byDuration(streams, seconds) {
  if (!Number.isFinite(seconds) || seconds < 1) return null;
  const same = (streams || []).filter((s) =>
    s.kind === MP4 && s.durationSec > 0 && Math.abs(s.durationSec - seconds) <= 1.5);
  if (same.length === 0) return null;
  const prog = same.filter((s) => s.progressive);
  if (prog.length > 0) return maxBy(prog, (s) => s.lastActivity);
  return sharpest(same);
}

/**
 * Luồng tiếng đi cặp với luồng hình (Facebook tách hình/tiếng). Có mã video thì BẮT BUỘC cùng mã —
 * ghép nhầm tiếng video khác còn tệ hơn không có tiếng. Không có mã thì lấy AUDIO gần nhất theo thứ tự.
 * @returns {DetectedStream|null}
 */
export function pairedAudio(streams, video) {
  if (!video || video.progressive) return null;   // trọn bộ đã có tiếng — ghép thêm là hỏng
  const list = streams || [];
  if (video.videoId) {
    for (let i = list.length - 1; i >= 0; i--)
      if (list[i].kind === AUDIO && list[i].videoId === video.videoId) return list[i];
    return null;
  }
  const at = list.findIndex((s) => s.id === video.id);
  if (at < 0) return null;
  let best = null, bestDist = Infinity;
  for (let i = 0; i < list.length; i++) {
    if (list[i].kind !== AUDIO) continue;
    const d = Math.abs(i - at);
    if (d < bestDist) { bestDist = d; best = list[i]; }
  }
  return best;
}

/**
 * Luồng cho nút tải nổi / mục chuột phải trên một video cụ thể (research R8):
 *  1. currentSrc là http(s) → luồng có url đó (chưa có thì null kèm gợi ý tạo luồng tạm);
 *  2. khớp độ dài trong các luồng CÙNG frame;
 *  3. luồng cùng frame hoạt động gần nhất;
 *  4. không có → null ("bấm ▶ phát video này trước").
 * @returns {{stream: DetectedStream|null, makeFromSrc: string|null}}
 */
export function pickForFrame(streams, frameId, { durationSec = 0, currentSrc = "" } = {}) {
  const list = streams || [];
  if (/^https?:/i.test(currentSrc || "")) {
    const key = currentSrc.toLowerCase();
    const hit = list.find((s) => s.url.toLowerCase() === key);
    return hit ? { stream: hit, makeFromSrc: null } : { stream: null, makeFromSrc: currentSrc };
  }
  const inFrame = list.filter((s) => s.frameId === frameId && s.kind !== AUDIO);
  const dur = byDuration(inFrame, durationSec);
  if (dur) return { stream: dur, makeFromSrc: null };
  const recent = inFrame.filter((s) => s.lastActivity > 0);
  if (recent.length > 0) return { stream: maxBy(recent, (s) => s.lastActivity), makeFromSrc: null };
  return { stream: null, makeFromSrc: null };
}

// ================= máy trạng thái lựa chọn =================

/** TabState rỗng cho một tab. */
export function emptyTab(tabId, pageUrl = "") {
  return {
    tabId, pageUrl, pageTitle: "", incognito: false, streams: [],
    activeId: null, chosenId: null, userPicked: false, player: null, drm: false, live: false,
  };
}

const findStream = (state, id) => state.streams.find((s) => s.id === id) || null;

/**
 * Luồng mới / khúc mới đến (luồng đã được thêm/chạm trong state.streams trước khi gọi):
 *  - khúc đáng kể ở luồng không phải AUDIO: luồng khác activeId → trả lại quyền tự chọn
 *    (người dùng vừa bấm play video khác); activeId = luồng; chưa tự chọn thì chọn luôn;
 *  - còn lại: chưa có tín hiệu đang phát và người dùng chưa chọn → tạm đoán bằng pickBest.
 * @returns {TabState}
 */
export function onStreamActivity(state, streamId, substantial) {
  const s = findStream(state, streamId);
  // quảng cáo đang phát (pre-roll) không giành lựa chọn khi trang còn video khác
  const adOnly = s?.ad && state.streams.some((x) => !x.ad && x.kind !== AUDIO);
  if (s && substantial && s.kind !== AUDIO && !adOnly) {
    const userPicked = s.id !== state.activeId ? false : state.userPicked;
    return {
      ...state,
      userPicked,
      activeId: s.id,
      chosenId: userPicked ? state.chosenId : s.id,
    };
  }
  if (state.activeId === null && !state.userPicked) {
    const best = pickBest(state.streams, state.pageUrl);
    return { ...state, chosenId: best ? best.id : null };
  }
  return state;
}

/**
 * Báo cáo player mỗi giây: video to nhất đang hiện có độ dài khớp luồng nào thì luồng đó đang phát.
 * Người dùng đã tự chọn thì chỉ dời dấu ▶ (activeId), không giành lựa chọn của họ.
 * @param {{frameId?: number, durationSec?: number, paused?: boolean, live?: boolean, drm?: boolean}} report
 */
export function onPlayerReport(state, report) {
  const next = {
    ...state,
    player: {
      frameId: report.frameId ?? 0,
      durationSec: report.durationSec || 0,
      paused: !!report.paused,
      live: !!report.live,
      drm: !!report.drm,
    },
    drm: state.drm || !!report.drm,
    live: !!report.live,
  };
  const hit = byDuration(state.streams, report.durationSec);
  if (!hit) return next;
  return { ...next, activeId: hit.id, chosenId: state.userPicked ? state.chosenId : hit.id };
}

/** Người dùng bấm một dòng. */
export function onUserPick(state, streamId) {
  if (!findStream(state, streamId)) return state;
  return { ...state, chosenId: streamId, userPicked: true };
}

/** Khung chính sang trang mới (không phải redirect): xoá sạch luồng và lựa chọn. */
export function onNavigate(state, pageUrl) {
  return {
    ...state,
    pageUrl,
    streams: [],
    activeId: null,
    chosenId: null,
    userPicked: false,
    player: null,
    drm: false,
    live: false,
  };
}
