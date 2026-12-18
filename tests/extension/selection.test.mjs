// selection.js: chọn luồng và máy trạng thái lựa chọn (data-model §2).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pickBest, sharpest, byDuration, pairedAudio, pickForFrame,
  emptyTab, onStreamActivity, onPlayerReport, onUserPick, onNavigate,
} from "../../extension/background/selection.js";

let seq = 0;
/** Luồng giả, đủ trường như tab-state.js tạo ra. */
function S(kind, extra = {}) {
  seq++;
  return {
    id: "s" + seq, kind, url: `https://cdn.example.com/${seq}.mp4`, frameId: 0, note: "", height: 0,
    durationSec: 0, videoId: "", progressive: false, bytes: 0, contentLength: 0,
    lastActivity: 0, firstSeen: seq, live: false, sessionRef: "", ...extra,
  };
}

test("pickBest: rỗng → null", () => {
  assert.equal(pickBest([], ""), null);
});

test("pickBest: HLS được ưu tiên", () => {
  const a = S("MP4", { lastActivity: 9 }), h = S("HLS"), b = S("DASH");
  assert.equal(pickBest([a, h, b], "").id, h.id);
});

test("pickBest: trọn bộ thắng DASH", () => {
  const dash = S("MP4", { videoId: "111", height: 1080, lastActivity: 50 });
  const prog = S("MP4", { videoId: "222", progressive: true, height: 360, lastActivity: 10 });
  assert.equal(pickBest([dash, prog], "").id, prog.id);
});

test("pickBest: luồng mang mã trùng địa chỉ trang thắng", () => {
  const other = S("MP4", { videoId: "1111111111111", lastActivity: 99 });
  const mine = S("MP4", { videoId: "4549365958631252", height: 480, lastActivity: 1 });
  const mineHd = S("MP4", { videoId: "4549365958631252", height: 720, lastActivity: 1 });
  const page = "https://www.facebook.com/stories/123/UzpfSVNDOjQ1NDkzNjU5NTg2MzEyNTI=";
  assert.equal(pickBest([other, mine, mineHd], page).id, mineHd.id);
});

test("pickBest: không có mã trang thì lấy luồng đang phát, bản nét nhất cùng mã", () => {
  const old = S("MP4", { videoId: "1", lastActivity: 1, height: 1080 });
  const playing = S("MP4", { videoId: "2", lastActivity: 50, height: 360 });
  const playingHd = S("MP4", { videoId: "2", lastActivity: 10, height: 720 });
  assert.equal(pickBest([old, playing, playingHd], "").id, playingHd.id);
});

test("pickBest: AUDIO không bao giờ tự được chọn", () => {
  assert.equal(pickBest([S("AUDIO"), S("AUDIO")], ""), null);
  const d = S("DASH");
  assert.equal(pickBest([d, S("AUDIO")], "").id, d.id);
});

test("sharpest: height cao rồi tới lastActivity mới", () => {
  const a = S("MP4", { height: 720, lastActivity: 1 });
  const b = S("MP4", { height: 720, lastActivity: 5 });
  const c = S("MP4", { height: 480, lastActivity: 99 });
  assert.equal(sharpest([a, b, c]).id, b.id);
  // height lấy từ note khi chưa có trường height
  const d = S("MP4", { note: "1080p", lastActivity: 0 });
  assert.equal(sharpest([a, d]).id, d.id);
});

test("byDuration: lệch ≤ 1.5 s mới khớp", () => {
  const a = S("MP4", { durationSec: 31.5 });
  assert.equal(byDuration([a], 33.0).id, a.id);
  assert.equal(byDuration([a], 33.1), null);
  assert.equal(byDuration([a], 0.5), null);
  assert.equal(byDuration([a], NaN), null);
  assert.equal(byDuration([S("AUDIO", { durationSec: 31.5 })], 31.5), null);
});

test("byDuration: trọn bộ được ưu tiên, không thì bản nét nhất", () => {
  const sd = S("MP4", { durationSec: 20, height: 360 });
  const hd = S("MP4", { durationSec: 20, height: 720 });
  assert.equal(byDuration([sd, hd], 20).id, hd.id);
  const prog = S("MP4", { durationSec: 20, progressive: true, height: 360 });
  assert.equal(byDuration([sd, hd, prog], 20).id, prog.id);
});

test("pairedAudio: cùng videoId là bắt buộc", () => {
  const v = S("MP4", { videoId: "9" });
  const aOther = S("AUDIO", { videoId: "8" });
  const aMine = S("AUDIO", { videoId: "9" });
  assert.equal(pairedAudio([v, aOther, aMine], v).id, aMine.id);
  assert.equal(pairedAudio([v, aOther], v), null);
});

test("pairedAudio: không có mã thì lấy AUDIO gần nhất theo thứ tự; trọn bộ → null", () => {
  const a1 = S("AUDIO"), x = S("MP4"), v = S("MP4"), a2 = S("AUDIO");
  assert.equal(pairedAudio([a1, x, v, a2], v).id, a2.id);
  const prog = S("MP4", { progressive: true });
  assert.equal(pairedAudio([prog, a2], prog), null);
});

function tabWith(...streams) {
  return { ...emptyTab(1, "https://example.com/watch"), streams };
}

