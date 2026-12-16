// Bộ máy tải chạy trong trình duyệt (offscreen document) — thay cho yt-dlp + ffmpeg của ứng dụng.
//
//  runHls  — playlist HLS: chọn chất lượng, tải mảnh song song (giữ thứ tự), giải mã AES-128,
//            MPEG-TS → MP4 bằng mux.js (vendor/mux.min.js, nạp sẵn thành globalThis.muxjs),
//            fMP4 thì nối thẳng; tiếng ở playlist riêng thì ghép bằng mp4merge.
//            Livestream: ghi tới khi bấm Dừng ghi (hoặc playlist kết thúc).
//  runPair — Facebook / Instagram: tải file hình + file tiếng rồi ghép (mp4merge).
//  runFile — một file MP4 mà máy chủ đòi Referer: chrome.downloads không gắn được Referer
//            (quy tắc DNR không áp vào request của downloads), nên tải ở đây rồi mới lưu.
//  runDash — manifest DASH (.mpd): chọn bản hình ≤ chất lượng + bản tiếng, tải init + các mảnh, ghép.
//  runYoutube — hỏi InnerTube API lấy link định dạng thật (shared/youtube.js), tải hình + tiếng theo
//            khúc 10 MB rồi ghép; client cuối (iOS) trả playlist HLS → runHls.
//
// Kết quả là danh sách Blob nhỏ (trình duyệt tự đẩy xuống đĩa khi lớn), gộp thành một Blob video/mp4.
// Không ghi cookie / header ở đâu cả — fetch dùng phiên của trình duyệt (credentials: "include"),
// Referer / Origin do service worker gắn bằng quy tắc declarativeNetRequest (ctl.allowHosts).

import { isPlaylist, isMaster, parseMaster, parseMedia, pickVariant, pickAudio, ivFor, segmentsAreFmp4, decodePlaylist, stripTsPrefix } from "../shared/hls.js";
import { mergeAv, Mp4Error, FragmentClock, stripSegmentBoxes } from "../shared/mp4merge.js";
import { parseMpd, pickDash } from "../shared/dash.js";
import { CLIENTS, YT_CHUNK, playerRequest, unplayableReason, pickYoutubeFormats, chunkUrls } from "../shared/youtube.js";

export class EngineError extends Error {
  constructor(code, detail = "") { super(code + (detail ? ": " + detail : "")); this.code = code; this.detail = detail; }
}

const SEGMENT_CONCURRENCY = 6;
const RETRIES = 4;
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(new EngineError("CANCELLED")); }, { once: true });
});

// ================= mạng =================

