// Content script chạy ở mọi frame (research R4, R8):
//  1. Báo về service worker video to nhất đang hiện / đang phát (thay cho DevTools Runtime.evaluate
//     của CaptureWindow): độ dài để khớp luồng (ByDuration), DRM, livestream.
//  2. Nút tải nổi trên video khi rê chuột (Shadow DOM — CSS của trang không đè được).
//  3. Trả lời "video vừa nhấp chuột phải là video nào" cho menu chuột phải.
//
// Trang không có <video> thì KHÔNG chạy vòng lặp nào: chỉ một MutationObserver hỏi độ dài của
// HTMLCollection sống (O(1)) mỗi khi DOM đổi. Sự kiện media (play, loadedmetadata...) thì báo ngay.
//
// Content script không dùng được ES module, nên chữ hiển thị do service worker gửi kèm overlay.config.

(() => {
  if (window.__dcdVideoWatch) return;
  window.__dcdVideoWatch = true;

  const videos = document.getElementsByTagName("video");   // HTMLCollection sống
  let timer = 0;
  let lastReport = "";
  let alive = true;

  // ---------- nói chuyện với service worker ----------

  function send(msg) {
    if (!alive) return Promise.resolve(null);
    try {
      return chrome.runtime.sendMessage(msg).catch((e) => {
        if (/context invalidated/i.test(String(e?.message))) shutdown();
        return null;
      });
    } catch {
      shutdown();   // tiện ích vừa được tải lại / gỡ — script cũ này hết hiệu lực
      return Promise.resolve(null);
    }
  }

  function shutdown() {
    alive = false;
    stop();
    observer.disconnect();
    removeOverlay();
  }

  // ---------- chọn video & báo cáo ----------

  /** Cùng công thức JsPlaying của CaptureWindow: bỏ video < 80×80 hoặc ngoài màn hình; điểm = diện tích + 1e7 nếu đang phát. */
  function bestVideo() {
    let best = null, bestScore = -1, bestArea = 0;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
      const area = r.width * r.height;
      const score = area + (v.paused ? 0 : 1e7);
      if (score > bestScore) { bestScore = score; best = v; bestArea = area; }
    }
    return best ? { v: best, area: bestArea } : null;
  }

  const hasDrm = (v) => v.mediaKeys != null;

  function tick() {
    if (!videos.length) { stop(); return; }
    if (document.visibilityState !== "visible") return;

    let drm = false;
    for (const v of videos) if (hasDrm(v)) { drm = true; break; }

    const b = bestVideo();
    const v = b?.v;
    const dur = v ? v.duration : NaN;
    const report = {
      type: "player.report",
      durationSec: v && Number.isFinite(dur) ? Math.round(dur * 100) / 100 : 0,
      paused: v ? v.paused : true,
      area: b ? Math.round(b.area) : 0,
      visible: !!v,
      currentSrc: v ? (v.currentSrc || "").slice(0, 2000) : "",
      drm,
      live: v ? dur === Infinity : false,
    };
    // diện tích đổi liên tục khi cuộn — không tính vào "khác lần trước"
    const key = JSON.stringify({ ...report, area: 0 });
    if (key === lastReport) return;
    lastReport = key;
    send(report);
  }

  function start() {
    if (timer || !videos.length || document.visibilityState !== "visible") return;
    timer = setInterval(tick, 1000);
    tick();
    ensureConfig();
  }

  function stop() {
    clearInterval(timer);
    timer = 0;
  }

  const observer = new MutationObserver(() => {
    if (videos.length) start();
    else if (timer) stop();
  });
  observer.observe(document.documentElement || document, { childList: true, subtree: true });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { lastReport = ""; start(); }
    else stop();
  });

  // Video vừa phát / đổi nguồn / biết độ dài: báo ngay, khỏi chờ vòng 1 s — luồng đúng được chọn
  // ngay lúc bấm play. Sự kiện media không nổi bọt nên nghe ở pha capture; gộp các sự kiện dồn
  // dập (play → loadedmetadata → playing...) trong 50 ms.
  let soon = 0;
  function tickSoon() {
    if (soon || !alive) return;
    soon = setTimeout(() => {
      soon = 0;
      if (!alive) return;
      if (timer) tick();
      else start();
    }, 50);
  }
  for (const ev of ["play", "playing", "pause", "loadedmetadata", "durationchange", "emptied"]) {
    document.addEventListener(ev, tickSoon, true);
  }

  if (videos.length) start();

  // ---------- nút tải nổi ----------

  let config = null;          // {enabled, language, texts}
  let configAsked = false;
  let host = null, btn = null, note = null;
  let hoverVideo = null, hideTimer = 0, moveTimer = 0;

  function ensureConfig() {
    if (configAsked) return;
    configAsked = true;
    send({ type: "overlay.query" }).then((c) => { if (c) applyConfig(c); });
  }

  function applyConfig(c) {
    config = c;
    if (!c.enabled) removeOverlay();
    else if (btn) btn.textContent = text("ovlDownload");
  }

  const text = (k) => config?.texts?.[k] || k;

  function buildOverlay() {
    if (host) return;
    host = document.createElement("dcd-overlay");
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;top:0;left:0;display:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .wrap { display:flex; flex-direction:column; align-items:flex-end; gap:4px;
                font: 600 12px/1.2 "Segoe UI", system-ui, sans-serif; }
        button { all: unset; cursor: pointer; background: #89B4FA; color: #11111B; padding: 5px 10px;
                 border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,.45); white-space: nowrap; }
        button:hover { background: #A6E3A1; }
        .note { display:none; background: #1E1E2E; color: #CDD6F4; padding: 4px 8px; border-radius: 6px;
                box-shadow: 0 2px 8px rgba(0,0,0,.45); max-width: 260px; }
        .note.bad { color: #F38BA8; }
        .note.ok { color: #A6E3A1; }
      </style>
      <div class="wrap"><button type="button"></button><div class="note"></div></div>`;
    btn = root.querySelector("button");
    note = root.querySelector(".note");
    btn.textContent = text("ovlDownload");
    btn.addEventListener("click", onOverlayClick, true);
    host.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    host.addEventListener("mouseleave", scheduleHide);
    (document.documentElement || document.body).appendChild(host);
  }

  function removeOverlay() {
    host?.remove();
    host = btn = note = null;
    hoverVideo = null;
  }

  function videoAt(x, y, minW, minH) {
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < minW || r.height < minH) continue;
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
    }
    return null;
  }

  function place(v) {
    const r = v.getBoundingClientRect();
    host.style.display = "block";
    host.style.top = Math.max(0, r.top + 8) + "px";
    host.style.left = "0px";
    // canh mép phải của video
    const w = host.getBoundingClientRect().width || 140;
    host.style.left = Math.max(0, Math.min(innerWidth - w - 4, r.right - w - 8)) + "px";
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (host) host.style.display = "none";
      if (note) note.style.display = "none";
      hoverVideo = null;
    }, 1500);
  }

  // rê chuột: tìm video dưới con trỏ (kể cả khi lớp điều khiển của player phủ lên trên video)
  document.addEventListener("mousemove", (e) => {
    if (!alive || !videos.length || moveTimer) return;
    moveTimer = setTimeout(() => { moveTimer = 0; }, 100);
    if (!config) { ensureConfig(); return; }
    if (!config.enabled) return;
    const v = videoAt(e.clientX, e.clientY, 160, 90);
    if (v) {
      buildOverlay();
      clearTimeout(hideTimer);
      if (v !== hoverVideo) {
        hoverVideo = v;
        if (note) note.style.display = "none";
      }
      place(v);
    } else if (hoverVideo && host && !host.matches(":hover")) {
      scheduleHide();
    }
  }, { passive: true, capture: true });

  addEventListener("scroll", () => { if (hoverVideo && host?.style.display === "block") place(hoverVideo); },
    { passive: true, capture: true });

  function showNote(msg, cls) {
    if (!note) return;
    note.textContent = msg;
    note.className = "note " + (cls || "");
    note.style.display = "block";
    clearTimeout(hideTimer);
    hideTimer = setTimeout(scheduleHide, 3500);
  }

  function infoOf(v) {
    const dur = v.duration;
    return {
      durationSec: Number.isFinite(dur) ? dur : 0,
      currentSrc: v.currentSrc || "",
      drm: hasDrm(v),
      live: dur === Infinity,
    };
  }

  async function onOverlayClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const v = hoverVideo;
    if (!v) return;
    const res = await send({ type: "overlay.download", ...infoOf(v) });
    feedback(res);
  }

  function feedback(res) {
    if (!res) return;
    if (res.ok) showNote(text("ovlQueued"), "ok");
    else if (res.reason === "DRM") showNote(text("errDrm"), "bad");
    else if (res.reason === "NO_STREAM") showNote(text("ovlPlayFirst"), "bad");
    else showNote(res.text || text("ovlPlayFirst"), "bad");
  }

  // ---------- menu chuột phải trên video ----------

  let lastContextVideo = null;
  document.addEventListener("contextmenu", (e) => {
    lastContextVideo = (e.target instanceof HTMLVideoElement ? e.target : null)
      || videoAt(e.clientX, e.clientY, 1, 1);
  }, { capture: true, passive: true });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "overlay.config":
        applyConfig(msg);
        break;
      case "overlay.feedback":
        if (msg.state === "queued") showNote(text(msg.textKey || "ovlQueued"), "ok");
        else showNote(text(msg.textKey || "ovlPlayFirst"), "bad");
        break;
      case "video.info": {
        const v = lastContextVideo || bestVideo()?.v;
        sendResponse(v ? infoOf(v) : null);
        return;
      }
    }
  });
})();
