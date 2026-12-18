# Contract: Thông điệp nội bộ tiện ích

Giữa content script / popup / options / offscreen document ⇄ service worker (`chrome.runtime.sendMessage`, `chrome.tabs.sendMessage`). Mọi thông điệp có `type`; phản hồi qua `sendResponse`.

> **Từ bản 2.0.0 tiện ích chạy độc lập, không nói chuyện với ứng dụng DCDownload** (không native messaging, không `companion.*`, không `download.page`). Tải MP4 trọn file bằng `chrome.downloads`; HLS và hình + tiếng tách do bộ máy tải trong offscreen document dựng thành MP4 rồi `chrome.downloads` lưu. `contracts/native-messaging.md` chỉ còn là tài liệu tham khảo cho bản cũ — **trừ YouTube (từ 2.1.0)**: tiện ích (`background/app-bridge.js`, quyền `nativeMessaging`) gửi `hello` + `job.create` (`source.type: "page"`, không cookie / header) cho ứng dụng nếu có, theo dõi `job.update`; `job.cancel` / `job.stop` / `job.retry` / `job.log` / `job.ack` / `file.open` / `file.reveal` cho tác vụ `engine: "app"`. Không nối được ứng dụng thì báo lỗi `YT_NEEDS_APP` (không còn tải YouTube trong trình duyệt). `app.status` → `{ ok, appVersion }` hoặc `{ ok: false, code }`; popup / trang chào hiện nút "getApp" mở `INSTALLER_URL`. **Từ 2.2.0 (spec 002)** cầu nối còn dùng cho **Gửi sang điện thoại**: `phone.send` / `phone.open` / `phone.item`, `job.create` với `toPhone`, sự kiện `phone.ended` (xem `native-messaging.md`). `hello` phải trả `features: ["phone"]`, không thì `APP_OUTDATED`.

## Content script → service worker

| `type` | Nội dung | Ghi chú |
|---|---|---|
| `player.report` | `{ durationSec, paused, area, visible, currentSrc, drm, live }` | Mỗi giây khi có video và tab hiện; chỉ gửi khi khác lần trước. `frameId` lấy từ `sender.frameId` |
| `overlay.download` | `{ durationSec, currentSrc }` | Bấm nút tải nổi (R8). Phản hồi `{ ok, jobId? , reason?, text? }` — `reason: "NO_STREAM" \| "DRM" \| <mã lỗi>`; `text` = chữ đã dịch cho mã lỗi khác |
| `stream.found` | `{ url, kind: "HLS" \| "DASH" \| "MP4", via: "content" \| "json" \| "dom", text?, base? }` | Luồng ngụy trang mà `content/page-hook.js` (MAIN world, `document_start`) nhận ra bằng nội dung phản hồi XHR/fetch: `#EXTM3U`, base64 của nó (`I0VYVE0zVQ…`), `<MPD`; `via: "json"` = link `.m3u8/.mpd/.mp4` đọc trong JSON của API (không tính là đang phát); `via: "dom"` = link có sẵn trong trang lúc `DOMContentLoaded` và sau đó (MutationObserver): `<video>`/`<source>` `src`/`data-src` và `og:video` có đuôi media (bỏ video muted + loop), `.m3u8/.mpd` trong `<script>` nội tuyến; tối đa 30 / trang, không tính là đang phát; `text` + `base` = playlist dựng trong trang (`blob:` / `data:`, qua `URL.createObjectURL` hoặc XHR) — nội dung ≤ 2 MB lưu ở `storage.session` khoá `inl:<tabId>:<streamId>`, tối đa 5 / tab, bộ máy tải dùng thay cho việc tải lại. `content/hook-relay.js` chuyển tiếp. Referer = địa chỉ frame gửi. Không phản hồi |
| `overlay.query` | `{}` | Content script hỏi cấu hình nút nổi lần đầu (chỉ khi trang có video). Phản hồi như `overlay.config` |

## Service worker → content script

| `type` | Nội dung |
|---|---|
| `overlay.config` | `{ enabled, language, texts }` — gửi khi tải trang và khi đổi cài đặt. `texts`: chữ đã dịch (content script không nạp được `loc.js`) |
| `video.info` | `{}` → `{ durationSec, currentSrc, drm, live }` của video vừa bấm chuột phải (menu `dcd-video`) |
| `overlay.feedback` | `{ state: "queued" \| "error", textKey }` — hiện chữ nhỏ trên nút |

## Popup / trang tác vụ → service worker

