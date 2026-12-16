// Phía service worker của bộ máy tải: mở / đóng offscreen document, chuyển lệnh cho nó, và gắn
// Referer + Origin của trang cho các request mà bộ máy gửi (declarativeNetRequest, quy tắc phiên).
//
// Request từ offscreen document không mang Referer của trang video, nhiều máy chủ (chống hotlink)
// sẽ từ chối. Mỗi tác vụ có một quy tắc: chỉ khớp request do chính tiện ích gửi (initiatorDomains =
// mã tiện ích, tabIds = -1) tới đúng các host mà tác vụ dùng. Gỡ khi tác vụ xong.
// Referer chỉ nằm trong quy tắc phiên (RAM) và storage.session — không ghi xuống đĩa / log (FR-035).

const OFFSCREEN_PATH = "offscreen/offscreen.html";
const RULE_BASE = 2000;            // 1000–1999 là của direct-download.js
const RULES_KEY = "engineRules";   // storage.session: jobId -> {ruleId, referer, hosts, userAgent}

/** jobId -> {ruleId, referer, hosts: string[], userAgent} */
let rules = null;
let nextRuleId = RULE_BASE;
let creating = null;
let closeTimer = 0;

async function loadRules() {
  if (rules) return rules;
  try {
    const { [RULES_KEY]: saved } = await chrome.storage.session.get(RULES_KEY);
    rules = new Map(Object.entries(saved || {}));
  } catch {
    rules = new Map();
  }
  for (const r of rules.values()) nextRuleId = Math.max(nextRuleId, r.ruleId + 1);
  return rules;
}

const saveRules = () => chrome.storage.session.set({ [RULES_KEY]: Object.fromEntries(rules) }).catch(() => {});

// ================= offscreen document =================

export async function hasDocument() {
  try {
    const ctx = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    return ctx.length > 0;
  } catch {
    return false;
  }
}

async function ensureDocument() {
  clearTimeout(closeTimer);
  closeTimer = 0;
  if (await hasDocument()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ["BLOBS"],
      justification: "Tải các mảnh video (HLS), chuyển MPEG-TS sang MP4 và ghép hình + tiếng thành một file trước khi lưu.",
    }).catch((e) => {
      // hai lời gọi cùng lúc: cái sau báo "only a single offscreen document" — coi như đã có
      if (!/single offscreen/i.test(String(e?.message))) throw e;
    }).finally(() => { creating = null; });
  }
  await creating;
}

/**
 * Gửi lệnh cho offscreen và chờ chính nó trả lời. Ngay sau createDocument, module của trang có thể
 * chưa kịp đăng ký listener — khi đó tin rơi vào trang khác của tiện ích (popup, trang tác vụ) và
 * về undefined. Thử lại tới khi offscreen trả lời thật (có ok / jobIds), tối đa ~5 s.
 */
