# Contract: Tiện ích ⇄ Ứng dụng đồng hành (Native Messaging)

**Protocol version**: `1` · Host name: `com.dcdownload.host`

## Vận chuyển

```text
Tiện ích ──connectNative──► DCDownload.exe (host, chuyển tiếp) ──named pipe──► DCDownload.exe --agent
```

- Khung: 4 byte độ dài (uint32 little-endian) + JSON UTF-8. Dùng y nguyên trên stdio và trên pipe.
- Agent → tiện ích ≤ 1 MB / thông điệp. Tiện ích → agent ≤ 4 MB.
- Mọi thông điệp có `type`. Yêu cầu có `reqId` (string); phản hồi mang cùng `reqId` và `ok: true|false`. Sự kiện (agent tự đẩy) không có `reqId`.
- Lỗi: `{ "reqId", "ok": false, "errorCode": "...", "detail": "..." }` — `detail` chỉ để ghi log, không hiện cho người dùng.

### Host manifest (`<thư mục cài>\dcdownload-host.json`)

```json
{
  "name": "com.dcdownload.host",
  "description": "DCDownload companion",
  "path": "DCDownload.exe",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://<EXTENSION_ID>/"]
}
```

Đăng ký tại `HKCU\Software\{Google\Chrome | Microsoft\Edge | Chromium | BraveSoftware\Brave-Browser | CocCoc\Browser | Vivaldi}\NativeMessagingHosts\com.dcdownload.host` (giá trị mặc định = đường dẫn file json).

### Dòng lệnh `DCDownload.exe`

| Gọi | Hành vi |
|---|---|
| `DCDownload.exe chrome-extension://<id>/ [--parent-window=N]` | Chế độ host (do trình duyệt gọi). Không hiện cửa sổ. |
| `DCDownload.exe --agent` | Chế độ agent nền. Một bản duy nhất / người dùng. |
| `DCDownload.exe --register-host` | Ghi host manifest + khoá registry cho thư mục exe hiện tại, rồi thoát. Mã thoát 0 = thành công. |
| `DCDownload.exe --unregister-host` | Gỡ các khoá trên. |
| `DCDownload.exe` (không tham số) | Ứng dụng máy tính như hiện nay. |
| `DCDownload.exe --send <file> [<file>…]` | Mở riêng cửa sổ Gửi sang điện thoại với các file đó (ứng dụng WPF bình thường, không mở cửa sổ chính). Đóng cửa sổ là thoát. (spec 002) |
| `DCDownload.exe --send … --print-url` | **Chỉ bản Debug**: in URL trang điện thoại (có mã bí mật) ra stdout, cho `tools/phone-check.ps1`. |

---

## Bắt tay

**→ `hello`**
```json
{ "type": "hello", "reqId": "1", "protocol": 1, "extVersion": "1.0.0", "language": "vi" }
```

**← phản hồi**
```json
{ "reqId": "1", "ok": true, "protocol": 1, "appVersion": "2.2.0",
  "engine": { "ytdlp": true, "ffmpeg": true, "deno": true },
  "ai": { "tool": true, "gpu": null },
  "defaultFolder": "D:\\vid",
  "extensionDir": "C:\\Users\\…\\DCDownload\\extension",
  "features": ["phone"],
  "jobs": [ /* JobSnapshot của các tác vụ chưa acked */ ] }
```

`features` (spec 002): tính năng thêm mà ứng dụng có. Thiếu `features` hoặc thiếu `"phone"` → tiện ích không gửi lệnh `phone.*` mà báo `APP_OUTDATED` (hiện nút tải ứng dụng mới). `Protocol.Version` vẫn là `1` vì chỉ thêm lệnh.

`extensionDir`: thư mục tiện ích cạnh exe (rỗng nếu không thấy) — trang hướng dẫn hiện đường dẫn này cho bước "Load unpacked".

Quy tắc: `protocol` khác nhau → agent trả `ok:false, errorCode:"PROTOCOL_MISMATCH"`, tiện ích hiện hướng dẫn cập nhật (FR-033b). `ai.gpu = null` nghĩa là đang dò; agent đẩy `status` khi xong.

---

## Yêu cầu (tiện ích → agent)

