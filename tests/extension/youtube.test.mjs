// YouTube (extension/shared/youtube.js) + chạy thử bộ máy tải (offscreen/engine.js: runYoutube, runDash)
// với fetch giả trả về file mẫu trong fixtures/media.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { youtubeVideoId, pickYoutubeFormats, chunkUrls, unplayableReason, playerRequest, CLIENTS } from "../../extension/shared/youtube.js";
import { runYoutube, runDash } from "../../extension/offscreen/engine.js";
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

const fmt = (o) => ({ url: `https://rr1---sn-x.googlevideo.com/videoplayback?itag=${o.itag}`, ...o });

test("pickYoutubeFormats: ≤ chất lượng, avc1 trước av01, tiếng mặc định, bỏ định dạng cần giải chữ ký", () => {
  const sd = {
    adaptiveFormats: [
      fmt({ itag: 137, mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080, fps: 30, bitrate: 4e6 }),
      fmt({ itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', height: 1080, fps: 30, bitrate: 2e6 }),
      fmt({ itag: 299, mimeType: 'video/mp4; codecs="avc1.64002a"', height: 1080, fps: 60, bitrate: 6e6 }),
      fmt({ itag: 136, mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 720, fps: 30, bitrate: 2e6 }),
      fmt({ itag: 248, mimeType: 'video/webm; codecs="vp9"', height: 1080, fps: 30, bitrate: 3e6 }),
      { itag: 401, mimeType: 'video/mp4; codecs="av01.0.12M.08"', height: 2160, signatureCipher: "s=abc&url=..." },
      fmt({ itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 130e3, audioTrack: { audioIsDefault: true } }),
      fmt({ itag: 141, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 260e3, audioTrack: { audioIsDefault: false } }),
      fmt({ itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 160e3 }),
    ],
    formats: [fmt({ itag: 18, mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', height: 360 })],
  };
  let p = pickYoutubeFormats(sd, 0);
  assert.equal(p.video.itag, 299, "4K cần giải chữ ký bị bỏ; 1080p60 avc1 thắng");
  assert.equal(p.audio.itag, 140, "track tiếng mặc định thắng track lồng tiếng bitrate cao hơn");
  assert.equal(p.progressive, null);
  assert.equal(pickYoutubeFormats(sd, 720).video.itag, 136);
  assert.equal(pickYoutubeFormats(sd, 480).video.itag, 136, "không bản nào vừa → bản thấp nhất");

  const progOnly = pickYoutubeFormats({ adaptiveFormats: [], formats: sd.formats }, 0);
  assert.equal(progOnly.video, null);
  assert.equal(progOnly.progressive.itag, 18);
  assert.deepEqual(pickYoutubeFormats(undefined, 0), { video: null, audio: null, progressive: null });
});

test("chunkUrls / unplayableReason / playerRequest", () => {
  assert.deepEqual(chunkUrls("https://g/v?a=1", 25, 10).map((c) => c.url),
    ["https://g/v?a=1&range=0-9", "https://g/v?a=1&range=10-19", "https://g/v?a=1&range=20-24"]);
  assert.deepEqual(chunkUrls("https://g/v", 0), [{ url: "https://g/v" }]);
  assert.equal(unplayableReason({ playabilityStatus: { status: "OK" } }), "");
  assert.equal(unplayableReason({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in" } }), "LOGIN_REQUIRED: Sign in");
  const body = playerRequest(CLIENTS[0], "dQw4w9WgXcQ");
  assert.equal(body.videoId, "dQw4w9WgXcQ");
  assert.equal(body.context.client.clientName, CLIENTS[0].client.clientName);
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

const YT_API = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
const GV_V = "https://rr1---sn-x.googlevideo.com/videoplayback?itag=137&c=ANDROID_VR";
const GV_A = "https://rr1---sn-x.googlevideo.com/videoplayback?itag=140&c=ANDROID_VR";

test("runYoutube: hỏi player API, tải hình + tiếng theo khúc, ghép thành một MP4 hai track", async () => {
  const v = load("v-frag-sidx"), a = load("a-frag-sidx");
  const player = {
    playabilityStatus: { status: "OK" },
    videoDetails: { title: "Video thử / mẫu", isLive: false },
    streamingData: {
      adaptiveFormats: [
        { itag: 137, url: GV_V, mimeType: 'video/mp4; codecs="avc1.640028"', height: 120, fps: 30, bitrate: 1e5, contentLength: String(v.length) },
        { itag: 140, url: GV_A, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 1e5, contentLength: String(a.length) },
      ],
    },
  };
  const { ctl, logs, hosts, progress } = fakeCtl();
  await withFetch({ [YT_API]: player, [GV_V]: v, [GV_A]: a }, async (seen) => {
    const blob = await runYoutube({ videoId: "dQw4w9WgXcQ", maxHeight: 0, live: false, chunkSize: 1000 }, ctl);
    assert.deepEqual(await trackHandlers(blob), ["soun", "vide"]);
    const api = seen.find((s) => s.url === YT_API);
    assert.equal(api.opts.credentials, "omit", "không gửi cookie trình duyệt");
    assert.equal(JSON.parse(api.opts.body).context.client.clientName, "ANDROID_VR");
    const chunks = seen.filter((s) => s.url.startsWith(GV_V));
    assert.equal(chunks.length, Math.ceil(v.length / 1000), "chia khúc 1000 byte");
    assert.ok(chunks.every((s) => s.opts.credentials === "omit"));
  });
  assert.ok(progress.some((p) => p.title === "Video thử / mẫu"), "báo tiêu đề thật");
  assert.ok(hosts.some((x) => x.opts?.userAgent === CLIENTS[0].userAgent), "gắn User-Agent của client");
  assert.ok(logs.some((l) => l.includes("itag 137")));
});

test("runYoutube: client đầu bị chặn, client sau không có HLS → lỗi gom đủ lý do", async () => {
  const { ctl } = fakeCtl();
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify(calls === 1
      ? { playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you're not a bot" } }
      : { playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: [] } }), { status: 200 });
  };
  try {
    await assert.rejects(runYoutube({ videoId: "dQw4w9WgXcQ", maxHeight: 0, live: false }, ctl), (e) => {
      assert.equal(e.code, "DOWNLOAD_FAILED");
      assert.match(e.detail, /android_vr: LOGIN_REQUIRED/);
      assert.match(e.detail, /ios: không có playlist HLS/);
      return true;
    });
  } finally { globalThis.fetch = real; }
  assert.equal(calls, CLIENTS.length);
});

test("runYoutube: phim có DRM → DRM, không thử tải", async () => {
  const { ctl } = fakeCtl();
  await withFetch({ [YT_API]: { playabilityStatus: { status: "OK" }, streamingData: { licenseInfos: [{}], adaptiveFormats: [] } } }, async () => {
    await assert.rejects(runYoutube({ videoId: "dQw4w9WgXcQ", maxHeight: 0, live: false }, ctl), (e) => e.code === "DRM");
  });
});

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
