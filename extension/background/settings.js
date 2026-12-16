// Cài đặt của tiện ích (data-model §6), lưu trong chrome.storage.local dưới khoá "settings".

/** @typedef {import("../shared/protocol.js").Settings} Settings */

export const DEFAULTS = Object.freeze({
  language: "vi",
  quality: 0,
  saveAs: false,
  overlayButton: true,
  adFilter: true,
  notifications: true,
  maxParallel: 3,
});

/** Kẹp từng trường vào miền giá trị hợp lệ; trường lạ bị bỏ. */
export function sanitize(raw) {
  const s = { ...DEFAULTS };
  const r = raw || {};
  if (r.language === "vi" || r.language === "en") s.language = r.language;
  if (Number.isInteger(r.quality) && r.quality >= 0 && r.quality <= 4) s.quality = r.quality;
  for (const k of ["saveAs", "overlayButton", "adFilter", "notifications"]) if (typeof r[k] === "boolean") s[k] = r[k];
  if (Number.isFinite(r.maxParallel)) s.maxParallel = Math.min(5, Math.max(1, Math.round(r.maxParallel)));
  return s;
}

let cache = null;

/** @returns {Promise<Settings>} */
export async function getSettings() {
  if (cache) return cache;
  const { settings } = await chrome.storage.local.get("settings");
  cache = sanitize(settings);
  return cache;
}

/** Đọc đồng bộ bản đã nạp (null nếu chưa gọi getSettings lần nào). Dùng trong đường nóng. */
export const peekSettings = () => cache;

/** Ghi đè một phần cài đặt (có kiểm miền giá trị). Trả cài đặt mới. */
export async function updateSettings(patch) {
  const now = await getSettings();
  cache = sanitize({ ...now, ...patch });
  await chrome.storage.local.set({ settings: cache });
  return cache;
}

/** cb(newSettings, oldSettings) mỗi khi cài đặt đổi, từ bất kỳ trang nào. */
export function onSettingsChanged(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    const old = sanitize(changes.settings.oldValue);
    cache = sanitize(changes.settings.newValue);
    cb(cache, old);
  });
}
