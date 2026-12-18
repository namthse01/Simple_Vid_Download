// Luồng bị ngụy trang: playlist base64, mảnh .ts gắn phần đầu ảnh giả, playlist dựng trong trang
// (blob:), link video trong JSON của API (content/page-hook.js chạy trong sandbox vm), luồng host
// quảng cáo chỉ bị hạ ưu tiên chứ không bị bỏ.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { decodePlaylist, tsStart, stripTsPrefix } from "../../extension/shared/hls.js";
import { runHls } from "../../extension/offscreen/engine.js";
import { boxes } from "../../extension/shared/mp4merge.js";
import { pickBest, onStreamActivity, emptyTab } from "../../extension/background/selection.js";

const PLAYLIST = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg0.ts\n#EXT-X-ENDLIST\n";

test("decodePlaylist: base64 → chữ; không phải thì giữ nguyên", () => {
  const b64 = Buffer.from(PLAYLIST).toString("base64");
  assert.ok(b64.startsWith("I0VYVE0zVQ"));
  assert.equal(decodePlaylist(b64), PLAYLIST);
  assert.equal(decodePlaylist("\n" + b64.replace(/(.{20})/g, "$1\n") + "\n"), PLAYLIST, "base64 xuống dòng");
  assert.equal(decodePlaylist(PLAYLIST), PLAYLIST);
  assert.equal(decodePlaylist("<html>"), "<html>");
  assert.equal(decodePlaylist("I0VYVE0zVQ!!!rác"), "I0VYVE0zVQ!!!rác");
});

function tsPackets(n) {
  const u = new Uint8Array(188 * n);
  for (let i = 0; i < n; i++) { u[i * 188] = 0x47; u[i * 188 + 1] = 0x40; u[i * 188 + 5] = 0x47; }
  return u;
}

test("tsStart / stripTsPrefix: bỏ phần đầu PNG giả trước dữ liệu MPEG-TS", () => {
  const ts = tsPackets(6);
  assert.equal(tsStart(ts), 0);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(300).fill(0x47 ^ 1), 0x47]);
  const disguised = new Uint8Array(png.length + ts.length);
  disguised.set(png);
  disguised.set(ts, png.length);
  assert.equal(tsStart(disguised), png.length, "0x47 lẻ trong phần đầu giả không bị nhận nhầm");
  assert.deepEqual(stripTsPrefix(disguised), ts);
  assert.equal(stripTsPrefix(ts), ts, "đúng sẵn thì giữ nguyên mảng");
  assert.equal(tsStart(new Uint8Array(1000)), -1);
  assert.equal(tsStart(new Uint8Array(10)), -1);
});

// ================= playlist dựng trong trang (blob:) =================

function withFetch(routes, fn) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts = {}) => {
    seen.push(url);
    const body = routes[url];
    if (body === undefined) return new Response("", { status: 404 });
    const m = /bytes=(\d+)-(\d+)/.exec(opts.headers?.Range || "");
    if (!m) return new Response(body, { status: 200 });
    return new Response(body.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
  };
  return fn(seen).finally(() => { globalThis.fetch = real; });
}

test("runHls: playlist blob: dùng nội dung đã bắt, link tương đối giải theo địa chỉ frame", async () => {
  const v = new Uint8Array(readFileSync(new URL("./fixtures/media/v-frag.mp4", import.meta.url)));
  const top = boxes(v);
  const moov = top.find((b) => b.type === "moov");
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:2", `#EXT-X-MAP:URI="media/v.bin",BYTERANGE="${moov.end}@0"`];
  for (let i = 0; i < top.length; i++) {
    if (top[i].type !== "moof") continue;
    const end = top[i + 1].end;
    lines.push("#EXTINF:0.5,", `#EXT-X-BYTERANGE:${end - top[i].start}@${top[i].start}`, "media/v.bin");
  }
  // không có #EXT-X-ENDLIST: playlist trong trang không tải lại được → vẫn tải hết, không coi là live
  const text = lines.join("\n") + "\n";
  const logs = [];
  const ctl = {
    signal: new AbortController().signal, progress: () => {}, log: (l) => logs.push(l),
    stopRequested: () => false, allowHosts: async () => {},
  };
  await withFetch({ "https://player.example.net/embed/media/v.bin": v }, async (seen) => {
    const blob = await runHls({ url: "blob:https://player.example.net/1234", text, base: "https://player.example.net/embed/x.html", maxHeight: 0, live: false }, ctl);
    const out = new Uint8Array(await blob.arrayBuffer());
    const kinds = boxes(out).map((b) => b.type);
    assert.equal(kinds[1], "moov");
    assert.equal(kinds.filter((k) => k === "moof").length, top.filter((b) => b.type === "moof").length);
    assert.ok(seen.every((u) => u.startsWith("https://player.example.net/embed/media/")), "không tải blob:");
  });
  assert.ok(logs.some((l) => l.includes("dựng trong trang")));
});

