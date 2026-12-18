// Ghép hình + tiếng (extension/shared/mp4merge.js) với file mẫu thật do ffmpeg tạo
// (tests/extension/fixtures/media: 2 giây 160x120 H.264 + AAC 440 Hz).
//   frag        — fragmented, default-base-is-moof (kiểu DASH Facebook)
//   frag-sidx   — fragmented có sidx (bị bỏ khi ghép)
//   frag-nobase — fragmented không cờ base nào (ismv)
//   prog        — progressive (moov + stco)
//   hls         — init + mảnh fMP4 của HLS tách tiếng; mvhd tiếng timescale 44100, có empty edit (elst)
// Đã kiểm bằng ffprobe / ffmpeg -f null và phát thử trên Edge: cả 4 ra đủ hình + tiếng.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeAv, boxes, Mp4Error, FragmentClock, stripSegmentBoxes } from "../../extension/shared/mp4merge.js";

const load = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/media/${name}.mp4`, import.meta.url)));
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const u32 = (u, o) => ((u[o] << 24) >>> 0) + (u[o + 1] << 16) + (u[o + 2] << 8) + u[o + 3];
const kids = (u, b) => boxes(u, b.start + b.hdr, b.end);
const find = (u, b, t) => kids(u, b).find((x) => x.type === t);

function trakInfo(u, trak) {
  const tkhd = find(u, trak, "tkhd");
  const hdlr = find(u, find(u, trak, "mdia"), "hdlr");
  return { id: u32(u, tkhd.start + (u[tkhd.start + 8] === 1 ? 28 : 20)), handler: String.fromCharCode(...u.slice(hdlr.start + 16, hdlr.start + 20)) };
}

for (const kind of ["frag", "frag-sidx", "frag-nobase", "hls"]) {
  test(`mergeAv fragmented (${kind}): một moov hai track, moof xen kẽ, track_ID và mfhd đúng`, () => {
    const out = join(mergeAv(load(`v-${kind}`), load(`a-${kind}`)));
    const top = boxes(out);
    assert.equal(top.reduce((s, b) => s + b.size, 0), out.length, "box phủ kín file");
    assert.deepEqual(top.slice(0, 2).map((b) => b.type), ["ftyp", "moov"]);
    assert.ok(!top.some((b) => b.type === "sidx"), "sidx cũ bị bỏ");

    const moov = top[1];
    const traks = kids(out, moov).filter((b) => b.type === "trak").map((t) => trakInfo(out, t));
    assert.deepEqual(traks, [{ id: 1, handler: "vide" }, { id: 2, handler: "soun" }]);
    const mvhd = find(out, moov, "mvhd");
    assert.equal(u32(out, mvhd.end - 4), 3, "next_track_ID");
    const trex = kids(out, find(out, moov, "mvex")).map((b) => u32(out, b.start + 12));
    assert.deepEqual(trex, [1, 2]);

    const moofs = top.filter((b) => b.type === "moof");
    const seqs = moofs.map((m) => u32(out, find(out, m, "mfhd").start + 12));
    assert.deepEqual(seqs, seqs.map((_, i) => i + 1), "mfhd đánh số lại liên tục");
    const ids = moofs.map((m) => u32(out, find(out, find(out, m, "traf"), "tfhd").start + 12));
    assert.ok(ids.includes(1) && ids.includes(2), "có fragment của cả hai track");
    assert.ok(ids.indexOf(2) < ids.lastIndexOf(1), "xen kẽ theo thời gian, không dồn tiếng xuống cuối");
    // mỗi moof theo sau là mdat
    for (const m of moofs) assert.equal(top[top.indexOf(m) + 1].type, "mdat");
  });
}

test("mergeAv progressive: stco trỏ đúng dữ liệu cũ ở vị trí mới", () => {
  const v = load("v-prog"), a = load("a-prog");
  const out = join(mergeAv(v, a));
  const top = boxes(out);
  assert.deepEqual(top.map((b) => b.type), ["ftyp", "moov", "mdat"]);
  const firstChunk = (u) => {
    const moov = boxes(u).find((b) => b.type === "moov");
    const trak = find(u, moov, "trak");
    const stbl = find(u, find(u, find(u, trak, "mdia"), "minf"), "stbl");
    const stco = find(u, stbl, "stco");
    return u32(u, stco.start + 16);
  };
  const chunkOffsets = (u) => {
    const moov = boxes(u).find((b) => b.type === "moov");
    return kids(u, moov).filter((b) => b.type === "trak").map((trak) => {
      const stbl = find(u, find(u, find(u, trak, "mdia"), "minf"), "stbl");
      return u32(u, find(u, stbl, "stco").start + 16);
    });
  };
  const [vOff, aOff] = chunkOffsets(out);
  const same = (x, xo, y, yo, n = 64) => x.slice(xo, xo + n).every((b, i) => b === y[yo + i]);
  assert.ok(same(out, vOff, v, firstChunk(v)), "khúc hình đầu tiên đúng byte");
  assert.ok(same(out, aOff, a, firstChunk(a)), "khúc tiếng đầu tiên đúng byte");
});

test("mergeAv: elst / tkhd của tiếng quy đổi sang timescale của movie", () => {
  const a = load("a-hls");
  const elstOf = (u) => {
    const moov = boxes(u).find((b) => b.type === "moov");
    const mvTs = u32(u, find(u, moov, "mvhd").start + 20);
    const traks = kids(u, moov).filter((b) => b.type === "trak");
    const audio = traks.find((t) => trakInfo(u, t).handler === "soun");
    const elst = find(u, find(u, audio, "edts"), "elst");
    return u32(u, elst.start + 16) / mvTs;   // giây
  };
  const before = elstOf(a);
  assert.ok(before > 0 && before < 0.2, "file mẫu có empty edit ngắn");
  const after = elstOf(join(mergeAv(load("v-hls"), a)));
  assert.ok(Math.abs(after - before) < 0.002, `empty edit giữ ${before.toFixed(3)} s, ra ${after.toFixed(3)} s`);
});

test("mergeAv: từ chối đầu vào sai loại", () => {
  assert.throws(() => mergeAv(load("a-frag"), load("v-frag")), Mp4Error);    // đảo hình / tiếng
  assert.throws(() => mergeAv(load("v-frag"), load("a-prog")), Mp4Error);    // trộn fragmented + progressive
  assert.throws(() => mergeAv(new Uint8Array(16), load("a-frag")), Mp4Error);
});

test("FragmentClock: tính thời lượng từ moof và ghi vào init (mvhd / tkhd / mdhd + mehd)", () => {
  for (const name of ["v-hls", "a-hls", "v-frag"]) {
    const file = load(name);
    const top = boxes(file);
    const moovEnd = top.find((b) => b.type === "moov").end;
    const init = file.slice(0, moovEnd);
    // giả làm init của mux.js: thời lượng "không biết"
    const moov = boxes(init).find((b) => b.type === "moov");
    const mvhd = find(init, moov, "mvhd");
    const setU32 = (u, o, v) => { u[o] = v >>> 24; u[o + 1] = (v >>> 16) & 255; u[o + 2] = (v >>> 8) & 255; u[o + 3] = v & 255; };
    assert.equal(init[mvhd.start + 8], 0);
    setU32(init, mvhd.start + 24, 0xffffffff);

    const clock = new FragmentClock();
    clock.addInit(init);
    clock.add(file.subarray(moovEnd));
    assert.ok(Math.abs(clock.seconds - 2) < 0.1, `${name}: ${clock.seconds} s`);

    const fixed = clock.finalize(init);
    assert.ok(fixed, name);
    const m2 = boxes(fixed).find((b) => b.type === "moov");
    const mv2 = find(fixed, m2, "mvhd");
    const ts = u32(fixed, mv2.start + 20), dur = u32(fixed, mv2.start + 24);
    assert.ok(Math.abs(dur / ts - 2) < 0.1, `${name}: mvhd ${dur}/${ts}`);
    const mehd = find(fixed, find(fixed, m2, "mvex"), "mehd");
    assert.ok(mehd, `${name}: có mehd`);
    assert.equal(u32(fixed, mehd.start + 12), dur);
    // file mới (init mới + phần còn lại) vẫn là chuỗi box liền mạch
    const whole = join([fixed, file.subarray(moovEnd)]);
    assert.equal(boxes(whole).reduce((n, b) => n + b.size, 0), whole.length);
  }
});

test("stripSegmentBoxes: bỏ sidx / styp của mảnh, giữ moof + mdat", () => {
  const file = load("v-frag-sidx");
  const moovEnd = boxes(file).find((b) => b.type === "moov").end;
  const seg = file.slice(moovEnd);
  assert.ok(boxes(seg).some((b) => b.type === "sidx"), "file mẫu có sidx");
  const out = stripSegmentBoxes(seg);
  const types = boxes(out).map((b) => b.type);
  assert.ok(!types.includes("sidx") && !types.includes("styp"));
  assert.equal(types.filter((t) => t === "moof").length, boxes(seg).filter((b) => b.type === "moof").length);
  assert.equal(boxes(out).reduce((n, b) => n + b.size, 0), out.length);
  // không có gì để bỏ → trả đúng mảng cũ
  const plain = load("v-frag").slice(boxes(load("v-frag")).find((b) => b.type === "moov").end);
  assert.equal(stripSegmentBoxes(plain), plain);
});
