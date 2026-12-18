// Bộ đọc playlist HLS (extension/shared/hls.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as H from "../../extension/shared/hls.js";

const MASTER = `﻿#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Tiếng Việt",LANGUAGE="vi",DEFAULT=YES,URI="audio/vi.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",URI="audio/en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
360/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aud"
720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
https://cdn2.example.com/1080/index.m3u8?token=a,b
`;

test("isPlaylist / isMaster", () => {
  assert.equal(H.isPlaylist(MASTER), true);
  assert.equal(H.isPlaylist("  \n#EXTM3U\n"), true);
  assert.equal(H.isPlaylist("<html>"), false);
  assert.equal(H.isMaster(MASTER), true);
  assert.equal(H.isMaster("#EXTM3U\n#EXTINF:4,\na.ts"), false);
});

test("parseMaster: chất lượng, link tương đối, tiếng riêng", () => {
  const m = H.parseMaster(MASTER, "https://cdn.example.com/movie/master.m3u8");
  assert.equal(m.variants.length, 3);
  assert.deepEqual(m.variants.map((v) => v.height), [360, 720, 1080]);
  assert.equal(m.variants[0].url, "https://cdn.example.com/movie/360/index.m3u8");
  assert.equal(m.variants[2].url, "https://cdn2.example.com/1080/index.m3u8?token=a,b");
  assert.equal(m.variants[1].codecs, "avc1.4d401f,mp4a.40.2");
  assert.equal(m.audio.length, 2);
  assert.equal(m.audio[0].url, "https://cdn.example.com/movie/audio/vi.m3u8");
  assert.equal(H.pickAudio(m, m.variants[1]).name, "Tiếng Việt");
  assert.equal(H.pickAudio(m, m.variants[0]), null);
});

test("phoneCodecs: chỉ H.264 + AAC / MP3; rỗng = không biết → được", () => {
  assert.equal(H.phoneCodecs(""), true);
  assert.equal(H.phoneCodecs("avc1.640028,mp4a.40.2"), true);
  assert.equal(H.phoneCodecs("avc3.4d401f, mp4a.40.5"), true);
  assert.equal(H.phoneCodecs("mp4a.69"), true);
  assert.equal(H.phoneCodecs("hvc1.2.4.L123.B0,mp4a.40.2"), false);
  assert.equal(H.phoneCodecs("avc1.640028,ec-3"), false);
  assert.equal(H.phoneCodecs("av01.0.08M.08"), false);
  assert.equal(H.phoneCodecs("avc1.640028,opus"), false);
});

test("pickVariant compat (điện thoại): ưu tiên bản H.264 dù HEVC cao hơn", () => {
  const vs = [
    { url: "hevc", height: 2160, bandwidth: 9e6, codecs: "hvc1.2.4.L150.B0,mp4a.40.2" },
    { url: "h264-1080", height: 1080, bandwidth: 6e6, codecs: "avc1.640028,mp4a.40.2" },
    { url: "h264-720", height: 720, bandwidth: 3e6, codecs: "avc1.4d401f,mp4a.40.2" },
  ];
  assert.equal(H.pickVariant(vs, 0).url, "hevc");
  assert.equal(H.pickVariant(vs, 0, { compat: true }).url, "h264-1080");
  assert.equal(H.pickVariant(vs, 720, { compat: true }).url, "h264-720");
  assert.equal(H.pickVariant([vs[0]], 0, { compat: true }).url, "hevc", "không có H.264 → vẫn lấy bản có");
});

test("pickVariant: cao nhất không vượt giới hạn; không có thì lấy thấp nhất", () => {
  const { variants } = H.parseMaster(MASTER, "https://x/");
  assert.equal(H.pickVariant(variants, 0).height, 1080);
  assert.equal(H.pickVariant(variants, 1080).height, 1080);
  assert.equal(H.pickVariant(variants, 720).height, 720);
  assert.equal(H.pickVariant(variants, 480).height, 360);
  assert.equal(H.pickVariant(variants, 240).height, 360);
  assert.equal(H.pickVariant([], 720), null);
});

test("parseMedia: mảnh, khoá AES-128, IV, endlist, tổng thời lượng", () => {
  const text = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXT-X-MEDIA-SEQUENCE:7
#EXT-X-KEY:METHOD=AES-128,URI="key.bin"
#EXTINF:10.0,
seg7.ts
#EXTINF:9.5,
seg8.png
#EXT-X-KEY:METHOD=AES-128,URI="https://k.example.com/k2",IV=0x000102030405060708090A0B0C0D0E0F
#EXTINF:4,
seg9.ts
#EXT-X-KEY:METHOD=NONE
#EXT-X-DISCONTINUITY
#EXTINF:3,
ad.ts
#EXT-X-ENDLIST`;
  const m = H.parseMedia(text, "https://cdn.example.com/p/index.m3u8");
  assert.equal(m.segments.length, 4);
  assert.equal(m.endList, true);
  assert.equal(m.targetDuration, 10);
  assert.equal(m.totalDuration, 26.5);
  assert.equal(m.unsupportedKey, "");
  const [a, b, c, d] = m.segments;
  assert.equal(a.url, "https://cdn.example.com/p/seg7.ts");
  assert.equal(a.seq, 7);
  assert.equal(b.seq, 8);
  assert.equal(a.key.url, "https://cdn.example.com/p/key.bin");
  assert.equal(a.key.iv, null);
  assert.deepEqual([...c.key.iv], Array.from({ length: 16 }, (_, i) => i));
  assert.equal(d.key, null);
  assert.equal(d.discontinuity, true);
  assert.equal(H.segmentsAreFmp4(m), false);
});

test("parseMedia: live (không ENDLIST), SAMPLE-AES báo không giải được", () => {
  const m = H.parseMedia(`#EXTM3U
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://abc",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:6,
a.ts`, "https://x/");
  assert.equal(m.endList, false);
  assert.equal(m.unsupportedKey, "SAMPLE-AES");
});

test("parseMedia: fMP4 với EXT-X-MAP và BYTERANGE nối tiếp", () => {
  const m = H.parseMedia(`#EXTM3U
#EXT-X-MAP:URI="main.mp4",BYTERANGE="720@0"
#EXTINF:4,
#EXT-X-BYTERANGE:1000@720
main.mp4
#EXTINF:4,
#EXT-X-BYTERANGE:2000
main.mp4
#EXT-X-ENDLIST`, "https://cdn.example.com/v/");
  assert.equal(H.segmentsAreFmp4(m), true);
  assert.deepEqual(m.segments[0].map.byteRange, { offset: 0, length: 720 });
  assert.deepEqual(m.segments[0].byteRange, { offset: 720, length: 1000 });
  assert.deepEqual(m.segments[1].byteRange, { offset: 1720, length: 2000 });
});

test("ivFor: số thứ tự mảnh thành 16 byte big-endian", () => {
  assert.deepEqual([...H.ivFor(0)], new Array(16).fill(0));
  const iv = H.ivFor(258);
  assert.equal(iv[15], 2);
  assert.equal(iv[14], 1);
  assert.equal(iv[13], 0);
});
