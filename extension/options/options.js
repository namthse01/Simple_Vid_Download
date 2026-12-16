// Trang cài đặt (data-model §6). Mỗi thay đổi lưu ngay; service worker tự gửi lại cấu hình
// nút nổi / menu khi ngôn ngữ đổi.

import { t, applyDataT, setCurrent, onLanguageChanged } from "../shared/loc.js";
import { QUALITY_KEYS } from "../shared/job-view.js";
import { getSettings, updateSettings, onSettingsChanged } from "../background/settings.js";

const $ = (id) => document.getElementById(id);
let settings = null;

function fillSelects() {
  const q = $("quality");
  q.textContent = "";
  QUALITY_KEYS.forEach((key, i) => q.add(new Option(t(key), String(i))));
  q.value = String(settings.quality);
}

function renderFields() {
  $("language").value = settings.language;
  $("saveAs").checked = settings.saveAs;
  $("maxParallel").value = settings.maxParallel;
  $("overlayButton").checked = settings.overlayButton;
  $("adFilter").checked = settings.adFilter;
  $("notifications").checked = settings.notifications;
  fillSelects();
}

let savedTimer = 0;
async function save(patch) {
  settings = await updateSettings(patch);
  $("saved").classList.remove("hidden");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => $("saved").classList.add("hidden"), 1500);
}

function renderAll() {
  applyDataT();
  document.title = t("optTitle");
  renderFields();
}

async function main() {
  settings = await getSettings();
  setCurrent(settings.language);
  renderAll();

  $("language").addEventListener("change", async () => {
    await save({ language: $("language").value });
    setCurrent(settings.language);
    renderAll();
  });
  $("quality").addEventListener("change", () => save({ quality: Number($("quality").value) }));
  $("maxParallel").addEventListener("change", () => {
    const n = Math.min(5, Math.max(1, Math.round(Number($("maxParallel").value) || 3)));
    $("maxParallel").value = n;
    save({ maxParallel: n });
  });
  for (const id of ["saveAs", "overlayButton", "adFilter", "notifications"]) {
    $(id).addEventListener("change", () => save({ [id]: $(id).checked }));
  }
  // đổi từ trang khác (vd popup) → nạp lại
  onSettingsChanged((now) => {
    settings = now;
    renderFields();
  });
  onLanguageChanged(() => renderAll());
}

main();
