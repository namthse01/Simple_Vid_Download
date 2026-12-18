// sniffer.js chạy hết bộ URL mẫu — khoá hành vi port từ MediaSniffer.cs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as S from "../../extension/background/sniffer.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/urls.json", import.meta.url), "utf8"));

for (const c of fx.streams) {
  test(`luồng: ${c.name}`, () => {
    const e = c.expect;
    const stripped = S.stripRange(c.url);
    assert.equal(stripped, e.stripped, "stripRange");
    assert.equal(S.shouldSkip(stripped), e.skip, "shouldSkip (lọc quảng cáo bật)");
    if ("skipNoAdFilter" in e)
      assert.equal(S.shouldSkip(stripped, { adFilter: false }), e.skipNoAdFilter, "shouldSkip (lọc quảng cáo tắt)");
    if (e.skip && !("kind" in e)) return;

    let kind = S.kindFromUrl(stripped);
    if (kind === S.MP4 && S.looksLikeAudio(stripped)) kind = S.AUDIO;
    assert.equal(kind, e.kind, "kind");
    if (e.skip) return;

    assert.equal(S.qualityNote(stripped), e.note, "qualityNote");
    assert.equal(S.videoId(stripped), e.videoId, "videoId");
    assert.equal(S.durationSeconds(stripped), e.durationSec, "durationSeconds");
    assert.equal(S.isProgressive(stripped), e.progressive, "isProgressive");
    assert.equal(S.looksLikeAudio(stripped), e.audio, "looksLikeAudio");
    assert.equal(S.isEmbedPage(stripped), !!e.embed, "isEmbedPage");
    if ("rangeLength" in e) {
      assert.equal(S.rangeLength(c.url), e.rangeLength, "rangeLength");
      assert.equal(S.isSubstantial(S.rangeLength(c.url)), e.substantial, "isSubstantial");
      assert.equal(S.isRangeChunk(c.url), e.rangeLength !== -1, "isRangeChunk");
    }
  });
}

test("rangeLength hiểu cả tham số Facebook lẫn header Range", () => {
  for (const r of fx.ranges) {
    const len = S.rangeLength(r.url, r.header);
    assert.equal(len, r.length, `${r.url} ${r.header}`);
    assert.equal(S.isSubstantial(len), r.substantial, `substantial ${r.url} ${r.header}`);
  }
});

test("isSubstantial: ngưỡng 16 KiB, -1 (cả file) là đáng kể", () => {
  assert.equal(S.SUBSTANTIAL_BYTES, 16384);
  assert.equal(S.isSubstantial(16383), false);
  assert.equal(S.isSubstantial(16384), true);
  assert.equal(S.isSubstantial(-1), true);
  assert.equal(S.isSubstantial(0), false);
});

test("stripRange: xoá tham số đầu thì & kế thành ?", () => {
  assert.equal(S.stripRange("https://a/v.mp4?bytestart=1&byteend=2&x=1"), "https://a/v.mp4?x=1");
  assert.equal(S.stripRange("https://a/v.mp4?bytestart=1&byteend=2"), "https://a/v.mp4");
  assert.equal(S.stripRange("https://a/v.mp4?x=1"), "https://a/v.mp4?x=1");
  assert.equal(S.stripRange(""), "");
});

test("kindFromContentType", () => {
  for (const c of fx.contentTypes) assert.equal(S.kindFromContentType(c.ct), c.kind, c.ct);
  assert.equal(S.kindFromContentType(undefined), null);
});

for (const p of fx.pages) {
  test(`idsInPageUrl: ${p.name}`, () => {
    const ids = S.idsInPageUrl(p.url);
    for (const id of p.ids) assert.ok(ids.has(id), `thiếu ${id} trong ${[...ids]}`);
    if (p.ids.length === 0) assert.equal(ids.size, 0);
  });
}

test("idsInPageUrl giải được mã story từ base64", () => {
  assert.ok(S.idsInPageUrl("https://www.facebook.com/stories/123/UzpfSVNDOjQ1NDkzNjU5NTg2MzEyNTI=").has("4549365958631252"));
});

test("safeFileName: bỏ ký tự cấm, gộp khoảng trắng, cắt 120 ký tự", () => {
  for (const f of fx.fileNames) assert.equal(S.safeFileName(f.in), f.out, JSON.stringify(f.in));
  const long = "a".repeat(130);
  assert.equal(S.safeFileName(long).length, 120);
  assert.equal(S.safeFileName("x ".repeat(80)).length <= 120, true);
  assert.equal(S.safeFileName(null), "");
});