async function fetchRetry(url, { signal, range, as = "bytes", onBytes, credentials = "include" } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (signal?.aborted) throw new EngineError("CANCELLED");
    try {
      const headers = {};
      if (range) headers.Range = `bytes=${range.offset}-${range.offset + range.length - 1}`;
      const res = await fetch(url, { headers, credentials, signal, cache: "no-store" });
      if (res.status === 401 || res.status === 403) throw new EngineError("SESSION_EXPIRED", `HTTP ${res.status} ${short(url)}`);
      if (res.status === 404 || res.status === 410) throw new EngineError("DOWNLOAD_FAILED", `HTTP ${res.status} ${short(url)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (as === "text") return await res.text();
      if (!onBytes || !res.body) return new Uint8Array(await res.arrayBuffer());
      // đọc dần để báo tiến trình file lớn
      const reader = res.body.getReader();
      const chunks = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        n += value.length;
        onBytes(value.length, Number(res.headers.get("content-length") || 0));
      }
      const out = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      return out;
    } catch (e) {
      if (e instanceof EngineError) throw e;
      if (signal?.aborted || e?.name === "AbortError") throw new EngineError("CANCELLED");
      lastErr = e;
      await sleep(600 * 2 ** attempt, signal);
    }
  }
  throw new EngineError("DOWNLOAD_FAILED", `${lastErr?.message || lastErr} ${short(url)}`);
}

const short = (url) => (url.length > 120 ? url.slice(0, 120) + "…" : url);
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ""; } };

// ================= tiến trình =================

class Meter {
  constructor(ctl) { this.ctl = ctl; this.samples = []; this.bytes = 0; this.lastEmit = 0; }
  add(n) {
    this.bytes += n;
    const now = performance.now();
    this.samples.push([now, this.bytes]);
    while (this.samples.length > 2 && now - this.samples[0][0] > 5000) this.samples.shift();
  }
  get speed() {
    if (this.samples.length < 2) return null;
    const [t0, b0] = this.samples[0], [t1, b1] = this.samples[this.samples.length - 1];
    return t1 > t0 ? Math.round((b1 - b0) * 1000 / (t1 - t0)) : null;
  }
  emit(patch, force = false) {
    const now = performance.now();
    if (!force && now - this.lastEmit < 250) return;
    this.lastEmit = now;
    this.ctl.progress({ speedBps: this.speed, ...patch });
  }
}

// ================= HLS =================

class Decryptor {
  constructor(signal) { this.signal = signal; this.keys = new Map(); }
  async decrypt(seg, data) {
    if (!seg.key) return data;
    let key = this.keys.get(seg.key.url);
    if (!key) {
      key = fetchRetry(seg.key.url, { signal: this.signal })
        .then((raw) => crypto.subtle.importKey("raw", raw, "AES-CBC", false, ["decrypt"]));
      this.keys.set(seg.key.url, key);
    }
    const iv = seg.key.iv || ivFor(seg.seq);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, await key, data));
    } catch {
      throw new EngineError("DOWNLOAD_FAILED", "giải mã AES-128 thất bại (khoá sai?)");
    }
  }
}

/**
 * Tải các mảnh song song nhưng đưa ra theo đúng thứ tự (consume chạy tuần tự).
 * Giữ tối đa `concurrency` mảnh trong RAM.
 */
async function forEachSegment(segments, { fetchOne, consume, concurrency = SEGMENT_CONCURRENCY }) {
  const inflight = new Map();
  let launched = 0;
  const launch = () => {
    while (launched < segments.length && inflight.size < concurrency) {
      const i = launched++;
      const p = fetchOne(segments[i], i);
      p.catch(() => {});
      inflight.set(i, p);
    }
  };
  for (let i = 0; i < segments.length; i++) {
    launch();
    const data = await inflight.get(i);
    inflight.delete(i);
    await consume(data, segments[i], i);
  }
}

/**
 * Gom đầu ra fMP4: giữ riêng init (để cuối cùng ghi thời lượng thật vào nó — FragmentClock),
 * các khúc moof+mdat thành Blob (hoặc giữ mảng byte nếu còn phải ghép tiếng).
 */
class Fmp4Out {
  constructor({ keepBytes = false } = {}) {
    this.keepBytes = keepBytes;
    this.init = null;
    this.parts = [];
    this.clock = new FragmentClock();
  }
  push(u8, isInit = false) {
    if (isInit) {
      if (this.init) return;       // init đổi giữa chừng (hiếm) — giữ init đầu
      this.init = u8;
      this.clock.addInit(u8);
      return;
    }
    u8 = stripSegmentBoxes(u8);
    this.clock.add(u8);
    this.parts.push(this.keepBytes ? u8 : new Blob([u8]));
  }
  get empty() { return this.parts.length === 0; }
  /** File hoàn chỉnh (init đã có thời lượng thật). */
  blob() {
    const init = this.init ? (this.clock.finalize(this.init) || this.init) : null;
    return new Blob(init ? [init, ...this.parts] : this.parts, { type: "video/mp4" });
  }
  /** Mảng byte liền (đầu vào cho mergeAv). */
  bytes() {
    const all = this.init ? [this.init, ...this.parts] : this.parts;
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of all) { out.set(p, o); o += p.length; }
    return out;
  }
}

/** Bộ chuyển MPEG-TS → fMP4 (mux.js). Mỗi đoạn liền mạch dùng một transmuxer; gặp DISCONTINUITY thì mở cái mới. */
class TsToMp4 {
  constructor(sink) {
    if (!globalThis.muxjs?.mp4?.Transmuxer) throw new EngineError("DOWNLOAD_FAILED", "thiếu mux.js");
    this.sink = sink;          // (Uint8Array, isInit) => void
    this.hasInit = false;
    this.tm = null;
  }
  open(baseSeconds) {
    this.tm = new globalThis.muxjs.mp4.Transmuxer({ remux: true, keepOriginalTimestamps: false });
    if (baseSeconds > 0) this.tm.setBaseMediaDecodeTime(Math.round(baseSeconds * 90000));
    this.tm.on("data", (seg) => {
      if (!this.hasInit && seg.initSegment?.length) { this.sink(seg.initSegment, true); this.hasInit = true; }
      if (seg.data?.length) this.sink(seg.data, false);
    });
  }
  push(u8, { discontinuity, baseSeconds }) {
    if (!this.tm || discontinuity) this.open(this.tm ? baseSeconds : 0);
    this.tm.push(u8);
    this.tm.flush();
  }
}

/** Tải một media playlist thành fMP4 (Fmp4Out). keepBytes: giữ mảng byte để còn ghép tiếng. */
async function downloadMedia(media, { signal, meter, decryptor, onSegment, keepBytes = false }) {
  const fmp4 = segmentsAreFmp4(media);
  const out = new Fmp4Out({ keepBytes });
  const ts = fmp4 ? null : new TsToMp4((u8, isInit) => out.push(u8, isInit));
  let elapsed = 0;

  await forEachSegment(media.segments, {
    fetchOne: async (seg) => {
      const raw = await fetchRetry(seg.url, { signal, range: seg.byteRange, onBytes: (n) => meter.add(n) });
      return decryptor.decrypt(seg, raw);
    },
    consume: async (data, seg, i) => {
      if (fmp4) {
        if (seg.map && !out.init) out.push(await fetchRetry(seg.map.url, { signal, range: seg.map.byteRange }), true);
        out.push(data);
      } else {
        ts.push(stripTsPrefix(data), { discontinuity: seg.discontinuity && i > 0, baseSeconds: elapsed });
      }
      elapsed += seg.duration;
      onSegment?.(i + 1, media.segments.length);
    },
  });
  return out;
}

/** Tải chữ của playlist (giải base64 nếu bị ngụy trang). */
const fetchPlaylist = async (url, signal) => decodePlaylist(await fetchRetry(url, { signal, as: "text" }));

/**
 * @param {{url: string, maxHeight: number, live: boolean, text?: string, base?: string}} job
 *   text/base: playlist dựng trong trang (blob: / data:) — không tải lại được, dùng nội dung có sẵn;
 *   link tương đối giải theo base (địa chỉ frame).
 * @param {{signal: AbortSignal, progress: Function, log: Function, allowHosts: (hosts: string[]) => Promise,
 *          stopRequested: () => boolean}} ctl
 * @returns {Promise<Blob>}
 */
export async function runHls(job, ctl) {
  const { signal } = ctl;
  const meter = new Meter(ctl);
  await ctl.allowHosts([hostOf(job.url)]);
  ctl.progress({ stage: "fetching", progress: null });

  const inline = typeof job.text === "string";
  let text = inline ? decodePlaylist(job.text) : await fetchPlaylist(job.url, signal);
  if (!isPlaylist(text)) throw new EngineError("NOT_MEDIA", "không phải playlist HLS");
  let mediaUrl = inline ? (job.base || job.url) : job.url;
  let mediaInline = inline;
  if (inline) ctl.log("playlist dựng trong trang (blob: / data:) — dùng nội dung đã bắt");
  let audioUrl = "";
  if (isMaster(text)) {
    const master = parseMaster(text, mediaUrl);
    const v = pickVariant(master.variants, job.maxHeight);
    if (!v) throw new EngineError("NOT_MEDIA", "playlist không có chất lượng nào");
    ctl.log(`chọn ${v.height ? v.height + "p" : "?"} · ${Math.round(v.bandwidth / 1000)} kbps (${master.variants.length} chất lượng)`);
    ctl.progress({ actualHeight: v.height || 0 });
    mediaUrl = v.url;
    audioUrl = pickAudio(master, v)?.url || "";
    await ctl.allowHosts([hostOf(mediaUrl), hostOf(audioUrl)].filter(Boolean));
    text = await fetchPlaylist(mediaUrl, signal);
    mediaInline = false;
  }

  let media = parseMedia(text, mediaUrl);
  if (media.unsupportedKey) throw new EngineError("DRM", media.unsupportedKey);
  // playlist trong trang không tải lại được → coi như đủ (tải hết các mảnh đang có)
  const live = !mediaInline && (job.live || !media.endList);
  if (live) return recordLive(mediaUrl, media, ctl, meter);
  if (!media.segments.length) throw new EngineError("NOT_MEDIA", "playlist rỗng");

  const hostsOf = (m) => m.segments.flatMap((s) => [hostOf(s.url), s.key ? hostOf(s.key.url) : "", s.map ? hostOf(s.map.url) : ""]);
  let audioMedia = null;
  if (audioUrl) {
    audioMedia = parseMedia(await fetchPlaylist(audioUrl, signal), audioUrl);
    if (audioMedia.unsupportedKey) throw new EngineError("DRM", audioMedia.unsupportedKey);
  }
  await ctl.allowHosts([...new Set([...hostsOf(media), ...(audioMedia ? hostsOf(audioMedia) : [])].filter(Boolean))]);

  const total = media.segments.length + (audioMedia?.segments.length || 0);
  let done = 0;
  const onSegment = () => {
    done++;
    const pct = (done / total) * 100;
    const eta = meter.speed && done > 0 ? Math.round((meter.bytes / done) * (total - done) / meter.speed) : null;
    meter.emit({ stage: "dlSegments", stageArgs: [done, total], progress: pct, etaSec: eta });
  };
  const decryptor = new Decryptor(signal);
  ctl.log(`${media.segments.length} mảnh · ${Math.round(media.totalDuration)} s · ${segmentsAreFmp4(media) ? "fMP4" : "MPEG-TS"}${media.segments[0]?.key ? " · AES-128" : ""}`);

  if (!audioMedia) {
    const out = await downloadMedia(media, { signal, meter, decryptor, onSegment });
    if (out.empty) throw new EngineError("DOWNLOAD_FAILED", "không có mảnh nào");
    return out.blob();
  }
  ctl.log("tiếng nằm ở playlist riêng — tải hai phần rồi ghép");
  const videoBytes = (await downloadMedia(media, { signal, meter, decryptor, onSegment, keepBytes: true })).bytes();
  const audioBytes = (await downloadMedia(audioMedia, { signal, meter, decryptor, onSegment, keepBytes: true })).bytes();
  ctl.progress({ stage: "mergeAv", progress: null, etaSec: null });
  return merge(videoBytes, audioBytes);
}

function merge(video, audio) {
  try {
    return new Blob(withDuration(mergeAv(video, audio)), { type: "video/mp4" });
  } catch (e) {
    if (e instanceof Mp4Error) throw new EngineError("MERGE_FAILED", e.message);
    throw e;
  }
}

/** Kết quả ghép fragmented: ghi thời lượng thật vào phần đầu (ftyp + moov). Progressive thì để nguyên. */
function withDuration(parts) {
  const moovAt = parts.findIndex((p) => p.length >= 8 && String.fromCharCode(p[4], p[5], p[6], p[7]) === "moov");
  if (moovAt < 0 || moovAt + 1 >= parts.length) return parts;
  const head = parts.slice(0, moovAt + 1);
  const init = new Uint8Array(head.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of head) { init.set(p, o); o += p.length; }
  const clock = new FragmentClock();
  clock.addInit(init);
  for (const p of parts.slice(moovAt + 1)) clock.add(p);
  const fixed = clock.finalize(init);
  return fixed ? [fixed, ...parts.slice(moovAt + 1)] : parts;
}

/** Livestream: tải mảnh mới mỗi nửa TARGETDURATION cho tới khi bấm Dừng ghi / playlist kết thúc. */
async function recordLive(mediaUrl, first, ctl, meter) {
  const { signal } = ctl;
  const decryptor = new Decryptor(signal);
  const out = new Fmp4Out();
  const fmp4 = segmentsAreFmp4(first);
  const ts = fmp4 ? null : new TsToMp4((u8, isInit) => out.push(u8, isInit));
  let lastSeq = -1;
  let elapsed = 0;
  const started = performance.now();
  let media = first;
  ctl.log("livestream — ghi tới khi bấm Dừng ghi");

  for (;;) {
    // lần đầu chỉ lấy 3 mảnh cuối (gần thời điểm hiện tại nhất)
    const fresh = media.segments.filter((s) => s.seq > lastSeq);
    const todo = lastSeq < 0 ? fresh.slice(-3) : fresh;
    await ctl.allowHosts([...new Set(todo.flatMap((s) => [hostOf(s.url), s.key ? hostOf(s.key.url) : "", s.map ? hostOf(s.map.url) : ""]).filter(Boolean))]);
    await forEachSegment(todo, {
      concurrency: 3,
      fetchOne: async (seg) => decryptor.decrypt(seg, await fetchRetry(seg.url, { signal, range: seg.byteRange, onBytes: (n) => meter.add(n) })),
      consume: async (data, seg, i) => {
        if (fmp4) {
          if (!out.init && seg.map) out.push(await fetchRetry(seg.map.url, { signal, range: seg.map.byteRange }), true);
          out.push(data);
        } else {
          ts.push(stripTsPrefix(data), { discontinuity: (seg.discontinuity && !out.empty) || (i === 0 && lastSeq >= 0 && seg.seq !== lastSeq + 1), baseSeconds: elapsed });
        }
        elapsed += seg.duration;
        lastSeq = seg.seq;
      },
    });
    meter.emit({ stage: "recording", progress: null, liveElapsedSec: Math.round((performance.now() - started) / 1000) }, true);
    if (ctl.stopRequested() || media.endList) break;
    const waitMs = Math.max(1000, (media.targetDuration || 4) * 500);
    for (let t = 0; t < waitMs && !ctl.stopRequested(); t += 250) await sleep(250, signal);
    if (ctl.stopRequested()) break;
    try {
      media = parseMedia(await fetchPlaylist(mediaUrl, signal), mediaUrl);
    } catch (e) {
      if (e.code === "CANCELLED") throw e;
      ctl.log("không tải lại được playlist: " + (e.detail || e.message));
      break;
    }
  }
  if (out.empty) throw new EngineError("DOWNLOAD_FAILED", "chưa ghi được mảnh nào");
  return out.blob();
}

// ================= hình + tiếng tách (Facebook / Instagram) =================

/**
 * @param {{videoUrl: string, audioUrl: string}} job
 */
export async function runPair(job, ctl) {
  const { signal } = ctl;
  const meter = new Meter(ctl);
  await ctl.allowHosts([hostOf(job.videoUrl), hostOf(job.audioUrl)]);
  const sizes = { v: 0, a: 0 };
  const got = { v: 0, a: 0 };
  const tick = (which) => (n, total) => {
    got[which] += n;
    if (total) sizes[which] = total;
    meter.add(n);
    const all = sizes.v + sizes.a;
    const pct = sizes.v && sizes.a ? ((got.v + got.a) / all) * 100 : null;
    const eta = pct != null && meter.speed ? Math.round((all - got.v - got.a) / meter.speed) : null;
    meter.emit({ stage: which === "v" ? "dlVideo" : "dlAudio", progress: pct, etaSec: eta });
  };
  ctl.progress({ stage: "dlVideo", progress: null });
  const [video, audio] = await Promise.all([
    fetchRetry(job.videoUrl, { signal, onBytes: tick("v") }),
    fetchRetry(job.audioUrl, { signal, onBytes: tick("a") }),
  ]);
  ctl.progress({ stage: "mergeAv", progress: null, etaSec: null, speedBps: null });
  ctl.log(`hình ${(video.length / 1048576).toFixed(1)} MB + tiếng ${(audio.length / 1048576).toFixed(1)} MB`);
  return merge(video, audio);
}

// ================= một file cần Referer =================

/**
 * Tải nguyên một file (đọc dần, giữ thành Blob từng khúc — không gộp thành một mảng lớn).
 * @param {{url: string}} job
 */
export async function runFile(job, ctl) {
  const { signal } = ctl;
  const meter = new Meter(ctl);
  await ctl.allowHosts([hostOf(job.url)]);
  ctl.progress({ stage: "dlFile", progress: null });
  const res = await fetch(job.url, { credentials: "include", signal, cache: "no-store" })
    .catch((e) => { throw signal.aborted ? new EngineError("CANCELLED") : new EngineError("DOWNLOAD_FAILED", String(e?.message || e)); });
  if (res.status === 401 || res.status === 403) throw new EngineError("SESSION_EXPIRED", `HTTP ${res.status}`);
  if (!res.ok || !res.body) throw new EngineError("DOWNLOAD_FAILED", `HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length") || 0);
  const reader = res.body.getReader();
  const parts = [];
  let pending = [], pendingBytes = 0, got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending.push(value); pendingBytes += value.length; got += value.length;
      // gom khoảng 8 MB thành một Blob — Chrome đẩy Blob lớn xuống đĩa
      if (pendingBytes >= 8 << 20) { parts.push(new Blob(pending)); pending = []; pendingBytes = 0; }
      meter.add(value.length);
      const eta = total && meter.speed ? Math.round((total - got) / meter.speed) : null;
      meter.emit({ stage: "dlFile", progress: total ? (got / total) * 100 : null, etaSec: eta });
    }
  } catch (e) {
    throw signal.aborted ? new EngineError("CANCELLED") : new EngineError("DOWNLOAD_FAILED", String(e?.message || e));
  }
  if (pending.length) parts.push(new Blob(pending));
  ctl.log(`tải xong ${(got / 1048576).toFixed(1)} MB (có Referer)`);
  return new Blob(parts, { type: "video/mp4" });
}

