// Từ điển loc.js: đủ hai thứ tiếng, chỗ {n} khớp nhau, và mọi khoá mà mã nguồn dùng đều có.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { S, t, setCurrent } from "../../extension/shared/loc.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const extDir = join(root, "extension");

test("mọi khoá có đúng 2 bản dịch, không rỗng", () => {
  for (const [key, v] of Object.entries(S)) {
    assert.ok(Array.isArray(v), key);
    assert.equal(v.length, 2, key);
    assert.ok(v[0].trim().length > 0, `${key} thiếu bản vi`);
    assert.ok(v[1].trim().length > 0, `${key} thiếu bản en`);
  }
});

test("số chỗ {n} ở bản vi và en khớp nhau", () => {
  const holes = (s) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
  for (const [key, [vi, en]] of Object.entries(S)) assert.equal(holes(vi), holes(en), key);
});

test("khoá không có thì trả chính khoá; tham số được thay", () => {
  setCurrent("vi");
  assert.equal(t("khongco"), "khongco");
  assert.equal(t("srcHasIt", 1080), "Nguồn đã có sẵn 1080p — tải thẳng bản gốc, khỏi cần AI.");
  setCurrent("en");
  assert.equal(t("srcNeedsAi", 480, 1080), "The source tops out at 480p — it will be AI-upscaled to 1080p after downloading.");
  setCurrent("vi");
});

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

test("mọi khoá dùng trong extension/**/*.js|html đều có trong từ điển", () => {
  const missing = [];
  for (const file of walk(extDir)) {
    const ext = extname(file);
    if (ext !== ".js" && ext !== ".html") continue;
    const src = readFileSync(file, "utf8");
    const used = [
      ...[...src.matchAll(/\bt\(\s*["'`](\w+)["'`]/g)].map((m) => m[1]),
      ...[...src.matchAll(/data-t(?:-title|-placeholder)?="(\w+)"/g)].map((m) => m[1]),
      // khoá truyền dạng textKey / tKey: "..." (vd overlay.feedback)
      ...[...src.matchAll(/\b(?:textKey|tKey)\s*:\s*["'`](\w+)["'`]/g)].map((m) => m[1]),
    ];
    for (const k of used) if (!(k in S)) missing.push(`${file.slice(root.length + 1)}: ${k}`);
  }
  assert.deepEqual(missing, []);
});

test("khoá chép từ Loc.cs giữ nguyên văn", () => {
  const cs = readFileSync(join(root, "src", "SimpleVidDownload", "Services", "Loc.cs"), "utf8");
  const rx = /\["(\w+)"\]\s*=\s*\[\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\]/g;
  const fromCs = {};
  for (const m of cs.matchAll(rx)) fromCs[m[1]] = [JSON.parse(`"${m[2]}"`), JSON.parse(`"${m[3]}"`)];

  const copied = [
    "q0", "q1", "q2", "q3", "q4", "q5", "u0", "u1", "u2", "playlist", "upscale", "upscaleTip",
    "upscaleNoGpu", "upscaleNoTool", "upscaleCheck", "srcHasIt", "srcNeedsAi", "upBusy", "upDone",
    "upFail", "upSkip", "cancelled", "doneNamed", "failed", "merging", "dlVideo", "dlAudio", "mergeAv",
    "mergeFail", "fragOnly", "rescueTitle", "rescueBody", "rescueTitle3", "rescueBody3", "msgFileGone",
    "msgNoLink", "capAdBlock", "openVideo", "openFolder", "update", "updateTip", "updating",
    "embedBusy", "embedFail", "sendToPhone", "sendToPhoneTip", "downloadToPhone", "downloadToPhoneTip",
  ];
  for (const k of copied) {
    assert.ok(fromCs[k], `Loc.cs không còn khoá ${k}`);
    assert.deepEqual(S[k], fromCs[k], `khoá ${k} lệch với Loc.cs`);
  }
});
