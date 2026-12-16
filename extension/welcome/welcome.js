// Trang chào (mở một lần khi cài): cách dùng + những gì tiện ích không tải được.

import { t, applyDataT, getLanguage, setLanguage, onLanguageChanged, currentLanguage } from "../shared/loc.js";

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
}

main();