// ================= page-hook.js trong sandbox =================

const flush = () => new Promise((r) => setTimeout(r, 20));

function hookWith(respond, { URLClass = URL } = {}) {
  const posted = [];
  const ctx = {
    console, URL: URLClass, Blob, TextDecoder, Response, Uint8Array, JSON, Promise, Set, String, Number, Math, atob, Object,
    location: { href: "https://site.example.com/watch/1" },
    postMessage: (m) => posted.push(m),
    XMLHttpRequest: class { open() {} send() {} addEventListener() {} },
    fetch: (url) => Promise.resolve(respond(url)),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../../extension/content/page-hook.js", import.meta.url), "utf8"), ctx);
  return { ctx, posted };
}

const resp = (url, body, headers = {}) => {
  const r = new Response(body, { status: 200, headers });
  Object.defineProperty(r, "url", { value: url });
  return r;
};

test("page-hook: link .m3u8 / .mpd / .mp4 trong JSON của API (kể cả https:\\/\\/ đã escape)", async () => {
  const api = "https://api.example.com/source?id=7";
  const json = '{"data":{"file":"https://cdn1.example.org/hls/abc/index.m3u8?token=xyz&e=1",'
    + '"backup":"https:\\/\\/cdn2.example.org\\/v\\/abc.mp4"},'
    + '"dash":"https://cdn3.example.org/d/manifest.mpd","thumb":"https://img.example.org/a.jpg"}';
  assert.ok(json.includes("https:\\/\\/cdn2"), "JSON có link escape");
  const { ctx, posted } = hookWith(() => resp(api, json, { "content-type": "application/json" }));
  await ctx.window.fetch(api);
  await flush();
  assert.deepEqual(posted.map((m) => [m.kind, m.url, m.via]).sort(), [
    ["DASH", "https://cdn3.example.org/d/manifest.mpd", "json"],
    ["HLS", "https://cdn1.example.org/hls/abc/index.m3u8?token=xyz&e=1", "json"],
    ["MP4", "https://cdn2.example.org/v/abc.mp4", "json"],
  ]);
});

test("page-hook: playlist HLS / base64 / manifest DASH ở link ngụy trang", async () => {
  const b64 = Buffer.from(PLAYLIST).toString("base64");
  const routes = {
    "https://x.example.com/a.png": resp("https://x.example.com/a.png", PLAYLIST, { "content-type": "text/plain" }),
    "https://x.example.com/b.txt": resp("https://x.example.com/b.txt", b64, { "content-type": "text/plain" }),
    "https://x.example.com/c": resp("https://x.example.com/c", '<?xml version="1.0"?>\n<MPD type="static"></MPD>', {}),
    "https://x.example.com/d.html": resp("https://x.example.com/d.html", "<html>#EXTM3U</html>", { "content-type": "text/html" }),
  };
  const { ctx, posted } = hookWith((u) => routes[u]);
  for (const u of Object.keys(routes)) await ctx.window.fetch(u);
  await flush();
  assert.deepEqual(posted.map((m) => [m.kind, m.url]).sort(), [
    ["DASH", "https://x.example.com/c"],
    ["HLS", "https://x.example.com/a.png"],
    ["HLS", "https://x.example.com/b.txt"],
  ]);
});

test("page-hook: playlist dựng bằng URL.createObjectURL → gửi kèm nội dung", async () => {
  let n = 0;
  class FakeURL extends URL {
    static createObjectURL() { return `blob:https://site.example.com/${++n}`; }
  }
  const { ctx, posted } = hookWith(() => resp("", ""), { URLClass: FakeURL });
  const url = ctx.URL.createObjectURL(new Blob([PLAYLIST], { type: "application/x-mpegurl" }));
  ctx.URL.createObjectURL(new Blob([new Uint8Array(100)], { type: "video/mp4" }));
  ctx.URL.createObjectURL(new Blob(["không phải playlist"], { type: "text/plain" }));
  await flush();
  assert.equal(posted.length, 1);
  assert.deepEqual({ ...posted[0] }, { __dcd: "stream", url, kind: "HLS", via: "content", text: PLAYLIST, base: "https://site.example.com/watch/1" });
});

test("page-hook: link có sẵn trong trang (<video>, <source>, og:video, script) báo ngay, chưa cần play", async () => {
  const el = (tagName, attrs = {}, o = {}) => ({
    tagName, src: "", type: "", textContent: "", muted: false, parentElement: null, ...o,
    getAttribute: (a) => attrs[a] ?? null,
    hasAttribute: (a) => a in attrs,
  });
  const preview = el("VIDEO", { src: "https://cdn.example.org/preview/teaser.mp4", loop: "", muted: "" });
  const videos = [
    el("VIDEO", { src: "/v/movie.mp4?sig=1" }),
    el("VIDEO", { "data-src": "https://cdn.example.org/lazy/clip.webm" }),
    el("VIDEO", { src: "https://cdn.example.org/stream.php?id=9" }),   // không đuôi → để webRequest lo
    el("VIDEO", { src: "blob:https://site.example.com/abc" }),
    preview,
  ];
  const sources = [
    el("SOURCE", { src: "https://cdn.example.org/s/master.m3u8" }, { parentElement: videos[0] }),
    el("SOURCE", { src: "https://cdn.example.org/preview/b.mp4" }, { parentElement: preview }),
  ];
  const scripts = [
    el("SCRIPT", {}, { textContent: 'jwplayer("p").setup({file:"https:\\/\\/cdn.example.org\\/hls\\/ep7\\/index.m3u8?t=1",ad:"https://ads.example.org/pre.mp4"});' }),
    el("SCRIPT", {}, { textContent: "const m = `https://cdn.example.org/d/manifest.mpd`;" }),
    el("SCRIPT", {}, { src: "https://site.example.com/app.js", textContent: '"https://x.example.org/a.m3u8"' }),
    el("SCRIPT", {}, { type: "text/template", textContent: '"https://x.example.org/tpl.m3u8"' }),
  ];
  const metas = [el("META", { property: "og:video", content: "https://cdn.example.org/og/full.mp4" })];
  const document = {
    readyState: "complete",
    documentElement: {},
    getElementsByTagName: (t) => ({ video: videos, source: sources, script: scripts })[t] || [],
    querySelectorAll: () => metas,
    addEventListener() {},
  };
  const posted = [];
  const ctx = {
    console, URL, Blob, TextDecoder, Response, Uint8Array, JSON, Promise, Set, String, Number, Math, atob, Object,
    location: { href: "https://site.example.com/watch/1" },
    postMessage: (m) => posted.push(m),
    XMLHttpRequest: class { open() {} send() {} addEventListener() {} },
    document,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../../extension/content/page-hook.js", import.meta.url), "utf8"), ctx);
  assert.deepEqual(posted.map((m) => [m.kind, m.url, m.via]).sort(), [
    ["DASH", "https://cdn.example.org/d/manifest.mpd", "dom"],
    ["HLS", "https://cdn.example.org/hls/ep7/index.m3u8?t=1", "dom"],
    ["HLS", "https://cdn.example.org/s/master.m3u8", "dom"],
    ["MP4", "https://cdn.example.org/lazy/clip.webm", "dom"],
    ["MP4", "https://cdn.example.org/og/full.mp4", "dom"],
    ["MP4", "https://site.example.com/v/movie.mp4?sig=1", "dom"],
  ]);
});

// ================= quảng cáo =================

const S = (id, o = {}) => ({ id, kind: "MP4", url: `https://h/${id}.mp4`, frameId: 0, note: "", height: 0, durationSec: 0, videoId: "", progressive: false, bytes: 0, contentLength: 0, lastActivity: 0, firstSeen: 0, live: false, sessionRef: "", ...o });

test("luồng host quảng cáo: không tự chọn khi còn video khác, vẫn chọn được khi chỉ có nó", () => {
  const ad = S("ad", { kind: "HLS", ad: true });
  const movie = S("movie", { lastActivity: 5 });
  assert.equal(pickBest([ad, movie]).id, "movie", "HLS quảng cáo không thắng MP4 thật");
  assert.equal(pickBest([ad]).id, "ad", "chỉ có nó thì vẫn chọn (host quảng cáo có khi là máy chủ video)");
  assert.equal(pickBest([ad, S("a", { kind: "AUDIO" })]).id, "ad");

  let st = { ...emptyTab(1), streams: [movie, ad], activeId: "movie", chosenId: "movie" };
  st = onStreamActivity(st, "ad", true);
  assert.equal(st.chosenId, "movie", "pre-roll đang phát không giành lựa chọn");
  st = onStreamActivity({ ...emptyTab(1), streams: [ad] }, "ad", true);
  assert.equal(st.chosenId, "ad");
});