test("máy trạng thái: khúc đáng kể chọn luồng đó và đánh dấu ▶", () => {
  const a = S("MP4"), b = S("MP4");
  let st = tabWith(a, b);
  st = onStreamActivity(st, b.id, true);
  assert.equal(st.activeId, b.id);
  assert.equal(st.chosenId, b.id);
});

test("máy trạng thái: AUDIO không bao giờ tự được chọn dù có khúc đáng kể", () => {
  const v = S("MP4"), a = S("AUDIO");
  let st = tabWith(v, a);
  st = onStreamActivity(st, a.id, true);
  assert.notEqual(st.chosenId, a.id);
  assert.equal(st.activeId, null);
});

test("máy trạng thái: khúc nhỏ khi chưa có ▶ thì tạm đoán bằng pickBest", () => {
  const m = S("MP4"), h = S("HLS");
  let st = tabWith(m, h);
  st = onStreamActivity(st, m.id, false);
  assert.equal(st.chosenId, h.id);
  assert.equal(st.activeId, null);
});

test("máy trạng thái: đã tự chọn mà hoạt động sang luồng KHÁC → userPicked = false, chọn luồng mới", () => {
  const a = S("MP4"), b = S("MP4");
  let st = tabWith(a, b);
  st = onStreamActivity(st, a.id, true);
  st = onUserPick(st, a.id);
  assert.equal(st.userPicked, true);
  st = onStreamActivity(st, b.id, true);
  assert.equal(st.userPicked, false);
  assert.equal(st.chosenId, b.id);
  assert.equal(st.activeId, b.id);
});

test("máy trạng thái: đã tự chọn thì báo cáo player chỉ dời activeId", () => {
  const a = S("MP4", { durationSec: 10 }), b = S("MP4", { durationSec: 40 });
  let st = tabWith(a, b);
  st = onUserPick(st, a.id);
  st = onPlayerReport(st, { frameId: 0, durationSec: 40, paused: false });
  assert.equal(st.activeId, b.id);
  assert.equal(st.chosenId, a.id);
  assert.equal(st.userPicked, true);
  // cùng luồng đang ▶ có thêm khúc -> vẫn giữ lựa chọn của người dùng
  st = onStreamActivity(st, b.id, true);
  assert.equal(st.chosenId, a.id);
});

test("máy trạng thái: báo cáo player chọn luồng khớp độ dài khi chưa tự chọn; ghi drm/live", () => {
  const a = S("MP4", { durationSec: 10 }), b = S("MP4", { durationSec: 40 });
  let st = tabWith(a, b);
  st = onPlayerReport(st, { frameId: 3, durationSec: 10.4, drm: true, live: false });
  assert.equal(st.chosenId, a.id);
  assert.equal(st.player.frameId, 3);
  assert.equal(st.drm, true);
  st = onPlayerReport(st, { frameId: 3, durationSec: 0, drm: false, live: true });
  assert.equal(st.drm, true, "drm giữ tới khi điều hướng");
  assert.equal(st.live, true);
});

test("máy trạng thái: bấm chọn dòng không tồn tại thì bỏ qua", () => {
  let st = tabWith(S("MP4"));
  assert.equal(onUserPick(st, "khongco"), st);
});

test("máy trạng thái: điều hướng → reset", () => {
  const a = S("MP4");
  let st = tabWith(a);
  st = onStreamActivity(st, a.id, true);
  st = onUserPick(st, a.id);
  st = { ...st, drm: true };
  st = onNavigate(st, "https://example.com/other");
  assert.deepEqual(st.streams, []);
  assert.equal(st.activeId, null);
  assert.equal(st.chosenId, null);
  assert.equal(st.userPicked, false);
  assert.equal(st.drm, false);
  assert.equal(st.pageUrl, "https://example.com/other");
});

test("pickForFrame: currentSrc http(s) dùng thẳng luồng có url đó", () => {
  const a = S("MP4", { url: "https://cdn.example.com/Movie.mp4", frameId: 2 });
  const r = pickForFrame([a], 0, { currentSrc: "https://cdn.example.com/movie.mp4" });
  assert.equal(r.stream.id, a.id);
  const miss = pickForFrame([a], 0, { currentSrc: "https://cdn.example.com/other.mp4" });
  assert.equal(miss.stream, null);
  assert.equal(miss.makeFromSrc, "https://cdn.example.com/other.mp4");
});

test("pickForFrame: blob: thì khớp độ dài trong CÙNG frame", () => {
  const f1 = S("MP4", { frameId: 1, durationSec: 30, lastActivity: 99 });
  const f2 = S("MP4", { frameId: 2, durationSec: 30, lastActivity: 1 });
  const r = pickForFrame([f1, f2], 2, { durationSec: 30, currentSrc: "blob:https://x/abc" });
  assert.equal(r.stream.id, f2.id);
});

test("pickForFrame: không khớp độ dài thì luồng hoạt động gần nhất của frame; không có → null", () => {
  const old = S("MP4", { frameId: 4, lastActivity: 5 });
  const recent = S("HLS", { frameId: 4, lastActivity: 9 });
  const audio = S("AUDIO", { frameId: 4, lastActivity: 99 });
  const other = S("MP4", { frameId: 7, lastActivity: 100 });
  assert.equal(pickForFrame([old, recent, audio, other], 4, { durationSec: 0 }).stream.id, recent.id);
  assert.equal(pickForFrame([other], 4, { durationSec: 0 }).stream, null);
});