| `type` | Tham số | Phản hồi `ok:true` |
|---|---|---|
| `job.create` | `JobRequest` (dưới) | `{ jobId, childJobIds? }` — trùng `jobId` đã có thì trả lại tác vụ cũ, không tạo thêm. `playlist: true` → agent bung playlist (`yt-dlp --flat-playlist -J`) thành các tác vụ con `"<jobId>-<n>"` (n từ 1), trả `childJobIds`; tác vụ cha không tự tải |
| `job.cancel` | `{ jobId }` | `{}` |
| `job.stop` | `{ jobId }` — dừng ghi livestream, giữ phần đã ghi | `{}` |
| `job.retry` | `{ jobId }` | `{}` — `SESSION_EXPIRED` nếu agent không còn ngữ cảnh phiên |
| `job.ack` | `{ jobIds: [] }` | `{}` — cho phép agent bỏ khỏi journal |
| `job.log` | `{ jobId, fromLine?: 0, maxLines?: 500 }` | `{ lines: [], nextLine, total }` |
| `job.list` | `{}` | `{ jobs: JobSnapshot[] }` |
| `file.open` | `{ path }` | `{}` — `FILE_GONE` nếu không còn |
| `file.reveal` | `{ path }` | `{}` — mở Explorer chọn sẵn file |
| `folder.pick` | `{ initial }` | `{ folder }` hoặc `ok:false, errorCode:"CANCELLED"` |
| `probe.formats` | `{ url, cookies, referer, userAgent }` | `{ maxHeight, live, title }` |
| `engine.update` | `{}` | `{ version }` — chạy `yt-dlp -U` |
| `settings.push` | `{ maxParallel, language }` | `{}` |
| `phone.send` | `{ items: [{ path, name }] }` | `{ sessionId }` — xem "Gửi sang điện thoại" |
| `phone.open` | `{ temp, items: [{ key, name }] }` | `{ sessionId }` |
| `phone.item` | `{ sessionId, key, state, progress? , path?, errorCode? }` | `{}` — `SESSION_GONE` nếu phiên đã đóng |
| `phone.state` | `{ sessionId }` | `PhoneState` — mã QR hiện ngay trong tiện ích (xem dưới) |
| `phone.close` | `{ sessionId }` | `{}` — kết thúc phiên (như đóng cửa sổ gửi) |
| `phone.window` | `{ sessionId }` | `{}` — mở cửa sổ gửi đầy đủ của ứng dụng cho phiên này (Wi-Fi tạm, USB, Giữ lại, chuyển định dạng) |
| `phone.firewall` | `{}` | `{ firewall }` — hộp UAC thêm luật tường lửa (người dùng huỷ → `firewall` vẫn khác `"ok"`) |
| `phone.keep` | `{ sessionId, key }` | `{ path }` — Giữ lại trên máy tính: bản tạm trong thư mục phiên chuyển sang thư mục tải của ứng dụng |

Agent chỉ chấp nhận `file.open` / `file.reveal` với đường dẫn **là output của một tác vụ nó đã tạo** (chống tiện ích bị lợi dụng mở file bất kỳ). Để mục lịch sử mở được file cả sau khi tác vụ đã ack / agent khởi động lại, agent giữ danh sách đường dẫn đã tạo trong `AppRoot\outputs.json` (chỉ đường dẫn, 1000 mục mới nhất, không ghi tác vụ ẩn danh).

### JobRequest

```json
{
  "jobId": "0b6e…",
  "source": { "type": "stream", "url": "https://…/v.mp4", "kind": "MP4",
              "audioUrl": "https://…/a.mp4" },
  "pageUrl": "https://www.facebook.com/…",
  "title": "Tên video",
  "quality": 0,
  "playlist": false,
  "upscaleTarget": 0,
  "folder": "D:\\vid",
  "live": false,
  "incognito": false,
  "session": {
    "referer": "https://www.facebook.com/",
    "userAgent": "Mozilla/5.0 …",
    "cookies": [ { "domain": ".facebook.com", "hostOnly": false, "path": "/",
                   "secure": true, "expirationDate": 1790000000, "name": "c_user", "value": "…" } ]
  }
}
```