| `type` | Tham số | Phản hồi |
|---|---|---|
| `tab.get` | `{ tabId }` | `{ pageUrl, pageTitle, streams: StreamView[], chosenId, activeId, drm, live, supportedPage }` |
| `tab.pick` | `{ tabId, streamId }` | `{}` — đặt `userPicked` |
| `download.stream` | `{ tabId, streamId, quality? }` | `{ jobId, engine }` hoặc `{ error }` — `quality` 0..4 dùng chọn bản trong playlist HLS / manifest DASH / định dạng YouTube; luồng `EMBED` được giải trước (`error: "EMBED_FAILED"` nếu 20 s không ra); luồng googlevideo → tác vụ YouTube theo mã video của trang hoặc iframe nhúng (`PAGE_ONLY` nếu không tìm ra mã); `streamId` rỗng mà tab không có luồng chọn nhưng là trang video YouTube → tải theo mã video trong địa chỉ trang |
| `job.cancel` / `job.stop` / `job.retry` | `{ jobId }` | `{}` — `job.stop`: livestream dừng ghi và lưu phần đã ghi |
| `job.log` | `{ jobId, fromLine }` | `{ lines, nextLine, total }` — nhật ký trong RAM (`storage.session`), tối đa 500 dòng, không chứa cookie / header |
| `jobs.list` | `{}` | `{ jobs: JobSnapshot[] }` |
| `history.query` | `{ text?, limit?, offset? }` | `{ items: HistoryEntry[], total }` |
| `history.clear` / `history.remove` | `{ jobIds? }` | `{}` |
| `file.open` / `file.reveal` | `{ jobId }` | `{}` hoặc `{ error: "FILE_GONE" }` — qua `chrome.downloads.open/show` theo `downloadId` |
| `download.stream` + `toPhone: true` | như `download.stream` | (2.3.0) Luồng thường **không qua `chrome.downloads`** (Chrome bật "Hỏi vị trí lưu" thì luôn hiện hộp chọn nơi lưu): MP4 cũng chạy bộ máy tải (`file`), dựng xong thì offscreen `PUT` Blob vào `http://127.0.0.1:<cổng>/t/<mã>/up/<jobId>` (cổng + mã lấy mới từ `phone.state`, không lưu) → ứng dụng chuẩn hoá bằng ffmpeg rồi Ready (xem native-messaging `phone.open`), tác vụ `done` với `phone.uploaded`. (2.3.1) Job `hls`/`dash` mang `toPhone: true`: chọn bản H.264 + AAC nếu playlist có (`pickVariant`/`pickDash` với `{ compat: true }`), và HLS mảnh MPEG-TS không có tiếng riêng thì **không qua mux.js** mà nối thẳng các mảnh TS (đã giải mã) — ffmpeg của ứng dụng đọc được HEVC / chỗ ngắt mạch mà mux.js làm mất hình (không có nút mở file; bản tạm xoá khi hết phiên trừ khi `phone.keep`). (2.2.0) Trước khi tạo tác vụ, worker nối ứng dụng: luồng thường → `phone.open { temp: true, items: [{ key: jobId, name }] }`, lưu `meta.phone = { sessionId, temp: true }`; YouTube → `job.create` với `toPhone: true`. Không nối được → `{ error: "PHONE_NEEDS_APP", phoneLink?: PhoneLinkCheck }`; ứng dụng cũ → `{ error: "APP_OUTDATED" }` |
| `phone.send` | `{ jobId }` | (2.2.0) `{ sessionId }` (2.3.0: popup / trang tác vụ hiện mã QR của phiên) hoặc `{ error }`. Đường dẫn: tác vụ `engine: "app"` → `outputPath`; tác vụ trình duyệt → `chrome.downloads.search({ id: downloadId })[0].filename` (phải `state: "complete"` và `exists`), rồi gửi `phone.send` cho ứng dụng. Lỗi: `FILE_GONE`, `PHONE_NEEDS_APP`, `APP_OUTDATED` |
| `phone.state` | `{ sessionId? , jobId? }` | (2.3.0) chuyển `phone.state` của ứng dụng; `jobId` → phiên của tác vụ `toPhone` (`{ waiting: true }` khi ứng dụng chưa báo `phoneSessionId`). Phiên đã đóng → `{ ended: true }`. Không lưu `url` |
| `phone.close` / `phone.window` | `{ sessionId }` | (2.3.0) chuyển nguyên cho ứng dụng |
| `phone.keep` | `{ sessionId, key }` | (2.3.0) Giữ lại trên máy tính → `{ path }` (thư mục tải của ứng dụng) hoặc `{ error }` |
| `phone.firewall` | `{}` | (2.3.0) chuyển nguyên cho ứng dụng → `{ firewall }` |
| `phone.link` | `{ tabId, streamId }` | (2.2.0) `{ url }` hoặc `{ error: "PHONE_LINK_NA", why }` — `phoneLinkCheck(stream)` (thuần), rồi dò 16 byte **không Referer, không cookie** — như điện thoại sẽ mở (`probe(url, false, { anonymous: true })` của `direct-download.js`); 401/403 hoặc trả về không phải file media → `why: "phNaAuth"`, chỉ là mảnh rời → `why: "phNaStream"`; lỗi mạng thì vẫn cho. Không lưu `url` vào đâu cả |

