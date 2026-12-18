// Bộ đọc DASH (extension/shared/dash.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseXml, parseMpd, pickDash, isoDuration, byteRange, fillTemplate } from "../../extension/shared/dash.js";

const BASE = "https://cdn.example.com/v/123/manifest.mpd";

test("isoDuration / byteRange / fillTemplate", () => {
  assert.equal(isoDuration("PT1H2M3.5S"), 3723.5);
  assert.equal(isoDuration("PT0S"), 0);
  assert.equal(isoDuration("P1DT1S"), 86401);
  assert.equal(isoDuration("rác"), 0);
  assert.deepEqual(byteRange("100-199"), { offset: 100, length: 100 });
  assert.equal(byteRange(""), null);
  assert.equal(fillTemplate("$RepresentationID$/seg-$Number%05d$.m4s?x=$$", { RepresentationID: "v1", Number: 7 }), "v1/seg-00007.m4s?x=$");
  assert.equal(fillTemplate("t-$Time$-$Bandwidth$.m4s", { Time: 9000, Bandwidth: 800000 }), "t-9000-800000.m4s");
});

test("parseXml: namespace, comment, CDATA, entity, thẻ tự đóng", () => {
  const x = parseXml(`<?xml version="1.0"?><!-- c --><a:MPD xmlns:a="u" b='1&amp;2'><X/><Y>t&lt;<![CDATA[<z>]]></Y></a:MPD>`);
  const mpd = x.children[0];
  assert.equal(mpd.name, "MPD");
  assert.equal(mpd.attrs.b, "1&2");
  assert.deepEqual(mpd.children.map((c) => c.name), ["X", "Y"]);
  assert.equal(mpd.children[1].text, "t<<z>");
});

const TEMPLATE_NUMBER = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S" minBufferTime="PT2S">
  <Period>
    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">
      <SegmentTemplate timescale="1000" duration="4000" startNumber="1"
        initialization="video/$RepresentationID$/init.mp4" media="video/$RepresentationID$/seg-$Number$.m4s"/>
      <Representation id="360p" bandwidth="800000" width="640" height="360" codecs="avc1.4d401e"/>
      <Representation id="720p" bandwidth="2500000" width="1280" height="720" codecs="avc1.4d401f"/>
      <Representation id="1080p" bandwidth="5000000" width="1920" height="1080" codecs="avc1.640028"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" lang="en">
      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>
      <SegmentTemplate timescale="48000" duration="192000" initialization="audio/init.mp4" media="audio/$Number%03d$.m4s"/>
      <Representation id="a128" bandwidth="128000" codecs="mp4a.40.2"/>
      <Representation id="a64" bandwidth="64000" codecs="mp4a.40.5"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" lang="fr">
      <SegmentTemplate timescale="48000" duration="192000" initialization="audio-fr/init.mp4" media="audio-fr/$Number$.m4s"/>
      <Representation id="fr" bandwidth="256000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
