// Menu chuột phải và phím tắt (contracts/extension-internal.md "Badge, menu, phím tắt").
//  dcd-video (video) → như nút tải nổi cho đúng video đã nhấp;
//  dcd-link  (link)  → link video (.mp4 / .m3u8) hoặc trang player trung gian;
//  dcd-page  (page)  → tải video đang chọn của trang (như phím tắt).
// Phím tắt download-active → tải luồng đang chọn (chosenId) của tab đang mở.
// Tiêu đề menu lấy theo ngôn ngữ trong cài đặt (không theo ngôn ngữ trình duyệt) để đổi được tức thì.

import { t, setCurrent } from "../shared/loc.js";
import { getSettings } from "./settings.js";

const MENU_KEYS = { "dcd-video": "menuVideo", "dcd-link": "menuLink", "dcd-page": "menuPage" };
const CONTEXTS = { "dcd-video": ["video"], "dcd-link": ["link"], "dcd-page": ["page"] };

function titleOf(id, lang) {
  setCurrent(lang);
  return t(MENU_KEYS[id]);
}

/** Tạo lại toàn bộ menu (onInstalled / onStartup / đổi ngôn ngữ). */
export async function createMenus() {
  const { language } = await getSettings();
  await chrome.contextMenus.removeAll();
  for (const id of Object.keys(MENU_KEYS)) {
    chrome.contextMenus.create({
      id,
      title: titleOf(id, language),
      contexts: CONTEXTS[id],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    }, () => void chrome.runtime.lastError);
  }
}

/** Đổi ngôn ngữ: chỉ đổi tiêu đề, không tạo lại. */
export function retitleMenus(language) {
  for (const id of Object.keys(MENU_KEYS)) {
    chrome.contextMenus.update(id, { title: titleOf(id, language) }, () => void chrome.runtime.lastError);
  }
}

/**
 * Đăng ký listener (đồng bộ khi worker nạp).
 * @param {{onVideo: Function, onLink: Function, onPage: Function, onCommand: Function}} handlers
 */
export function registerMenus(handlers) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    try {
      switch (info.menuItemId) {
        case "dcd-video": {
          // hỏi đúng frame chứa video đã nhấp: độ dài + currentSrc của nó
          let vinfo = null;
          try {
            vinfo = await chrome.tabs.sendMessage(tab.id, { type: "video.info" }, { frameId: info.frameId ?? 0 });
          } catch { /* content script chưa chạy trong frame đó */ }
          if (!vinfo && /^https?:/i.test(info.srcUrl || "")) vinfo = { currentSrc: info.srcUrl, durationSec: 0 };
          await handlers.onVideo(tab, info.frameId ?? 0, vinfo || {}, info.frameUrl || "");
          break;
        }
        case "dcd-link":
          await handlers.onLink(tab, info.linkUrl);
          break;
        case "dcd-page":
          await handlers.onPage(tab);
          break;
      }
    } catch (e) {
      console.warn("[menus]", e);
    }
  });

  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (command !== "download-active") return;
    try {
      const active = tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (active) await handlers.onCommand(active);
    } catch (e) {
      console.warn("[commands]", e);
    }
  });
}