- `source.type = "page"` → `url` là link trang, yt-dlp tự trích xuất (US2).
- `source.kind = "EMBED"` không bao giờ được gửi — tiện ích phải giải trang nhúng trước (FR-008).
- `quality`: 0 tốt nhất (≤2160, ưu tiên vp9) · 1 ≤1440 vp9 · 2 ≤1080 avc1 · 3 ≤720 avc1 · 4 ≤480 avc1 · 5 MP3 — đúng như `YtDlpRunner.BuildDownloadArgs`.
- `audioUrl` có mặt và `quality ≠ 5` → tải hai luồng rồi ghép. `quality = 5` với `audioUrl` → chỉ tải luồng tiếng.
- `toPhone: true` (spec 002, dùng cho YouTube, tác vụ `engine: "app"`): agent
  1. mở phiên gửi ngay khi tác vụ bắt đầu chạy, với mục `Preparing` (`Owner = App`, `Temp = true`, `key = jobId`);
  2. tải vào `%TEMP%\DCDownload\phone\<sessionId>\` thay vì `folder`, ưu tiên H.264 + AAC (`forPhone`, research 002 R10);
  3. cập nhật tiến độ mục theo tiến độ tác vụ;
  4. xoá bản tạm khi phiên kết thúc, trừ khi người dùng bấm **Giữ lại trên máy tính**. Khi đó file chuyển sang `folder` và `job.update` mang `outputPath` mới.

### Gửi sang điện thoại (spec 002)

**`phone.send`** — gửi file đã tải xong:

```json
{ "type": "phone.send", "reqId": "7",
  "items": [ { "path": "C:\\Users\\a\\Downloads\\DCDownload\\Video hay.mp4", "name": "Video hay.mp4" } ] }
```

- Mở phiên gửi mới **chạy ngầm** (không mở cửa sổ — tiện ích tự hiện mã QR qua `phone.state`), hoặc **thêm vào** phiên đang mở của agent.
- Mỗi `path` phải qua kiểm tra FR-024 (đường dẫn tuyệt đối, file thường còn tồn tại, không phải thư mục / liên kết, đuôi media). Sai một mục → bỏ mục đó. Sai tất cả → lỗi `FILE_GONE` hoặc `UNSUPPORTED_FORMAT`.
- Phản hồi `{ ok: true, sessionId }`. URL (có mã bí mật) chỉ trả qua `phone.state`.

**`phone.open`** — mở phiên cho video **sắp** tải (Tải về điện thoại):

```json
{ "type": "phone.open", "reqId": "8", "temp": true,
  "items": [ { "key": "j-1734312345-3", "name": "Video hay.mp4" } ] }
```

- Mở phiên ngầm ngay, các mục ở trạng thái `Preparing`; tiện ích hiện mã QR luôn (FR-027).
- Mục tạo bằng lệnh này có `Owner = Extension`: ứng dụng **không bao giờ xoá** file tiện ích lưu bằng `chrome.downloads` (research 002 R12) — tiện ích tự xoá khi nhận `phone.ended`.
- **Gửi thẳng file vào phiên (2.3.0)**: Chrome bật "Hỏi vị trí lưu từng tệp" thì `chrome.downloads` LUÔN hiện hộp chọn nơi lưu, kể cả `saveAs: false`. Nên video tải cho điện thoại không đi qua `chrome.downloads` nữa: bộ máy tải (offscreen) dựng xong Blob rồi `PUT http://127.0.0.1:<cổng>/t/<mã>/up/<key>` (cổng + mã lấy từ `url` của `phone.state`, không lưu ở đâu). Máy chủ:
  - chỉ nhận từ địa chỉ loopback (`403` nếu khác — điện thoại trong mạng không ghi được gì lên máy tính), mã sai → `404`;
  - mục phải có `Key = key`, `Owner = Extension`, đang `Preparing` (`409` nếu không); cần `Content-Length` (`411`); thiếu chỗ trống → `507`;
  - đuôi của `name` không phải media → `415`; nhận đủ byte → trả `201` ngay, mục sang `Converting`;
  - **chuẩn hoá cho điện thoại (2.3.1)**: bộ máy tải trong trình duyệt ra MP4 phân mảnh (fMP4, thời lượng 0, không tua được — nhiều trình phát trên điện thoại không mở) hoặc MPEG-TS thô (xem dưới), có khi hình HEVC thẻ `hev1` / VP9 / AV1, tiếng Opus / E-AC-3. Nên ứng dụng luôn chạy ffmpeg từ `.part` ra `<tên>.mp4` (`.m4a` nếu chỉ có tiếng) trong thư mục tạm: hình H.264 → chép nguyên, HEVC → chép nguyên + thẻ `hvc1`, codec khác → libx264; tiếng AAC / MP3 → chép nguyên, khác → AAC; luôn `+faststart`. Chỉ chép lại (vài giây) là trường hợp thường gặp; `phone.state` báo `converting` + `progress`. ffprobe/ffmpeg lỗi → dùng nguyên file nhận được. Xong → kiểm FR-024 rồi `Ready`; lỗi → mục `Failed`. Phiên kết thúc giữa chừng → dừng ffmpeg.
  File này là bản tạm của ứng dụng: xoá cùng thư mục phiên khi kết thúc, trừ khi `phone.keep`.

