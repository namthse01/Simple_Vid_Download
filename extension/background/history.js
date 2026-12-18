// Lịch sử tải (data-model §5) trong chrome.storage.local: 500 mục mới nhất, mới nhất đứng đầu.
// Không bao giờ ghi tác vụ của tab ẩn danh. Không có cookie / header — chỉ kết quả.

import { hostOf } from "./sniffer.js";

/** @typedef {import("../shared/protocol.js").HistoryEntry} HistoryEntry */

export const MAX_HISTORY = 500;
const KEY = "history";

async function load() {
  const { [KEY]: list } = await chrome.storage.local.get(KEY);
  return Array.isArray(list) ? list : [];
}

async function save(list) {
  await chrome.storage.local.set({ [KEY]: list.slice(0, MAX_HISTORY) });
}

/**
 * Thêm (hoặc thay mục cùng jobId — vd thử lại xong).
 * @param {HistoryEntry & {incognito?: boolean}} entry
 */
export async function add(entry) {
  if (!entry || entry.incognito) return false;
  const list = await load();
  const clean = {
    jobId: entry.jobId,
    title: entry.title || "",
    pageUrl: entry.pageUrl || "",
    quality: entry.quality ?? 0,
    engine: entry.engine || "browser",
    outputPath: entry.outputPath || "",
    upscaledPath: entry.upscaledPath || "",
    downloadId: entry.downloadId ?? null,
    result: entry.result,
    errorCode: entry.errorCode ?? null,
    finishedAt: entry.finishedAt || Date.now(),
  };
  // Gửi sang điện thoại (spec 002): phiên gửi, bản tạm cần xoá khi hết phiên, đã giữ lại, đã dọn
  if (entry.phoneSessionId) clean.phoneSessionId = String(entry.phoneSessionId);
  if (entry.phoneTemp) clean.phoneTemp = true;
  if (entry.phoneKept) clean.phoneKept = true;
  if (entry.phoneCleaned) clean.phoneCleaned = true;
  const rest = list.filter((h) => h.jobId !== clean.jobId);
  await save([clean, ...rest]);
  return true;
}

/** Tìm theo tiêu đề và tên miền trang. */
export async function query({ text = "", limit = 50, offset = 0 } = {}) {
  const list = await load();
  const q = text.trim().toLowerCase();
  const hit = q
    ? list.filter((h) => h.title.toLowerCase().includes(q) || hostOf(h.pageUrl).includes(q))
    : list;
  return { items: hit.slice(offset, offset + limit), total: hit.length };
}

/** Sửa vài trường phone* (và outputPath) của một mục; không có mục thì thôi. */
export async function update(jobId, patch) {
  const list = await load();
  const i = list.findIndex((h) => h.jobId === jobId);
  if (i < 0) return false;
  for (const k of ["phoneTemp", "phoneKept", "phoneCleaned"]) if (patch[k] !== undefined) list[i][k] = !!patch[k];
  // Giữ lại trên máy tính (tác vụ của ứng dụng): file chuyển khỏi thư mục tạm
  if (typeof patch.outputPath === "string" && patch.outputPath) list[i].outputPath = patch.outputPath;
  await save(list);
  return true;
}

/** Mục của phiên gửi sang điện thoại (dọn bản tạm khi phone.ended / khi khởi động). */
export async function byPhone(filter) {
  return (await load()).filter((h) => h.phoneSessionId && filter(h));
}

export async function get(jobId) {
  return (await load()).find((h) => h.jobId === jobId) || null;
}

export async function remove(jobIds) {
  const ids = new Set(jobIds || []);
  await save((await load()).filter((h) => !ids.has(h.jobId)));
}

export async function clear() {
  await chrome.storage.local.set({ [KEY]: [] });
}