</MPD>`;

test("SegmentTemplate $Number$ + duration: đủ số mảnh, URL tương đối giải theo .mpd", () => {
  const mpd = parseMpd(TEMPLATE_NUMBER, BASE);
  assert.equal(mpd.live, false);
  assert.equal(mpd.duration, 10);
  assert.equal(mpd.videos.length, 3);
  const v = mpd.videos.find((r) => r.id === "720p");
  assert.equal(v.init.url, "https://cdn.example.com/v/123/video/720p/init.mp4");
  assert.equal(v.segments.length, 3);   // 10 s / 4 s → 3 mảnh
  assert.equal(v.segments[2].url, "https://cdn.example.com/v/123/video/720p/seg-3.m4s");
  const a = mpd.audios.find((r) => r.id === "a128");
  assert.equal(a.segments.length, 3);
  assert.equal(a.segments[0].url, "https://cdn.example.com/v/123/audio/001.m4s");
});

test("pickDash: ≤ chất lượng, tiếng mặc định (Role main) bitrate cao nhất", () => {
  const mpd = parseMpd(TEMPLATE_NUMBER, BASE);
  assert.equal(pickDash(mpd, 0).video.id, "1080p");
  assert.equal(pickDash(mpd, 720).video.id, "720p");
  assert.equal(pickDash(mpd, 240).video.id, "360p", "không bản nào vừa → bản thấp nhất");
  assert.equal(pickDash(mpd, 0).audio.id, "a128", "track main thắng track fr dù fr bitrate cao hơn");
});

test("pickDash compat (điện thoại): bỏ HEVC / AV1 / Opus khi có H.264 / AAC", () => {
  const xml = `<MPD type="static" mediaPresentationDuration="PT10S"><Period><BaseURL>https://cdn.example.com/</BaseURL>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <Representation id="av1" codecs="av01.0.08M.08" bandwidth="3000000" height="1080"><BaseURL>av1.mp4</BaseURL></Representation>
      <Representation id="hevc" codecs="hvc1.1.6.L120.90" bandwidth="4000000" height="1080"><BaseURL>hevc.mp4</BaseURL></Representation>
      <Representation id="h264" codecs="avc1.640028" bandwidth="5000000" height="720"><BaseURL>h264.mp4</BaseURL></Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4">
      <Representation id="opus" codecs="opus" bandwidth="160000"><BaseURL>opus.mp4</BaseURL></Representation>
      <Representation id="aac" codecs="mp4a.40.2" bandwidth="128000"><BaseURL>aac.mp4</BaseURL></Representation>
    </AdaptationSet></Period></MPD>`;
  const mpd = parseMpd(xml, BASE);
  assert.equal(pickDash(mpd, 0).video.id, "hevc", "bình thường: cao nhất");
  assert.equal(pickDash(mpd, 0).audio.id, "opus");
  const phone = pickDash(mpd, 0, { compat: true });
  assert.equal(phone.video.id, "h264");
  assert.equal(phone.audio.id, "aac");
  // không có bản H.264 nào → vẫn tải (ứng dụng chuyển định dạng sau)
  const onlyHevc = { ...mpd, videos: mpd.videos.filter((r) => r.id !== "h264") };
  assert.equal(pickDash(onlyHevc, 0, { compat: true }).video.id, "hevc");
});

test("SegmentTimeline $Time$ có r (lặp) và r=-1 (tới hết Period)", () => {
  const xml = `<MPD type="static" mediaPresentationDuration="PT12S"><Period><BaseURL>https://edge.example.net/x/</BaseURL>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <Representation id="v" bandwidth="1" height="480">
        <SegmentTemplate timescale="90000" initialization="i-$RepresentationID$.mp4" media="s-$Time$.m4s">
          <SegmentTimeline><S t="0" d="180000" r="2"/><S d="90000"/><S d="180000" r="-1"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet></Period></MPD>`;
  const v = parseMpd(xml, BASE).videos[0];
  assert.equal(v.init.url, "https://edge.example.net/x/i-v.mp4");
  // 3×2 s + 1 s = 7 s, rồi 2 s lặp tới 12 s → thêm 3 mảnh (7→9→11→13)
  assert.deepEqual(v.segments.map((s) => s.url.split("/").pop()),
    ["s-0.m4s", "s-180000.m4s", "s-360000.m4s", "s-540000.m4s", "s-630000.m4s", "s-810000.m4s", "s-990000.m4s"]);
});

test("SegmentList có khoảng byte; SegmentBase = cả file", () => {
  const xml = `<MPD mediaPresentationDuration="PT4S"><Period>
    <AdaptationSet mimeType="video/mp4">
      <Representation id="v" bandwidth="1" height="720"><BaseURL>video.mp4</BaseURL>
        <SegmentList><Initialization sourceURL="video.mp4" range="0-799"/>
          <SegmentURL media="video.mp4" mediaRange="800-1999"/><SegmentURL media="video.mp4" mediaRange="2000-2999"/></SegmentList>
      </Representation>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4">
      <Representation id="a" bandwidth="1"><BaseURL>https://other.example.org/audio.m4a</BaseURL><SegmentBase indexRange="700-899"/></Representation>
    </AdaptationSet></Period></MPD>`;
  const mpd = parseMpd(xml, BASE);
  const v = mpd.videos[0];
  assert.deepEqual(v.init, { url: "https://cdn.example.com/v/123/video.mp4", byteRange: { offset: 0, length: 800 } });
  assert.deepEqual(v.segments.map((s) => s.byteRange), [{ offset: 800, length: 1200 }, { offset: 2000, length: 1000 }]);
  const a = mpd.audios[0];
  assert.equal(a.init, null);
  assert.deepEqual(a.segments, [{ url: "https://other.example.org/audio.m4a", byteRange: null }]);
});

test("DRM, WebM, live, hình có sẵn tiếng", () => {
  const drm = parseMpd(`<MPD mediaPresentationDuration="PT4S"><Period><AdaptationSet mimeType="video/mp4">
    <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
    <Representation id="v" height="720" bandwidth="1"/></AdaptationSet></Period></MPD>`, BASE);
  assert.equal(drm.drm, true);
  assert.equal(pickDash(drm).reason, "drm");

  const webm = parseMpd(`<MPD mediaPresentationDuration="PT4S"><Period><AdaptationSet mimeType="video/webm">
    <Representation id="v" height="720" bandwidth="1" codecs="vp9"/></AdaptationSet></Period></MPD>`, BASE);
  assert.equal(pickDash(webm).reason, "webm");

  assert.equal(parseMpd(`<MPD type="dynamic"><Period/></MPD>`, BASE).live, true);

  const muxed = parseMpd(`<MPD mediaPresentationDuration="PT4S"><Period><AdaptationSet mimeType="video/mp4">
    <Representation id="v" height="480" bandwidth="1" codecs="avc1.42c01e,mp4a.40.2"/></AdaptationSet></Period></MPD>`, BASE);
  const p = pickDash(muxed);
  assert.equal(p.video.id, "v");
  assert.equal(p.audio, null);

  assert.throws(() => parseMpd("<html></html>", BASE));
});

test("nhiều Period: lấy Period dài nhất (bỏ quảng cáo chèn)", () => {
  const xml = `<MPD mediaPresentationDuration="PT65S">
    <Period id="ad" start="PT0S" duration="PT5S"><AdaptationSet mimeType="video/mp4"><Representation id="ad" height="720" bandwidth="1"><BaseURL>ad.mp4</BaseURL></Representation></AdaptationSet></Period>
    <Period id="main" start="PT5S"><AdaptationSet mimeType="video/mp4"><Representation id="main" height="720" bandwidth="1"><BaseURL>main.mp4</BaseURL></Representation></AdaptationSet></Period>
  </MPD>`;
  const mpd = parseMpd(xml, BASE);
  assert.equal(mpd.duration, 60);
  assert.equal(mpd.videos[0].id, "main");
});