test("qualityNote / noteHeight", () => {
  assert.equal(S.noteHeight("720p"), 720);
  assert.equal(S.noteHeight("360p trọn bộ"), 360);
  assert.equal(S.noteHeight(""), 0);
});

test("efg hỏng không làm sập", () => {
  const u = "https://x.fbcdn.net/v.mp4?efg=%%%";
  assert.equal(S.decodeEfg(u), "");
  assert.equal(S.videoId(u), "");
  assert.equal(S.durationSeconds(u), 0);
  assert.equal(S.qualityNote(u), "");
});

test("isPageOnlyStream: link YouTube (googlevideo) chỉ tải được theo link trang", () => {
  assert.equal(S.isPageOnlyStream("https://rr3---sn-abc.googlevideo.com/videoplayback?expire=1&itag=22"), true);
  assert.equal(S.isPageOnlyStream("https://video.xx.fbcdn.net/v/a.mp4"), false);
  assert.equal(S.isPageOnlyStream("https://evilgooglevideo.com/videoplayback"), false);
});

test("mediaSignature: nhận file media, mảnh rời, và rác", () => {
  const hex = (h) => Uint8Array.from(Buffer.from(h, "hex"));
  assert.equal(S.mediaSignature(hex("0000001866747970")), "media");          // ....ftyp
  assert.equal(S.mediaSignature(hex("1a45dfa3a3428681")), "media");          // WebM
  assert.equal(S.mediaSignature(hex("4740110010000000")), "media");          // MPEG-TS
  assert.equal(S.mediaSignature(hex("494433040000000a")), "media");          // MP3 ID3
  assert.equal(S.mediaSignature(hex("000000206d6f6f66")), "fragment");       // ....moof
  assert.equal(S.mediaSignature(hex("0000001873696478")), "fragment");       // ....sidx
  // file 96 byte YouTube trả về khi tải thẳng link videoplayback
  assert.equal(S.mediaSignature(hex("2e5e0a5c0a5a4368")), "other");
  assert.equal(S.mediaSignature(Uint8Array.from(Buffer.from("<!DOCTYPE html>"))), "other");
  assert.equal(S.mediaSignature(new Uint8Array(2)), "other");
});

test("cleanPageTitle: bỏ số thông báo đầu tiêu đề tab", () => {
  assert.equal(S.cleanPageTitle("(455) CẬP NHẬT ĐỀ TOEIC - YouTube"), "CẬP NHẬT ĐỀ TOEIC - YouTube");
  assert.equal(S.cleanPageTitle("(99+) Facebook"), "Facebook");
  assert.equal(S.cleanPageTitle("Video (2024) hay"), "Video (2024) hay");
  assert.equal(S.cleanPageTitle(""), "");
});

test("streamUrl: mọi khúc YouTube của một khung gom về một dòng", () => {
  const chunks = [
    "https://rr14---sn-xyz.googlevideo.com/videoplayback?expire=1&id=o-AB&itag=399&range=0-1000&rn=1&rbuf=0",
    "https://rr14---sn-xyz.googlevideo.com/videoplayback?expire=1&id=o-AB&itag=251&mime=audio%2Fwebm&range=0-500&rn=2",
    "https://rr3---sn-abc.googlevideo.com/videoplayback?expire=1&id=o-AB&itag=399&range=1001-90000&rn=3&rbuf=4000",
    "https://rr3---sn-abc.googlevideo.com/videoplayback?sabr=1&rqh=1&rn=4&alr=yes",
  ];
  const keys = new Set(chunks.map((u) => S.streamUrl(u, 0)));
  assert.equal(keys.size, 1);
  const k = [...keys][0];
  assert.equal(S.isPageOnlyStream(k), true, "vẫn là luồng YouTube (tải theo mã video trang)");
  assert.equal(S.kindFromUrl(k), S.MP4);
  assert.equal(S.looksLikeAudio(k), false, "khúc tiếng không thành dòng AUDIO riêng");
  assert.notEqual(S.streamUrl(chunks[0], 5), k, "YouTube nhúng ở iframe khác là dòng khác");
});

test("streamUrl: link thường chỉ stripRange", () => {
  const fb = "https://video.xx.fbcdn.net/v/a.mp4?bytestart=0&byteend=99&x=1";
  assert.equal(S.streamUrl(fb, 3), S.stripRange(fb));
  assert.equal(S.streamUrl("https://a.com/x.m3u8", 0), "https://a.com/x.m3u8");
});
