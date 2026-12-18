# Contract: Phần thêm vào thông điệp nội bộ tiện ích

Bổ sung cho `specs/001-chrome-video-extension/contracts/extension-internal.md`. Sửa doc đó trước khi sửa `shared/protocol.js`.

## Popup / trang tác vụ → service worker

| `type` | Tham số | Phản hồi |
|---|---|---|
| `download.stream` | thêm `toPhone?: boolean` | Như cũ: `{ jobId, engine }` hoặc `{ error }`. Với `toPhone`: trước khi tạo tác vụ, worker nối ứng dụng và gửi `phone.open` (luồng thường) hoặc `job.create` với `toPhone: true` (YouTube). Không nối được → `{ error: "PHONE_NEEDS_APP", phoneLink?: PhoneLinkCheck }`, ứng dụng cũ → `{ error: "APP_OUTDATED" }` |
| `phone.send` | `{ jobId }` | `{}` hoặc `{ error }`. Lấy đường dẫn: tác vụ `engine: "app"` → `outputPath`; tác vụ trình duyệt → `chrome.downloads.search({ id: downloadId })[0].filename` (phải `state: "complete"` và `exists`). Rồi gửi `phone.send` cho ứng dụng. Lỗi: `FILE_GONE`, `PHONE_NEEDS_APP`, `APP_OUTDATED` |
| `phone.link` | `{ tabId, streamId }` | `{ url }` hoặc `{ error: "PHONE_LINK_NA", why }`. Gồm `phoneLinkCheck(stream)` (thuần), rồi dò 16 byte **không Referer** (dùng `probe` của `direct-download.js`). 401/403 → `why: "phNaAuth"`. Không lưu `url` vào đâu cả |

`tab.get` → mỗi `StreamView` thêm `phoneLink: { ok, why? }` (chỉ phần thuần, chưa dò mạng) để popup làm mờ nút **Mở trên điện thoại** kèm lý do.

## Service worker: việc mới

- **Khi tác vụ có `meta.phone` đổi trạng thái**: gửi `phone.item` cho ứng dụng.
  - Tiến độ: ≤ 1 lần/giây.
  - `done`: gửi `ready` + đường dẫn lấy từ `chrome.downloads.search`.
  - `failed` / `cancelled`: gửi `failed` + `errorCode`.
- **Khi nhận `phone.ended`** (qua `app-bridge.js`, bên cạnh `job.update`): với mỗi tác vụ hoặc mục lịch sử thuộc `sessionId` đó, có `temp` và không nằm trong `kept`:
  1. `chrome.downloads.removeFile(downloadId)` (bỏ qua lỗi "file không còn");
  2. `chrome.downloads.erase({ id })`;
  3. lịch sử: `phoneTemp: true`.

  Mục nằm trong `kept` → `phoneKept: true`.
- **Khi khởi động**: dọn các mục lịch sử `phoneTemp && !phoneKept` mà file vẫn còn (`downloads.search` → `exists`) và không thuộc tác vụ nào đang có `meta.phone` còn sống.
- **`closeWhenIdle(busy)`**: `busy()` trả `true` khi còn tác vụ có `meta.phone` mà chưa nhận `phone.ended`.
- **`ui.changed`**: phát `{ scope: "jobs" }` khi `phone.ended` làm đổi lịch sử.

## Popup

**Hàng nút** dưới danh sách luồng:

```text
[ ⬇ Tải xuống ]  [ 📱 Tải về điện thoại ]
                  Mở trên điện thoại (cần Internet) ›
```

- **📱 Tải về điện thoại** → `download.stream { …, toPhone: true }`. Nếu lỗi thuộc `NEEDS_APP_CODES`, popup hiện:
  - hộp "Cần ứng dụng DCDownload để gửi qua Wi-Fi không cần Internet" + nút **Tải ứng dụng** (`INSTALLER_URL`);
  - nếu `phoneLink.ok`: thêm nút **Mở trên điện thoại (cần Internet)**.
- **Mở trên điện thoại** → `phone.link`. Được `url` thì popup đổi sang khung mã QR:
  - SVG vẽ từ `shared/phone.js` `qrSvg(url)`, cạnh khoảng 220 px;
  - chú thích "Điện thoại cần có Internet · Link có thể hết hạn sau ít phút";
  - nút **Quay lại**.
- **Nút mờ** khi `phoneLink.ok === false`: tooltip là chữ của `why`.

## Trang tác vụ (`jobs/jobs.js`)

- Tác vụ `done` có thêm nút **📱 Gửi sang điện thoại** cạnh "Mở video" và "Mở thư mục" → `phone.send { jobId }`.
- Tác vụ có `meta.phone` hiện nhãn **📱** và dòng "Đang gửi sang điện thoại" cho tới khi nhận `phone.ended`. Sau đó: "Đã gửi, bản trên máy đã xoá" hoặc "Đã giữ lại trên máy".

## `shared/phone.js` (thuần, Node test được)

```js
export function phoneLinkCheck(stream)  // → { ok: true } | { ok: false, why }
export function qrSvg(text, { size = 220, margin = 4 } = {})  // → chuỗi <svg>, dùng globalThis.qrcode (vendor/qrcode.js)
```

**Quy tắc `phoneLinkCheck`** (FR-031):
- `kind === "MP4"` (không phải `HLS`, `DASH`, `AUDIO`, `EMBED`), nếu không thì `phNaStream`;
- không `hasPairedAudio`, nếu có thì `phNaSplit`;
- không `inline`, nếu có thì `phNaInline`;
- không `ad`, nếu có thì `phNaAd`;
- host không phải `googlevideo.com` / `youtube.com`, nếu là thì `phNaYoutube`;
- URL `http(s)` dài ≤ 1800 ký tự, nếu không thì `phNaLong`.