Service worker phát `ui.changed` (`{ scope: "tab" \| "jobs" \| "history", tabId? }`) để popup đang mở vẽ lại; popup không tự hỏi định kỳ.

### Gửi sang điện thoại — việc của service worker (2.2.0, spec 002)

- **Tác vụ có `meta.phone` đổi trạng thái** → `phone.item` cho ứng dụng: tiến độ ≤ 1 lần/giây (`preparing`, `progress` 0..1); `done` → `ready` + đường dẫn từ `chrome.downloads.search`; `failed` / `cancelled` → `failed` + `errorCode`. Ứng dụng trả `SESSION_GONE` → ngừng gửi cho phiên đó.
- **Nhận `phone.ended`** (qua `app-bridge.js`, bên cạnh `job.update`): mỗi tác vụ hoặc mục lịch sử thuộc `sessionId` đó, có `temp` và không nằm trong `kept`: `chrome.downloads.removeFile(downloadId)` (bỏ qua lỗi "file không còn") → `chrome.downloads.erase({ id })` → lịch sử `phoneTemp: true`. Nằm trong `kept` → `phoneKept: true`. Phát `ui.changed { scope: "jobs" }`.
- **Khi khởi động**: dọn mục lịch sử `phoneTemp && !phoneKept` mà file vẫn còn (`downloads.search` → `exists`) và không thuộc tác vụ nào có `meta.phone` còn sống.
- **`closeWhenIdle(busy)`**: `busy()` trả `true` khi còn tác vụ có `meta.phone` chưa nhận `phone.ended`.
- **Popup**: dưới danh sách luồng có nút **📱 Tải về điện thoại** (`download.stream { …, toPhone: true }`) và liên kết **Mở trên điện thoại (cần Internet) ›** (`phone.link` → khung mã QR SVG `qrSvg(url)` ≈ 220 px, chú thích `phoneQrNote`, nút Quay lại). Lỗi thuộc `NEEDS_APP_CODES` → hộp `phoneNeedsAppBox` + nút Tải ứng dụng (`INSTALLER_URL`), thêm nút Mở trên điện thoại nếu `phoneLink.ok`. Nút mờ khi `phoneLink.ok === false`, tooltip = chữ của `why`.
- **Khung mã QR (2.3.0, `shared/phone-panel.js`)**: ứng dụng chạy ngầm, không mở cửa sổ. Bấm 📱 Tải về điện thoại / Gửi sang điện thoại → popup (hoặc lớp phủ trên trang tác vụ) hiện mã QR `qrSvg(url)`, tiến độ từng mục, số điện thoại đã vào, cảnh báo mạng / tường lửa (nút sửa), nút **‹ Quay lại** (phiên vẫn chạy), **Kết thúc gửi** (`phone.close`), **Mở cửa sổ đầy đủ** (`phone.window`). Hỏi `phone.state` mỗi giây. Tác vụ có phiên chưa đóng có nút **📱 Mã QR** để mở lại khung.
- **Trang tác vụ**: tác vụ `done` có nút **📱 Gửi sang điện thoại** → `phone.send { jobId }`. Tác vụ có `meta.phone` hiện nhãn 📱 + `phoneSending` tới khi nhận `phone.ended`, rồi `phoneSentDeleted` hoặc `phoneKept`.
- **`shared/phone.js`** (thuần, Node test): `phoneLinkCheck(stream)` → `{ ok: true } | { ok: false, why }` theo FR-031: `kind === "MP4"` (không thì `phNaStream`), không `hasPairedAudio` (`phNaSplit`), không `inline` (`phNaInline`), không `ad` (`phNaAd`), host không phải `googlevideo.com` / `youtube.com` (`phNaYoutube`), URL `http(s)` ≤ 1800 ký tự (`phNaLong`). `qrSvg(text, { size = 220, margin = 4 })` → chuỗi `<svg>`, dùng `globalThis.qrcode` (`vendor/qrcode.js`).

## Service worker ⇄ offscreen document (bộ máy tải)

Offscreen document `offscreen/offscreen.html` (lý do `BLOBS`) nạp `vendor/mux.min.js` + `offscreen/engine.js`. Worker tạo khi có tác vụ HLS / ghép, đóng sau 60 s không còn việc (kể cả Blob đang lưu).

