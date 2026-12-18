// Sinh khoá cố định cho tiện ích để extension ID không đổi giữa các máy / lần nạp.
//
//   node tools/gen-extension-key.mjs          -> chỉ sinh khoá khi manifest CHƯA có "key"
//   node tools/gen-extension-key.mjs --force  -> sinh khoá mới (ĐỔI extension ID — host cũ sẽ từ chối)
//
// Ghi public key vào trường "key" của extension/manifest.json và ID vào tools/extension-id.txt.
// Private key KHÔNG được lưu: tiện ích nạp dạng thư mục (Load unpacked) chỉ cần public key để
// cố định ID. Chỉ cần private key khi đóng gói .crx / đưa lên Store — việc này không làm.

import { generateKeyPairSync, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "extension", "manifest.json");
const idPath = join(root, "tools", "extension-id.txt");

/** Extension ID = 32 ký tự hex đầu của sha256(public key DER), đổi 0-f thành a-p. */
export function extensionIdFromKey(base64Der) {
  const hex = createHash("sha256").update(Buffer.from(base64Der, "base64")).digest("hex");
  return [...hex.slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
}

function main() {
  const force = process.argv.includes("--force");
  const raw = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(raw);

  let key = manifest.key;
  if (!key || force) {
    const { publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    key = Buffer.from(publicKey).toString("base64");
    // đặt "key" ngay sau "manifest_version" cho dễ thấy
    const next = {};
    for (const [k, v] of Object.entries(manifest)) {
      if (k === "key") continue;
      next[k] = v;
      if (k === "manifest_version") next.key = key;
    }
    writeFileSync(manifestPath, JSON.stringify(next, null, 2) + "\n", "utf8");
    console.log("Đã ghi khoá mới vào extension/manifest.json");
  } else {
    console.log("manifest.json đã có khoá — giữ nguyên (dùng --force để sinh khoá mới).");
  }

  const id = extensionIdFromKey(key);
  writeFileSync(idPath, id + "\n", "utf8");
  console.log("Extension ID: " + id);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
