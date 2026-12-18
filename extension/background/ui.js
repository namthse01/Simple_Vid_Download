// Báo cho các trang của tiện ích đang mở (popup, trang tác vụ, cài đặt) là dữ liệu vừa đổi.
// Trang tự hỏi lại dữ liệu khi nhận ui.changed — không tự hỏi định kỳ (contracts/extension-internal.md).

import { Msg } from "../shared/protocol.js";

const THROTTLE_MS = 250;
const timers = new Map();

/**
 * Gửi ui.changed, gộp các lần gọi dồn dập (mỗi khúc video là một lần chạm luồng) thành
 * tối đa 4 lần/giây cho mỗi phạm vi.
 * @param {"tab"|"jobs"|"history"} scope
 * @param {number} [tabId]
 */
export function broadcastUi(scope, tabId) {
  const key = scope + ":" + (tabId ?? "");
  if (timers.has(key)) return;
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    chrome.runtime.sendMessage({ type: Msg.uiChanged, scope, tabId }).catch(() => {
      // không có trang nào đang mở — bình thường
    });
  }, THROTTLE_MS));
}
