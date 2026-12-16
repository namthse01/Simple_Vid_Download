// Offscreen document: nơi bộ máy tải (engine.js) chạy. Service worker MV3 không giữ được Blob
// lớn và có thể bị tắt giữa chừng, còn trang này sống tới khi worker đóng nó.
// Chỉ có chrome.runtime ở đây — mọi việc cần API khác (DNR, downloads) nhờ service worker làm.
//
// Worker → trang (target "offscreen"):
//   engine.start {jobId, kind: "hls"|"pair"|"file"|"dash"|"youtube", job}  engine.cancel {jobId}  engine.stop {jobId}
//   engine.revoke {blobUrl}                         engine.active → {jobIds}
// Trang → worker:
//   engine.event {jobId, ev: "progress"|"log"|"done"|"failed", ...}
//   engine.hosts {jobId, hosts, userAgent?} (chờ trả lời: worker gắn Referer/Origin — và User-Agent
//                của client YouTube — cho các host này rồi mới tải)

import { runHls, runPair, runFile, runDash, runYoutube } from "./engine.js";

const RUNNERS = { hls: runHls, pair: runPair, file: runFile, dash: runDash, youtube: runYoutube };

/** jobId -> {abort: AbortController, stop: boolean} */
const running = new Map();

const toWorker = (msg) => chrome.runtime.sendMessage(msg).catch(() => {
  // worker đang khởi động lại: sự kiện tiến trình mất một nhịp cũng không sao
});

function emit(jobId, ev, data = {}) {
  return toWorker({ type: "engine.event", jobId, ev, ...data });
}

async function run(jobId, kind, job) {
  const abort = new AbortController();
  const entry = { abort, stop: false };
  running.set(jobId, entry);
  const ctl = {
    signal: abort.signal,
    progress: (patch) => emit(jobId, "progress", { patch }),
    log: (line) => emit(jobId, "log", { line }),
    stopRequested: () => entry.stop,
    allowHosts: async (hosts, { userAgent } = {}) => {
      const list = [...new Set(hosts.filter(Boolean))];
      if (!list.length) return;
      try { await chrome.runtime.sendMessage({ type: "engine.hosts", jobId, hosts: list, userAgent }); } catch { }
    },
  };
  try {
    const blob = await (RUNNERS[kind] || runHls)(job, ctl);
    const blobUrl = URL.createObjectURL(blob);
    await emit(jobId, "done", { blobUrl, size: blob.size });
  } catch (e) {
    const code = abort.signal.aborted ? "CANCELLED" : (e?.code || "DOWNLOAD_FAILED");
    if (code !== "CANCELLED") console.warn("[engine]", jobId, e);
    await emit(jobId, "failed", { errorCode: code, detail: e?.detail || e?.message || "" });
  } finally {
    running.delete(jobId);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target !== "offscreen" || sender.id !== chrome.runtime.id) return false;
  switch (msg.type) {
    case "engine.start":
      if (!running.has(msg.jobId)) run(msg.jobId, msg.kind, msg.job);
      sendResponse({ ok: true });
      break;
    case "engine.cancel":
      running.get(msg.jobId)?.abort.abort();
      sendResponse({ ok: true });
      break;
    case "engine.stop": {
      const e = running.get(msg.jobId);
      if (e) e.stop = true;
      sendResponse({ ok: !!e });
      break;
    }
    case "engine.revoke":
      try { URL.revokeObjectURL(msg.blobUrl); } catch { }
      sendResponse({ ok: true });
      break;
    case "engine.active":
      sendResponse({ jobIds: [...running.keys()] });
      break;
    default:
      return false;
  }
  return false;
});