async function toDocument(msg) {
  for (let i = 0; i < 25; i++) {
    let r;
    try { r = await chrome.runtime.sendMessage({ target: "offscreen", ...msg }); } catch { r = undefined; }
    if (r && (r.ok !== undefined || Array.isArray(r.jobIds))) return r;
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error("offscreen không trả lời");
}

/**
 * Bắt đầu một tác vụ trong offscreen document.
 * @param {string} jobId
 * @param {"hls"|"pair"|"file"|"dash"|"youtube"} kind
 * @param {Object} job  tham số cho runHls / runPair / runFile / runDash / runYoutube
 * @param {string} referer  địa chỉ trang (hoặc iframe player) để gắn Referer / Origin
 */
export async function start(jobId, kind, job, referer) {
  await loadRules();
  // YouTube: không Referer, nhưng vẫn cần quy tắc để gắn User-Agent của client và bỏ Origin tiện ích
  if ((referer || kind === "youtube") && !rules.has(jobId)) {
    rules.set(jobId, { ruleId: nextRuleId++, referer: kind === "youtube" ? "" : referer, hosts: [], userAgent: "" });
    saveRules();
  }
  await ensureDocument();
  await toDocument({ type: "engine.start", jobId, kind, job });
}

export async function cancel(jobId) {
  if (await hasDocument()) await toDocument({ type: "engine.cancel", jobId }).catch(() => {});
}

export async function stop(jobId) {
  if (await hasDocument()) await toDocument({ type: "engine.stop", jobId }).catch(() => {});
}

export async function revoke(blobUrl) {
  if (blobUrl && await hasDocument()) await toDocument({ type: "engine.revoke", blobUrl }).catch(() => {});
}

/** Các tác vụ offscreen còn đang chạy; null nếu không có offscreen document (trình duyệt vừa mở lại). */
export async function activeJobs() {
  if (!(await hasDocument())) return null;
  try { return (await toDocument({ type: "engine.active" }))?.jobIds || []; } catch { return []; }
}

/** Đóng offscreen document sau một lúc nếu không còn việc (busy() do jobs.js trả lời). */
export function closeWhenIdle(busy) {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(async () => {
    closeTimer = 0;
    if (busy()) return;
    if (await hasDocument()) chrome.offscreen.closeDocument().catch(() => {});
  }, 60_000);
}

// ================= Referer / Origin =================

/**
 * offscreen hỏi trước khi tải từ host mới (engine.hosts). userAgent: client InnerTube đang dùng
 * (tác vụ YouTube) — đổi client thì cập nhật quy tắc.
 */
export async function allowHosts(jobId, hosts, userAgent = "") {
  await loadRules();
  const r = rules.get(jobId);
  if (!r) return;
  const merged = [...new Set([...r.hosts, ...hosts.filter((h) => typeof h === "string" && h)])];
  const ua = typeof userAgent === "string" ? userAgent : "";
  if (merged.length === r.hosts.length && (!ua || ua === r.userAgent)) return;
  r.hosts = merged;
  if (ua) r.userAgent = ua;
  saveRules();
  let origin = "";
  try { origin = new URL(r.referer).origin; } catch { }
  const headers = [];
  if (r.referer) headers.push({ header: "referer", operation: "set", value: r.referer });
  if (origin && origin !== "null") headers.push({ header: "origin", operation: "set", value: origin });
  else headers.push({ header: "origin", operation: "remove" });
  if (r.userAgent) headers.push({ header: "user-agent", operation: "set", value: r.userAgent });
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [r.ruleId],
      addRules: [{
        id: r.ruleId,
        priority: 2,
        action: { type: "modifyHeaders", requestHeaders: headers },
        condition: {
          requestDomains: merged,
          initiatorDomains: [chrome.runtime.id],
          tabIds: [chrome.tabs.TAB_ID_NONE],
          resourceTypes: ["xmlhttprequest", "media", "other"],
        },
      }],
    });
  } catch (e) {
    console.warn("[engine] DNR", e);
  }
}

/** Tác vụ xong: gỡ quy tắc của nó. */
export async function release(jobId) {
  await loadRules();
  const r = rules.get(jobId);
  if (!r) return;
  rules.delete(jobId);
  saveRules();
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [r.ruleId] }); } catch { }
}

/** Worker khởi động: gỡ quy tắc của tác vụ không còn (keep = jobId còn chạy). */
export async function cleanup(keep) {
  await loadRules();
  const stale = [...rules.entries()].filter(([jobId]) => !keep.has(jobId));
  for (const [jobId] of stale) rules.delete(jobId);
  if (stale.length) saveRules();
  try {
    const all = await chrome.declarativeNetRequest.getSessionRules();
    const live = new Set([...rules.values()].map((r) => r.ruleId));
    const ids = all.map((r) => r.id).filter((id) => id >= RULE_BASE && !live.has(id));
    if (ids.length) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
    nextRuleId = Math.max(nextRuleId, ...all.map((r) => r.id + 1).filter((id) => id > RULE_BASE));
  } catch { }
}
