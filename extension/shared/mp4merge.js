// Ghép một file chỉ có hình + một file chỉ có tiếng (ISO-BMFF / MP4) thành một MP4 — ngay trong
// trình duyệt, không cần ffmpeg. Dùng cho Facebook / Instagram (DASH tách hình–tiếng) và HLS có
// tiếng ở playlist riêng. Thuần (không chrome.* / DOM) để test bằng Node.
//
// Hai kiểu đầu vào:
//  - fragmented (moov rỗng + các cặp moof/mdat, kiểu DASH): đầu ra cũng fragmented — moov gộp hai
//    trak + mvex, rồi các cặp moof/mdat của hai bên xếp xen kẽ theo thời gian giải mã. Cặp moof/mdat
//    giữ nguyên khối nên data_offset tương đối không đổi; chỉ đổi track_ID, số thứ tự mfhd và
//    base_data_offset tuyệt đối (nếu có).
//  - progressive (moov đủ bảng mẫu + mdat): đầu ra = ftyp + moov gộp + mdat hình + mdat tiếng, dời
//    bảng stco/co64 theo vị trí mới.

const td = (u8, o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
const u32 = (u8, o) => ((u8[o] << 24) >>> 0) + (u8[o + 1] << 16) + (u8[o + 2] << 8) + u8[o + 3];
function setU32(u8, o, v) {
  u8[o] = (v >>> 24) & 255; u8[o + 1] = (v >>> 16) & 255; u8[o + 2] = (v >>> 8) & 255; u8[o + 3] = v & 255;
}
const u64 = (u8, o) => u32(u8, o) * 4294967296 + u32(u8, o + 4);
function setU64(u8, o, v) {
  setU32(u8, o, Math.floor(v / 4294967296));
  setU32(u8, o + 4, v % 4294967296);
}

export class Mp4Error extends Error {}

/** Các box nằm liền nhau trong [start, end). */
export function boxes(u8, start = 0, end = u8.length) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = u32(u8, o);
    const type = td(u8, o + 4);
    let hdr = 8;
    if (size === 1) { size = u64(u8, o + 8); hdr = 16; } else if (size === 0) size = end - o;
    if (size < hdr || o + size > end) break;
    out.push({ type, start: o, size, end: o + size, hdr });
    o += size;
  }
  return out;
}

const children = (u8, box) => boxes(u8, box.start + box.hdr, box.end);
const child = (u8, box, type) => children(u8, box).find((b) => b.type === type) || null;
function path(u8, box, ...types) {
  let b = box;
  for (const t of types) { b = b && child(u8, b, t); if (!b) return null; }
  return b;
}