// ================= DASH (.mpd) =================

/** Tải một Representation DASH: init + các mảnh (giữ thứ tự) thành fMP4; một file trọn thì lấy nguyên. */
async function downloadRep(rep, { signal, meter, onSegment, keepBytes }) {
  const single = !rep.init && rep.segments.length === 1 && !rep.segments[0].byteRange;
  if (single) {
    const bytes = await fetchRetry(rep.segments[0].url, { signal, onBytes: (n) => meter.add(n) });
    onSegment();
    return { bytes: () => bytes, blob: () => new Blob([bytes], { type: "video/mp4" }), empty: !bytes.length };
  }
  const out = new Fmp4Out({ keepBytes });
  if (rep.init) out.push(await fetchRetry(rep.init.url, { signal, range: rep.init.byteRange }), true);
  await forEachSegment(rep.segments, {
    fetchOne: (seg) => fetchRetry(seg.url, { signal, range: seg.byteRange, onBytes: (n) => meter.add(n) }),
    consume: async (data) => { out.push(data); onSegment(); },
  });
  return out;
}

/**
 * @param {{url: string, maxHeight: number}} job
 */
export async function runDash(job, ctl) {
  const { signal } = ctl;
  const meter = new Meter(ctl);
  await ctl.allowHosts([hostOf(job.url)]);
  ctl.progress({ stage: "fetching", progress: null });

  let mpd;
  try {
    mpd = parseMpd(await fetchRetry(job.url, { signal, as: "text" }), job.url);
  } catch (e) {
    if (e instanceof EngineError) throw e;
    throw new EngineError("NOT_MEDIA", "không đọc được manifest DASH: " + (e?.message || e));
  }
  if (mpd.live) throw new EngineError("UNSUPPORTED_FORMAT", "DASH trực tiếp (live) chưa hỗ trợ");
  const { video, audio, reason } = pickDash(mpd, job.maxHeight);
  if (!video) {
    if (reason === "drm") throw new EngineError("DRM", "luồng DASH có ContentProtection");
    if (reason === "webm") throw new EngineError("UNSUPPORTED_FORMAT", "DASH chỉ có WebM");
    throw new EngineError("NOT_MEDIA", "manifest không có bản hình nào");
  }
  ctl.log(`DASH chọn ${video.height ? video.height + "p" : "?"} · ${video.codecs || "?"} · ${Math.round(video.bandwidth / 1000)} kbps (${mpd.videos.length} bản hình)`
    + (audio ? ` + tiếng ${audio.codecs || "?"} ${Math.round(audio.bandwidth / 1000)} kbps` : video.muxed ? " (có sẵn tiếng)" : " (không có tiếng)"));
  ctl.progress({ actualHeight: video.height || 0 });

  const reps = [video, audio].filter(Boolean);
  await ctl.allowHosts([...new Set(reps.flatMap((r) => [r.init?.url, ...r.segments.map((s) => s.url)]).filter(Boolean).map(hostOf))]);

  const total = reps.reduce((n, r) => n + r.segments.length, 0);
  let done = 0;
  const onSegment = () => {
    done++;
    const eta = meter.speed && done > 0 ? Math.round((meter.bytes / done) * (total - done) / meter.speed) : null;
    meter.emit({ stage: "dlSegments", stageArgs: [done, total], progress: (done / total) * 100, etaSec: eta });
  };

  if (!audio) {
    const out = await downloadRep(video, { signal, meter, onSegment, keepBytes: false });
    if (out.empty) throw new EngineError("DOWNLOAD_FAILED", "không có mảnh nào");
    return out.blob();
  }
  const v = (await downloadRep(video, { signal, meter, onSegment, keepBytes: true })).bytes();
  const a = (await downloadRep(audio, { signal, meter, onSegment, keepBytes: true })).bytes();
  ctl.progress({ stage: "mergeAv", progress: null, etaSec: null, speedBps: null });
  return merge(v, a);
}

