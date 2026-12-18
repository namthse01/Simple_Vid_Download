// Mở trên điện thoại bằng mã QR (extension/shared/phone.js): phoneLinkCheck + qrSvg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { phoneLinkCheck, qrSvg } from "../../extension/shared/phone.js";

// vendor/qrcode.js là script thường (global `qrcode`) — nạp như popup nạp bằng <script>
vm.runInThisContext(readFileSync(new URL("../../extension/vendor/qrcode.js", import.meta.url), "utf8"));

const mp4 = (url = "https://cdn.example.com/v/clip.mp4", extra = {}) => ({ kind: "MP4", url, ...extra });

test("phoneLinkCheck: MP4 đơn, http(s) → ok", () => {
  assert.deepEqual(phoneLinkCheck(mp4()), { ok: true });
  assert.deepEqual(phoneLinkCheck(mp4("http://1.2.3.4/a.mp4?x=1")), { ok: true });
});

test("phoneLinkCheck: từng lý do không mở được", () => {
  const why = (s) => phoneLinkCheck(s).why;
  assert.equal(why({ kind: "HLS", url: "https://a.com/x.m3u8" }), "phNaStream");
  assert.equal(why({ kind: "DASH", url: "https://a.com/x.mpd" }), "phNaStream");
  assert.equal(why(mp4(undefined, { hasPairedAudio: true })), "phNaSplit");
  assert.equal(why(mp4(undefined, { inline: true })), "phNaInline");
  assert.equal(why(mp4("blob:https://a.com/123")), "phNaInline");
  assert.equal(why(mp4(undefined, { ad: true })), "phNaAd");
  assert.equal(why(mp4("https://rr3---sn-abc.googlevideo.com/videoplayback?id=1")), "phNaYoutube");
  assert.equal(why(mp4("https://www.youtube.com/watch?v=dQw4w9WgXcQ")), "phNaYoutube");
  assert.equal(why(mp4("https://a.com/v.mp4?t=" + "x".repeat(1800))), "phNaLong");
  assert.equal(why(mp4("không phải url")), "phNaStream");
  assert.equal(why(null), "phNaStream");
});

test("phoneLinkCheck: thứ tự lý do (luồng tách tiếng trước quảng cáo)", () => {
  assert.equal(phoneLinkCheck(mp4(undefined, { hasPairedAudio: true, ad: true })).why, "phNaSplit");
});

test("qrSvg: <svg> vuông, một <path>, ổn định", () => {
  const url = "https://cdn.example.com/v/clip.mp4?token=abc";
  const svg = qrSvg(url);
  assert.match(svg, /^<svg /);
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  assert.ok(m, "có viewBox");
  assert.equal(m[1], m[2]);
  assert.equal((Number(m[1]) - 8 - 21) % 4, 0, "cạnh = 21 + 4k ô + 2×4 viền");
  assert.equal((svg.match(/<path /g) || []).length, 1);
  assert.match(svg, /width="220" height="220"/);
  assert.equal(qrSvg(url), svg);
  assert.notEqual(qrSvg(url + "x"), svg);
});

test("qrSvg: tuỳ chọn size / margin, chữ có dấu và link dài 1800 ký tự", () => {
  const svg = qrSvg("Tên có dấu – thử", { size: 100, margin: 2 });
  assert.match(svg, /width="100"/);
  const n = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]);
  assert.equal((n - 4 - 21) % 4, 0);
  assert.doesNotThrow(() => qrSvg("https://a.com/" + "y".repeat(1786)));
});
