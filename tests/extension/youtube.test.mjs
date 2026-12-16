// Mã video YouTube (extension/shared/youtube.js) + chạy thử bộ máy tải DASH (offscreen/engine.js runDash)
// với fetch giả trả về file mẫu trong fixtures/media.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { youtubeVideoId } from "../../extension/shared/youtube.js";
import { runDash } from "../../extension/offscreen/engine.js";
import { boxes } from "../../extension/shared/mp4merge.js";

const load = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/media/${name}.mp4`, import.meta.url)));

test("youtubeVideoId: các dạng link YouTube", () => {
  const id = "dQw4w9WgXcQ";
  for (const url of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://m.youtube.com/watch?v=${id}&t=30s`,
    `https://music.youtube.com/watch?v=${id}&list=RD`,
    `https://youtu.be/${id}?si=abc`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}?autoplay=1`,
    `https://www.youtube-nocookie.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`,
  ]) assert.equal(youtubeVideoId(url), id, url);
  for (const url of [
    "https://www.youtube.com/", "https://www.youtube.com/@kenh", "https://www.youtube.com/watch?v=ngan",
    "https://rr1---sn-abc.googlevideo.com/videoplayback?id=o-xyz", "https://notyoutube.com/watch?v=dQw4w9WgXcQ", "rác",
  ]) assert.equal(youtubeVideoId(url), "", url);
});

// ================= chạy thử bộ máy tải =================

function fakeCtl() {
  const logs = [], hosts = [], progress = [];
  return {
    logs, hosts, progress,
    ctl: {
      signal: new AbortController().signal,
      progress: (p) => progress.push(p),
      log: (l) => logs.push(l),
      stopRequested: () => false,
      allowHosts: async (h, opts) => { hosts.push({ h, opts }); },
    },
  };
}

/** fetch giả: routes = {url (không query range) -> Uint8Array | object (JSON) | number (mã HTTP)}. */
function withFetch(routes, fn) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts = {}) => {
    seen.push({ url, opts });
    const u = new URL(url);
    const range = u.searchParams.get("range") || /bytes=(\d+-\d+)/.exec(opts.headers?.Range || "")?.[1];
    u.searchParams.delete("range");
    const body = routes[u.toString()] ?? routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "number") return new Response("", { status: body });
    if (!(body instanceof Uint8Array)) return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
    if (!range) return new Response(body, { status: 200, headers: { "content-length": String(body.length) } });
    const [a, b] = range.split("-").map(Number);
    return new Response(body.slice(a, b + 1), { status: 206 });
  };
  return fn(seen).finally(() => { globalThis.fetch = real; });
}

async function trackHandlers(blob) {
  const u = new Uint8Array(await blob.arrayBuffer());
  const top = boxes(u);
  assert.equal(top.reduce((s, b) => s + b.size, 0), u.length, "box phủ kín file");
  const moov = top.find((b) => b.type === "moov");
  const handlers = [];
  for (const trak of boxes(u, moov.start + moov.hdr, moov.end).filter((b) => b.type === "trak")) {
    const mdia = boxes(u, trak.start + trak.hdr, trak.end).find((b) => b.type === "mdia");
    const hdlr = boxes(u, mdia.start + mdia.hdr, mdia.end).find((b) => b.type === "hdlr");
    handlers.push(String.fromCharCode(...u.slice(hdlr.start + 16, hdlr.start + 20)));
  }
  return handlers.sort();
}

test("runDash: SegmentBase (cả file hình + cả file tiếng) → ghép một MP4", async () => {
  const v = load("v-frag-sidx"), a = load("a-frag-sidx");
  const mpdUrl = "https://cdn.example.com/m/manifest.mpd";
  const mpd = `<MPD type="static" mediaPresentationDuration="PT2S"><Period>
    <AdaptationSet mimeType="video/mp4"><Representation id="v" bandwidth="100000" height="120" codecs="avc1.64000c"><BaseURL>v.mp4</BaseURL><SegmentBase indexRange="0-1"/></Representation></AdaptationSet>
    <AdaptationSet mimeType="audio/mp4"><Representation id="a" bandwidth="64000" codecs="mp4a.40.2"><BaseURL>a.mp4</BaseURL><SegmentBase indexRange="0-1"/></Representation></AdaptationSet>
  </Period></MPD>`;
  const { ctl, logs } = fakeCtl();
  await withFetch({ [mpdUrl]: mpd, "https://cdn.example.com/m/v.mp4": v, "https://cdn.example.com/m/a.mp4": a }, async () => {
    const blob = await runDash({ url: mpdUrl, maxHeight: 0 }, ctl);
    assert.deepEqual(await trackHandlers(blob), ["soun", "vide"]);
  });
  assert.ok(logs.some((l) => l.startsWith("DASH chọn 120p")));
});

test("runDash: SegmentList theo khoảng byte (init + mảnh) → MP4 phát được, có ContentProtection → DRM", async () => {
  const v = load("v-frag");
  const top = boxes(v);
  const moov = top.find((b) => b.type === "moov");
  const mpdUrl = "https://cdn.example.com/m/list.mpd";
  const segs = [];
  for (let i = top.indexOf(moov) + 1; i < top.length; i++) {
    if (top[i].type === "moof") segs.push(`<SegmentURL mediaRange="${top[i].start}-${top[i + 1].end - 1}"/>`);
  }
  const mpd = `<MPD mediaPresentationDuration="PT2S"><Period><AdaptationSet mimeType="video/mp4">
    <Representation id="v" bandwidth="1" height="120" codecs="avc1.64000c,mp4a.40.2"><BaseURL>v.mp4</BaseURL>
      <SegmentList><Initialization range="0-${moov.end - 1}"/>${segs.join("")}</SegmentList></Representation>
  </AdaptationSet></Period></MPD>`;
  const { ctl } = fakeCtl();
  await withFetch({ [mpdUrl]: mpd, "https://cdn.example.com/m/v.mp4": v }, async () => {
    const blob = await runDash({ url: mpdUrl, maxHeight: 0 }, ctl);
    const u = new Uint8Array(await blob.arrayBuffer());
    assert.deepEqual([...new Set(boxes(u).map((b) => b.type))].slice(0, 2), ["ftyp", "moov"]);
    assert.ok(boxes(u).filter((b) => b.type === "moof").length === segs.length);
  });

  const drm = mpd.replace("<AdaptationSet mimeType=\"video/mp4\">", "<AdaptationSet mimeType=\"video/mp4\"><ContentProtection schemeIdUri=\"urn:mpeg:dash:mp4protection:2011\"/>");
  await withFetch({ [mpdUrl]: drm }, async () => {
    await assert.rejects(runDash({ url: mpdUrl, maxHeight: 0 }, fakeCtl().ctl), (e) => e.code === "DRM");
  });
});
