// Trang chào (mở một lần khi cài): cách dùng + những gì tiện ích không tải được.

import { t, applyDataT, getLanguage, setLanguage, onLanguageChanged, currentLanguage } from "../shared/loc.js";
import { openInstaller, send } from "../shared/job-view.js";

const $ = (id) => document.getElementById(id);

function render() {
  applyDataT();
  document.title = t("welTitle");
  $("language").value = currentLanguage();
}

async function main() {
  await getLanguage();
  render();
  $("language").addEventListener("change", async () => {
    await setLanguage($("language").value);
    render();
  });
  onLanguageChanged(() => render());
  $("getApp").addEventListener("click", openInstaller);
  // máy đã có ứng dụng (vd cài app trước, tiện ích sau) → báo luôn, khỏi bấm tải
  const r = await send({ type: "app.status" });
  if (r?.ok) {
    $("getApp").hidden = true;
    $("appState").textContent = "✔ DCDownload " + (r.appVersion || "");
  }
}

main();