| Hướng | `type` | Nội dung |
|---|---|---|
| worker → offscreen | `engine.start` | `{ target: "offscreen", jobId, kind: "hls" \| "pair" \| "file" \| "dash" \| "youtube", job }` — `hls`: `{ url, maxHeight, live }`; `pair`: `{ videoUrl, audioUrl }`; `file`: `{ url }`; `dash`: `{ url, maxHeight }` (MPD tĩnh, fMP4; live / WebM → `UNSUPPORTED_FORMAT`, `ContentProtection` → `DRM`); `youtube`: `{ videoId, maxHeight, live }` (InnerTube `/youtubei/v1/player` bằng client ứng dụng, không cookie — `shared/youtube.js` `CLIENTS`) |
| worker → offscreen | `engine.cancel` / `engine.stop` | `{ target: "offscreen", jobId }` |
| worker → offscreen | `engine.revoke` | `{ target: "offscreen", blobUrl }` — lưu xong / lỗi, giải phóng Blob |
| worker → offscreen | `engine.active` | `{ target: "offscreen" }` → `{ jobIds }` (worker vừa khởi động lại hỏi tác vụ nào còn chạy) |
| offscreen → worker | `engine.event` | `{ jobId, ev: "progress", patch }` (stage `fetching` \| `dlSegments` + `stageArgs [i, n]` \| `dlVideo` \| `dlAudio` \| `mergeAv` \| `recording`, `progress`, `speedBps`, `etaSec`, `liveElapsedSec`, `actualHeight`); `ev: "log", line`; `ev: "done", blobUrl, size`; `ev: "failed", errorCode, detail` |
| offscreen → worker | `engine.hosts` | `{ jobId, hosts, userAgent? }` — trước khi tải từ host mới; worker gắn quy tắc DNR phiên (id ≥ 2000) đặt `Referer` + `Origin` của trang cho request của chính tiện ích (`initiatorDomains: [mã tiện ích]`, `tabIds: [-1]`) tới các host đó rồi mới trả lời. Tác vụ YouTube: không Referer, bỏ `Origin`, đặt `User-Agent` của client InnerTube đang dùng (`userAgent`). Gỡ khi tác vụ xong |

Xong `done`, worker gọi `chrome.downloads.download({ url: blobUrl, filename: "DCDownload/<tiêu đề>.mp4", saveAs })` (stage `saving`), theo dõi tới `complete` rồi `engine.revoke`.

### StreamView (hiển thị một dòng)

```json
{ "id": "s7", "kind": "MP4", "note": "720p", "sizeText": "12.4 MB", "host": "video.xx.fbcdn.net",
  "shortUrl": "https://…", "active": true, "chosen": true, "hasPairedAudio": true, "ad": false, "inline": false, "youtube": false,
  "supported": true, "why": "errPageOnly", "phoneLink": { "ok": false, "why": "phNaSplit" } }
```

`youtube` (2.2.0): dòng YouTube. Mọi request `googlevideo.com/videoplayback` của một khung (frame) gom về **một** luồng (`sniffer.streamUrl(url, frameId)` → khoá `https://googlevideo.com/videoplayback?frame=<frameId>`; bản máy tính `MediaSniffer.StreamKey` gom cả trang), vì trình phát xin từng khúc bằng URL khác nhau (`rn`, `range`, máy chủ, itag hình / tiếng) mà link này đằng nào cũng tải theo mã video của trang / iframe. Dòng đó có `note: "YouTube"`, `host: ""`, `shortUrl: "youtube.com/watch?v=<mã>"` (mã lấy lại từ địa chỉ trang lúc hỏi, nên đổi video bằng pushState vẫn đúng), không có `sizeText`.

`phoneLink` (2.2.0): `{ ok, why? }` của `phoneLinkCheck` — chỉ phần thuần, chưa dò mạng — để popup làm mờ nút **Mở trên điện thoại** kèm lý do.

`supported` = tải được trong trình duyệt; `false` thì `why` là khoá loc giải thích: `errPageOnly` (link googlevideo mà không tìm ra mã video YouTube của trang / iframe). Từ 2.1.0 DASH `.mpd` tải được. `tab.get` trả thêm `youtubeId` (mã video nếu trang là video YouTube, `""` nếu không) — popup cho bấm Tải xuống cả khi chưa bắt được luồng.

## Badge, menu, phím tắt

- Badge: số luồng không phải `AUDIO` của tab; trống khi 0; nền đỏ nếu tab có DRM.
- Menu chuột phải: `dcd-video` (contexts `video`) → như `overlay.download` cho video đó; `dcd-link` (contexts `link`) → link video (`.mp4` / `.m3u8`) thì tải luôn, trang player trung gian thì giải trước, link khác → `UNSUPPORTED_URL`; `dcd-page` (contexts `page`) → như phím tắt (tải luồng `chosenId`).
- Phím tắt `download-active` (mặc định `Alt+Shift+D`) → `download.stream` với luồng `chosenId` của tab hiện tại.