**`phone.item`** — cập nhật một mục đang chuẩn bị:

```json
{ "type": "phone.item", "reqId": "9", "sessionId": "a1b2c3d4e5f6", "key": "j-1734312345-3", "state": "preparing", "progress": 0.45 }
{ "type": "phone.item", "reqId": "10", "sessionId": "a1b2c3d4e5f6", "key": "j-1734312345-3", "state": "ready", "path": "C:\\…\\Video hay.mp4" }
{ "type": "phone.item", "reqId": "11", "sessionId": "a1b2c3d4e5f6", "key": "j-1734312345-3", "state": "failed", "errorCode": "SESSION_EXPIRED" }
```

- `ready`: `path` phải qua kiểm tra FR-024. Không qua → mục chuyển `Failed` / `FILE_GONE`, phản hồi lỗi cùng mã.
- Tiện ích gửi tối đa 1 lần/giây cho mỗi mục khi `preparing`.
- Phiên đã đóng → lỗi `SESSION_GONE`; tiện ích ngừng gửi cho phiên đó.

**Phiên ngầm (2.3.0)**: phiên do agent mở (`phone.send`, `phone.open`, `job.create { toPhone }`) **không mở cửa sổ**. Máy chủ LAN vẫn chạy trong agent; tiện ích hiện mã QR + tiến độ trong popup / trang tác vụ. Phiên kết thúc khi tiện ích gửi `phone.close`, khi người dùng đóng cửa sổ gửi (nếu đã mở bằng `phone.window`), hoặc sau 15 phút không có điện thoại nào (FR-011) → `phone.ended` như cũ.

**`phone.state`** — tiện ích hỏi mỗi giây khi đang hiện mã QR:

```json
{ "ok": true, "reqId": "12", "url": "http://192.168.1.5:47821/t/<mã>/", "state": "sharing",
  "network": { "kind": "Wifi", "isPublic": false }, "firewall": "ok", "receivers": 1,
  "items": [ { "key": "j-1", "name": "Video hay.mp4", "state": "preparing", "progress": 0.45, "size": 0, "received": false } ] }
```

- `url` rỗng khi chưa có mạng LAN (`network: null`) — tiện ích mời mở cửa sổ đầy đủ để bật Wi-Fi tạm. Mỗi lần hỏi, phiên chưa có mạng thì chọn lại.
- `state`: `sharing` · `failed` (không mở được cổng). `items[].state`: `preparing` · `ready` · `converting` · `failed`.
- `firewall`: `ok` · `missing` · `blocked` (dò lại tối đa 10 s một lần).
- Phiên không còn → `SESSION_GONE`.
- **Riêng tư (FR-025)**: `url` chứa mã bí mật — tiện ích chỉ giữ trong bộ nhớ của trang đang hiện mã QR, không bao giờ ghi vào `chrome.storage`, lịch sử hay log. Agent cũng không ghi.

---

## Sự kiện (agent → tiện ích)

| `type` | Nội dung |
|---|---|
| `job.update` | `JobSnapshot` — tối đa 4 lần/giây/tác vụ, và luôn gửi khi đổi `state` |
| `status` | `{ engine, ai }` khi thay đổi (vd dò GPU xong, cập nhật engine xong) |
| `phone.ended` | `{ sessionId, kept: [key], received: [key] }` — phiên gửi của agent kết thúc (đóng cửa sổ hoặc 15 phút rảnh). `kept`: các `key` người dùng giữ lại; `received`: các `key` có ít nhất một điện thoại đã nhận đủ. Với mục `temp` không có trong `kept`, tiện ích gọi `chrome.downloads.removeFile` + `erase` và đánh dấu lịch sử `phoneTemp` (spec 002) |