// ================= YouTube =================

const YT_API = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";

/** Hỏi InnerTube /player bằng một client ứng dụng (không cookie). */
async function youtubePlayer(client, videoId, ctl) {
  await ctl.allowHosts(["www.youtube.com", "googlevideo.com"], { userAgent: client.userAgent });
  let res;
  try {
    res = await fetch(YT_API, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      signal: ctl.signal,
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": String(client.nameId),
        "X-YouTube-Client-Version": client.client.clientVersion,
      },
      body: JSON.stringify(playerRequest(client, videoId)),
    });
  } catch (e) {
    if (ctl.signal.aborted) throw new EngineError("CANCELLED");
    throw new EngineError("DOWNLOAD_FAILED", "không gọi được YouTube: " + (e?.message || e));
  }
  if (!res.ok) throw new EngineError("DOWNLOAD_FAILED", `YouTube player API HTTP ${res.status}`);
  return res.json();
}

/** Tải một định dạng googlevideo theo khúc (song song, ghi thẳng vào đúng chỗ). */
async function fetchFormat(fmt, { signal, onBytes, chunkSize = YT_CHUNK }) {
  const length = Number(fmt.contentLength || 0);
  if (!length) return fetchRetry(fmt.url, { signal, onBytes, credentials: "omit" });
  const out = new Uint8Array(length);
  const chunks = chunkUrls(fmt.url, length, chunkSize);
  await forEachSegment(chunks, {
    concurrency: 4,
    fetchOne: (c) => fetchRetry(c.url, { signal, onBytes, credentials: "omit" }),
    consume: async (data, _c, i) => {
      if (i * chunkSize + data.length > length) throw new EngineError("DOWNLOAD_FAILED", "googlevideo trả dư dữ liệu");
      out.set(data, i * chunkSize);
    },
  });
  return out;
}