function concat(parts) {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function makeBox(type, payloadParts) {
  const payload = concat(payloadParts);
  const out = new Uint8Array(8 + payload.length);
  setU32(out, 0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

const slice = (u8, b) => u8.slice(b.start, b.end);

/** Mô tả một file đầu vào: moov, trak chính, mã track, timescale, các khối moof+mdat. */
function inspect(u8, wantHandler) {
  const top = boxes(u8);
  const moov = top.find((b) => b.type === "moov");
  if (!moov) throw new Mp4Error("thiếu moov");
  const traks = children(u8, moov).filter((b) => b.type === "trak");
  if (traks.length !== 1) throw new Mp4Error(`cần đúng 1 track, có ${traks.length}`);
  const trak = traks[0];
  const hdlr = path(u8, trak, "mdia", "hdlr");
  const handler = hdlr ? td(u8, hdlr.start + hdlr.hdr + 8) : "";
  if (wantHandler && handler !== wantHandler) throw new Mp4Error(`track là "${handler}", cần "${wantHandler}"`);
  const tkhd = child(u8, trak, "tkhd");
  const tkhdVer = u8[tkhd.start + 8];
  const trackId = u32(u8, tkhd.start + (tkhdVer === 1 ? 28 : 20));
  const mdhd = path(u8, trak, "mdia", "mdhd");
  const mdhdVer = u8[mdhd.start + 8];
  const timescale = u32(u8, mdhd.start + (mdhdVer === 1 ? 28 : 20));
  const mvhd = child(u8, moov, "mvhd");
  const mvhdVer = u8[mvhd.start + 8];
  const mvTimescale = u32(u8, mvhd.start + (mvhdVer === 1 ? 28 : 20));
  const mvDuration = mvhdVer === 1 ? u64(u8, mvhd.start + 32) : u32(u8, mvhd.start + 24);
  const mvex = child(u8, moov, "mvex");

  // khối moof (+ mọi box tới hết mdat kế tiếp)
  const fragments = [];
  for (let i = 0; i < top.length; i++) {
    if (top[i].type !== "moof") continue;
    let j = i + 1;
    while (j < top.length && top[j].type !== "mdat" && top[j].type !== "moof") j++;
    const endBox = j < top.length && top[j].type === "mdat" ? top[j] : top[i];
    fragments.push({ moof: top[i], start: top[i].start, end: endBox.end, time: decodeTime(u8, top[i]) / timescale });
  }
  const mdats = top.filter((b) => b.type === "mdat");
  return { u8, top, moov, trak, trackId, timescale, mvhd, mvTimescale, mvDuration, mvex, fragments, mdats };
}

function decodeTime(u8, moof) {
  const traf = child(u8, moof, "traf");
  const tfdt = traf && child(u8, traf, "tfdt");
  if (!tfdt) return NaN;
  return u8[tfdt.start + 8] === 1 ? u64(u8, tfdt.start + 12) : u32(u8, tfdt.start + 12);
}

/**
 * Bản sao trak với track_ID mới. Thời lượng trong tkhd và elst tính theo timescale của mvhd
 * (movie) — file tiếng thường dùng 44100/48000, còn file ghép dùng timescale của file hình,
 * nên phải quy đổi; không thì một "empty edit" 0,06 s thành 2,5 s và tiếng bị lệch.
 */
function trakWithId(info, newId, movieTimescale = info.mvTimescale) {
  const out = slice(info.u8, info.trak);
  const root = { start: 0, end: out.length, hdr: 8 };
  const tkhd = child(out, root, "tkhd");
  const v1 = out[tkhd.start + 8] === 1;
  setU32(out, tkhd.start + (v1 ? 28 : 20), newId);
  const from = info.mvTimescale, to = movieTimescale;
  if (!from || !to || from === to) return out;
  const scale = (x) => Math.round(x * to / from);
  if (v1) setU64(out, tkhd.start + 36, scale(u64(out, tkhd.start + 36)));
  else { const d = u32(out, tkhd.start + 28); if (d !== 0xffffffff) setU32(out, tkhd.start + 28, Math.min(scale(d), 0xfffffffe)); }
  const elst = path(out, root, "edts", "elst");
  if (elst) {
    const ev1 = out[elst.start + 8] === 1;
    const n = u32(out, elst.start + 12);
    for (let i = 0; i < n; i++) {
      const o = elst.start + 16 + i * (ev1 ? 20 : 12);
      if (ev1) setU64(out, o, scale(u64(out, o)));
      else setU32(out, o, Math.min(scale(u32(out, o)), 0xffffffff));
    }
  }
  return out;
}

/** Bản sao trex của track trong mvex với track_ID mới (không có thì tạo trex mặc định). */
function trexWithId(info, newId) {
  const trex = info.mvex && children(info.u8, info.mvex).find((b) => b.type === "trex" && u32(info.u8, b.start + 12) === info.trackId);
  if (trex) {
    const out = slice(info.u8, trex);
    setU32(out, 12, newId);
    return out;
  }
  const out = new Uint8Array(32);
  setU32(out, 0, 32); out.set([116, 114, 101, 120], 4);   // "trex"
  setU32(out, 12, newId); setU32(out, 16, 1);
  return out;
}

function mvhdFor(v, a, nextTrackId) {
  const out = slice(v.u8, v.mvhd);
  const ver = out[8];
  // thời lượng = dài hơn của hai bên, theo timescale của mvhd hình
  const aDur = a.mvTimescale ? Math.round(a.mvDuration * v.mvTimescale / a.mvTimescale) : 0;
  const dur = Math.max(v.mvDuration, aDur);
  if (ver === 1) setU64(out, 32, dur); else setU32(out, 24, Math.min(dur, 0xffffffff));
  setU32(out, out.length - 4, nextTrackId);
  return out;
}

function ftypFrom(v) {
  const f = v.top.find((b) => b.type === "ftyp");
  if (f) return slice(v.u8, f);
  const brands = ["isom", "iso6", "mp41"];
  return makeBox("ftyp", [new TextEncoder().encode("isom"), new Uint8Array([0, 0, 2, 0]), new TextEncoder().encode(brands.join(""))]);
}

/**
 * Ghép hình + tiếng. Trả mảng các khúc Uint8Array (đưa thẳng vào new Blob(parts)).
 * @param {Uint8Array} video file chỉ có track hình
 * @param {Uint8Array} audio file chỉ có track tiếng
 * @returns {Uint8Array[]}
 */
export function mergeAv(video, audio) {
  const v = inspect(video, "vide");
  const a = inspect(audio, "soun");
  const vFrag = v.fragments.length > 0;
  const aFrag = a.fragments.length > 0;
  if (vFrag && aFrag) return mergeFragmented(v, a);
  if (!vFrag && !aFrag) return mergeProgressive(v, a);
  throw new Mp4Error("một file fragmented, một file không — chưa hỗ trợ");
}

function mergeFragmented(v, a) {
  const VID = 1, AID = 2;
  const moov = makeBox("moov", [
    mvhdFor(v, a, 3),
    trakWithId(v, VID),
    trakWithId(a, AID, v.mvTimescale),
    makeBox("mvex", [trexWithId(v, VID), trexWithId(a, AID)]),
  ]);
  const head = [ftypFrom(v), moov];
  let pos = head.reduce((s, p) => s + p.length, 0);

  // xếp xen kẽ theo thời gian giải mã (không có tfdt thì giữ thứ tự trong file)
  const tag = (info, id) => info.fragments.map((f, i) => ({ ...f, info, id, key: Number.isFinite(f.time) ? f.time : i }));
  const all = [...tag(v, VID), ...tag(a, AID)].sort((x, y) => x.key - y.key || x.id - y.id);

  const parts = [...head];
  let seq = 1;
  for (const f of all) {
    const block = f.info.u8.slice(f.start, f.end);
    const moofLocal = { start: 0, end: f.moof.size, hdr: f.moof.hdr };
    const mfhd = child(block, moofLocal, "mfhd");
    if (mfhd) setU32(block, mfhd.start + 12, seq++);
    for (const traf of children(block, moofLocal).filter((b) => b.type === "traf")) {
      const tfhd = child(block, traf, "tfhd");
      if (!tfhd) continue;
      setU32(block, tfhd.start + 12, f.id);
      const flags = (block[tfhd.start + 9] << 16) | (block[tfhd.start + 10] << 8) | block[tfhd.start + 11];
      if (flags & 0x1) {
        // base_data_offset tuyệt đối: dời theo vị trí mới của khối
        const old = u64(block, tfhd.start + 16);
        setU64(block, tfhd.start + 16, pos + (old - f.start));
      }
    }
    parts.push(block);
    pos += block.length;
  }
  return parts;
}

function mergeProgressive(v, a) {
  if (v.mdats.length !== 1 || a.mdats.length !== 1) throw new Mp4Error("file progressive có nhiều mdat — chưa hỗ trợ");
  const VID = 1, AID = 2;
  const vTrak = trakWithId(v, VID);
  const aTrak = trakWithId(a, AID, v.mvTimescale);
  const moovSize = 8 + v.mvhd.size + vTrak.length + aTrak.length;
  const ftyp = ftypFrom(v);
  const vMdat = v.mdats[0], aMdat = a.mdats[0];
  const vPayloadLen = vMdat.size - vMdat.hdr, aPayloadLen = aMdat.size - aMdat.hdr;
  const big = vPayloadLen + aPayloadLen + 16 > 0xffffffff;
  const hdr = big ? 16 : 8;
  const newVData = ftyp.length + moovSize + hdr;
  const newAData = newVData + vPayloadLen;
  shiftChunkOffsets(vTrak, newVData - (vMdat.start + vMdat.hdr));
  shiftChunkOffsets(aTrak, newAData - (aMdat.start + aMdat.hdr));
  const moov = makeBox("moov", [mvhdFor(v, a, 3), vTrak, aTrak]);
  if (moov.length !== moovSize) throw new Mp4Error("lệch kích thước moov");

  const mdatHead = new Uint8Array(hdr);
  if (big) { setU32(mdatHead, 0, 1); setU64(mdatHead, 8, hdr + vPayloadLen + aPayloadLen); }
  else setU32(mdatHead, 0, hdr + vPayloadLen + aPayloadLen);
  mdatHead.set([109, 100, 97, 116], 4);   // "mdat"
  return [
    ftyp, moov, mdatHead,
    v.u8.subarray(vMdat.start + vMdat.hdr, vMdat.end),
    a.u8.subarray(aMdat.start + aMdat.hdr, aMdat.end),
  ];
}

function shiftChunkOffsets(trak, delta) {
  const root = { start: 0, end: trak.length, hdr: 8 };
  const stbl = path(trak, root, "mdia", "minf", "stbl");
  if (!stbl) throw new Mp4Error("thiếu stbl");
  const stco = child(trak, stbl, "stco");
  const co64 = child(trak, stbl, "co64");
  if (stco) {
    const n = u32(trak, stco.start + 12);
    for (let i = 0; i < n; i++) {
      const o = stco.start + 16 + i * 4;
      const nv = u32(trak, o) + delta;
      if (nv > 0xffffffff || nv < 0) throw new Mp4Error("vị trí vượt 4 GB — chưa hỗ trợ");
      setU32(trak, o, nv);
    }
  } else if (co64) {
    const n = u32(trak, co64.start + 12);
    for (let i = 0; i < n; i++) {
      const o = co64.start + 16 + i * 8;
      setU64(trak, o, u64(trak, o) + delta);
    }
  } else throw new Mp4Error("thiếu stco/co64");
}

/** Tiện cho test / chẩn đoán: liệt kê cây box ở mức đầu. */
export const topLevelTypes = (u8) => boxes(u8).map((b) => b.type);

// ================= ghi thời lượng cho fMP4 =================

/**
 * Đếm thời lượng thật của một fMP4 từ các moof, để ghi vào init (mvhd / tkhd / mdhd + mehd).
 * mux.js (và nhiều init HLS / DASH) ghi thời lượng "không biết" (0 hoặc 0xFFFFFFFF): trình phát chỉ
 * biết độ dài khi đã chạy hết, tua không được. Dùng:
 *   const clock = new FragmentClock(); clock.addInit(init); clock.add(chunk)...; clock.finalize(init)
 */
export class FragmentClock {
  constructor() {
    this.tracks = new Map();   // trackId -> {timescale, defaultDuration}
    this.ends = new Map();     // trackId -> tick kết thúc lớn nhất (theo timescale của track)
    this.mvTimescale = 0;
    this.unsafe = false;       // có base_data_offset tuyệt đối → đổi cỡ moov sẽ lệch dữ liệu
  }

  /** Đọc timescale / trex mặc định từ init (ftyp + moov). */
  addInit(u8) {
    const moov = boxes(u8).find((b) => b.type === "moov");
    if (!moov) return;
    const mvhd = child(u8, moov, "mvhd");
    if (mvhd) this.mvTimescale = u32(u8, mvhd.start + (u8[mvhd.start + 8] === 1 ? 28 : 20));
    for (const trak of children(u8, moov).filter((b) => b.type === "trak")) {
      const tkhd = child(u8, trak, "tkhd");
      const mdhd = path(u8, trak, "mdia", "mdhd");
      if (!tkhd || !mdhd) continue;
      const id = u32(u8, tkhd.start + (u8[tkhd.start + 8] === 1 ? 28 : 20));
      const timescale = u32(u8, mdhd.start + (u8[mdhd.start + 8] === 1 ? 28 : 20));
      this.tracks.set(id, { timescale, defaultDuration: 0, ...this.tracks.get(id), timescale });
    }
    const mvex = child(u8, moov, "mvex");
    for (const trex of mvex ? children(u8, mvex).filter((b) => b.type === "trex") : []) {
      const id = u32(u8, trex.start + 12);
      const t = this.tracks.get(id) || { timescale: 0 };
      t.defaultDuration = u32(u8, trex.start + 20);
      this.tracks.set(id, t);
    }
  }

  /** Quét các moof cấp trên cùng trong một khúc (moof + mdat...). */
  add(u8) {
    for (const moof of boxes(u8).filter((b) => b.type === "moof")) {
      for (const traf of children(u8, moof).filter((b) => b.type === "traf")) this.addTraf(u8, traf);
    }
  }

  addTraf(u8, traf) {
    const tfhd = child(u8, traf, "tfhd");
    if (!tfhd) return;
    const flags = (u8[tfhd.start + 9] << 16) | (u8[tfhd.start + 10] << 8) | u8[tfhd.start + 11];
    const id = u32(u8, tfhd.start + 12);
    let o = tfhd.start + 16;
    if (flags & 0x1) { this.unsafe = true; o += 8; }
    if (flags & 0x2) o += 4;
    let defDur = this.tracks.get(id)?.defaultDuration || 0;
    if (flags & 0x8) defDur = u32(u8, o);
    const tfdt = child(u8, traf, "tfdt");
    let t = tfdt ? (u8[tfdt.start + 8] === 1 ? u64(u8, tfdt.start + 12) : u32(u8, tfdt.start + 12)) : (this.ends.get(id) || 0);
    for (const trun of children(u8, traf).filter((b) => b.type === "trun")) {
      const tf = (u8[trun.start + 9] << 16) | (u8[trun.start + 10] << 8) | u8[trun.start + 11];
      const n = u32(u8, trun.start + 12);
      let p = trun.start + 16;
      if (tf & 0x1) p += 4;
      if (tf & 0x4) p += 4;
      const per = ((tf & 0x100) ? 4 : 0) + ((tf & 0x200) ? 4 : 0) + ((tf & 0x400) ? 4 : 0) + ((tf & 0x800) ? 4 : 0);
      if (tf & 0x100) {
        for (let i = 0; i < n && p + 4 <= trun.end; i++, p += per) t += u32(u8, p);
      } else {
        t += n * defDur;
      }
    }
    if (t > (this.ends.get(id) || 0)) this.ends.set(id, t);
  }

  /** Thời lượng (giây) dài nhất trong các track. */
  get seconds() {
    let s = 0;
    for (const [id, end] of this.ends) {
      const ts = this.tracks.get(id)?.timescale;
      if (ts) s = Math.max(s, end / ts);
    }
    return s;
  }

  /**
   * Init mới có thời lượng thật + mehd. null nếu không làm được (không đọc được gì, hoặc có
   * base_data_offset tuyệt đối — đổi cỡ moov sẽ làm lệch dữ liệu).
   */
  finalize(init) {
    if (this.unsafe || !this.mvTimescale || !this.ends.size) return null;
    const top = boxes(init);
    const moov = top.find((b) => b.type === "moov");
    if (!moov) return null;
    const movieDur = Math.round(this.seconds * this.mvTimescale);
    const setDur = (u8, box, v0Off, v1Off, value) => {
      if (u8[box.start + 8] === 1) setU64(u8, box.start + v1Off, value);
      else setU32(u8, box.start + v0Off, Math.min(value, 0xfffffffe));
    };
    const kids = [];
    for (const b of children(init, moov)) {
      const copy = slice(init, b);
      const local = { start: 0, end: copy.length, hdr: b.hdr };
      if (b.type === "mvhd") setDur(copy, { start: 0 }, 24, 32, movieDur);
      else if (b.type === "trak") {
        const tkhd = child(copy, local, "tkhd");
        const mdhd = path(copy, local, "mdia", "mdhd");
        const id = tkhd ? u32(copy, tkhd.start + (copy[tkhd.start + 8] === 1 ? 28 : 20)) : 0;
        const end = this.ends.get(id);
        const ts = this.tracks.get(id)?.timescale;
        if (end != null && ts) {
          if (tkhd) setDur(copy, tkhd, 28, 36, Math.round(end / ts * this.mvTimescale));
          if (mdhd) setDur(copy, mdhd, 24, 32, end);
        }
      } else if (b.type === "mvex") {
        const mehd = new Uint8Array(16);
        setU32(mehd, 0, 16); mehd.set([109, 101, 104, 100], 4);   // "mehd", version 0
        setU32(mehd, 12, Math.min(movieDur, 0xffffffff));
        const rest = children(copy, local).filter((x) => x.type !== "mehd").map((x) => copy.slice(x.start, x.end));
        kids.push(makeBox("mvex", [mehd, ...rest]));
        continue;
      }
      kids.push(copy);
    }
    const newMoov = makeBox("moov", kids);
    return concat(top.flatMap((b) => (b.type === "moov" ? [newMoov] : [init.subarray(b.start, b.end)])));
  }
}

/**
 * Mảnh fMP4 của HLS / DASH thường mở đầu bằng styp + sidx (chỉ mục của riêng mảnh đó). Nối nhiều
 * mảnh thành một file thì các box này thành rác — trình phát (Chrome) lấy sidx đầu tiên làm thời
 * lượng cả file. Bỏ chúng đi; giữ nguyên nếu mảnh có base_data_offset tuyệt đối (bỏ box sẽ lệch).
 * @param {Uint8Array} u8
 * @returns {Uint8Array}
 */
export function stripSegmentBoxes(u8) {
  const top = boxes(u8);
  if (!top.some((b) => b.type === "styp" || b.type === "sidx" || b.type === "ssix")) return u8;
  if (top.reduce((n, b) => n + b.size, 0) !== u8.length) return u8;   // không đọc trọn được → để nguyên
  for (const moof of top.filter((b) => b.type === "moof")) {
    for (const traf of children(u8, moof).filter((b) => b.type === "traf")) {
      const tfhd = child(u8, traf, "tfhd");
      if (tfhd && (u8[tfhd.start + 11] & 0x1)) return u8;
    }
  }
  return concat(top.filter((b) => b.type !== "styp" && b.type !== "sidx" && b.type !== "ssix").map((b) => u8.subarray(b.start, b.end)));
}