### JobSnapshot

```json
{ "jobId": "0b6e…", "state": "running", "stage": "dlVideo",
  "progress": 42.5, "speedBps": 3145728, "etaSec": 37, "liveElapsedSec": null,
  "title": "Tên video", "outputPath": "", "upscaledPath": "",
  "requestedHeight": 1080, "actualHeight": 720,
  "errorCode": null, "createdAt": 1765780000000, "finishedAt": null,
  "live": false, "incognito": false, "acked": false, "parentJobId": null,
  "phoneSessionId": null }
```

`phoneSessionId` (spec 002): phiên gửi của tác vụ `toPhone`, `null` với tác vụ thường.

`incognito` (từ `JobRequest.incognito`): tác vụ của tab ẩn danh — agent không ghi vào `jobs.json` hay `outputs.json`, tiện ích không ghi lịch sử.

`requestedHeight` / `actualHeight`: chiều cao xin theo `quality` và chiều cao thật của file (ffprobe) khi xong; `actualHeight < requestedHeight` → tiện ích báo "nguồn không có chất lượng này, đã lấy mức cao nhất sẵn có" (US2-AS2). Cả hai là `0` với MP3 hoặc khi không xác định.

`state`: `queued | running | merging | upscaling | done | failed | cancelled` (xem [data-model.md](../data-model.md) §4).

---

## Mã lỗi

| `errorCode` | Khi nào | Tiện ích hiển thị (khoá loc) |
|---|---|---|
| `PROTOCOL_MISMATCH` | Lệch phiên bản giao thức | `errIncompatible` |
| `AGENT_START_FAILED` | Host không khởi chạy / không nối được agent sau 5 s (host tự trả lời `hello` bằng lỗi này rồi thoát) | `errAgentStart` |
| `ENGINE_MISSING` | Thiếu yt-dlp / ffmpeg | `errEngineMissing` |
| `UNSUPPORTED_URL` | yt-dlp không hỗ trợ trang (khớp `LooksUnsupported`) | `rescueTitle` + gợi ý phát video (FR-017) |
| `DRM` | Nguồn có DRM | `errDrm` |
| `FRAGMENT_ONLY` | File là mảnh rời (`IsBareFragment`) — đã xoá | `fragOnly` |
| `MERGE_FAILED` | Ghép hình–tiếng lỗi — giữ hai file tạm | `mergeFail` |
| `UPSCALE_FAILED` | AI lỗi — file gốc còn nguyên | `upFail` |
| `NO_GPU` / `NO_AI_TOOL` | Yêu cầu AI khi không đủ điều kiện | `upscaleNoGpu` / `upscaleNoTool` |
| `SESSION_EXPIRED` | Thử lại khi agent không còn ngữ cảnh phiên, hoặc máy chủ trả 401/403 | `errSession` |
| `DISK` | Hết chỗ / không ghi được thư mục | `errDisk` |
| `FILE_GONE` | `file.open/reveal` với file đã mất | `msgFileGone` |
| `DOWNLOAD_FAILED` | Lỗi khác của yt-dlp | `failed` + nút xem log |
| `CANCELLED` | Người dùng hủy hộp thoại / tác vụ | — |
| `APP_OUTDATED` | Ứng dụng chưa có tính năng điện thoại (`hello` thiếu `features: ["phone"]`) — tiện ích tự đặt, agent không trả | `errAppOutdated` + nút tải ứng dụng |
| `PHONE_NEEDS_APP` | Không nối được ứng dụng khi bấm Gửi / Tải về điện thoại — tiện ích tự đặt | `errPhoneNeedsApp` + nút tải ứng dụng |
| `SESSION_GONE` | `phone.item` cho phiên gửi đã đóng | `errPhoneSessionGone` |
| `UNSUPPORTED_FORMAT` | `phone.send` / `phone.item` với file không phải media | `errNotMediaFile` |