/**
 * @param {{videoId: string, maxHeight: number, live: boolean, chunkSize?: number}} job
 *   chunkSize: chỉ để test (mặc định YT_CHUNK)
 */
export async function runYoutube(job, ctl) {
  const { signal } = ctl;
  ctl.progress({ stage: "fetching", progress: null });
  const errors = [];

  for (const client of CLIENTS) {
    if (signal.aborted) throw new EngineError("CANCELLED");
    let resp;
    try {
      resp = await youtubePlayer(client, job.videoId, ctl);
    } catch (e) {
      if (e.code === "CANCELLED") throw e;
      errors.push(`${client.key}: ${e.detail || e.message}`);
      continue;
    }
    const why = unplayableReason(resp);
    if (why) { errors.push(`${client.key}: ${why}`); ctl.log(`YouTube (${client.key}) từ chối: ${why}`); continue; }

    const details = resp.videoDetails || {};
    if (details.title) ctl.progress({ title: details.title });
    const sd = resp.streamingData || {};
    if (sd.licenseInfos?.length || (sd.adaptiveFormats || []).some((f) => f.drmFamilies)) throw new EngineError("DRM", "video YouTube có DRM (phim mua / thuê)");

    // livestream hoặc client chỉ dùng HLS
    const live = !!(details.isLive || job.live);
    if (sd.hlsManifestUrl && (live || client.format === "hls")) {
      ctl.log(`YouTube (${client.key}) → playlist HLS${live ? " (trực tiếp)" : ""}`);
      try {
        return await runHls({ url: sd.hlsManifestUrl, maxHeight: job.maxHeight, live }, ctl);
      } catch (e) {
        if (e.code === "CANCELLED" || e.code === "DRM") throw e;
        errors.push(`${client.key} HLS: ${e.detail || e.message}`);
        continue;
      }
    }
    if (client.format !== "url") { errors.push(`${client.key}: không có playlist HLS`); continue; }

    const { video, audio, progressive } = pickYoutubeFormats(sd, job.maxHeight);
    if (!video && !progressive) { errors.push(`${client.key}: không có định dạng tải thẳng được`); continue; }

    const meter = new Meter(ctl);
    try {
      if (progressive) {
        ctl.log(`YouTube (${client.key}) · bản progressive ${progressive.height || "?"}p (itag ${progressive.itag})`);
        ctl.progress({ actualHeight: progressive.height || 0 });
        const total = Number(progressive.contentLength || 0);
        const bytes = await fetchFormat(progressive, {
          signal,
          chunkSize: job.chunkSize,
          onBytes: (n) => {
            meter.add(n);
            const eta = total && meter.speed ? Math.round((total - meter.bytes) / meter.speed) : null;
            meter.emit({ stage: "dlFile", progress: total ? (meter.bytes / total) * 100 : null, etaSec: eta });
          },
        });
        return new Blob([bytes], { type: "video/mp4" });
      }

      ctl.log(`YouTube (${client.key}) · hình ${video.height}p${video.fps > 30 ? video.fps : ""} ${video.codecs} (itag ${video.itag})`
        + ` + tiếng ${audio.codecs} ${Math.round((audio.bitrate || 0) / 1000)} kbps (itag ${audio.itag})`);
      ctl.progress({ actualHeight: video.height || 0 });
      const total = Number(video.contentLength || 0) + Number(audio.contentLength || 0);
      const tick = (stage) => (n) => {
        meter.add(n);
        const eta = total && meter.speed ? Math.round((total - meter.bytes) / meter.speed) : null;
        meter.emit({ stage, progress: total ? (meter.bytes / total) * 100 : null, etaSec: eta });
      };
      const v = await fetchFormat(video, { signal, onBytes: tick("dlVideo"), chunkSize: job.chunkSize });
      const a = await fetchFormat(audio, { signal, onBytes: tick("dlAudio"), chunkSize: job.chunkSize });
      ctl.progress({ stage: "mergeAv", progress: null, etaSec: null, speedBps: null });
      return merge(v, a);
    } catch (e) {
      if (e.code === "CANCELLED" || e.code === "MERGE_FAILED") throw e;
      // googlevideo từ chối link của client này (403...) → thử client sau
      errors.push(`${client.key}: ${e.detail || e.message}`);
      ctl.log(`YouTube (${client.key}) tải lỗi: ${e.detail || e.message} — thử cách khác`);
    }
  }
  throw new EngineError("DOWNLOAD_FAILED", "YouTube: " + errors.join(" | "));
}
