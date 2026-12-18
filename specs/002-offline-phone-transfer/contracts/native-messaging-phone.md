# Contract: Phần thêm vào native messaging (tiện ích ⇄ ứng dụng) cho "Gửi sang điện thoại"

Bổ sung cho `specs/001-chrome-video-extension/contracts/native-messaging.md`. Phần vận chuyển, bắt tay, `reqId`/`ok`/`errorCode` giữ nguyên như ở đó.

`Protocol.Version` vẫn là **1** (chỉ thêm lệnh). Khi cài đặt, sửa doc 001 trước, rồi mới sửa code (theo CLAUDE.md).

## Bắt tay

Phản hồi `hello` thêm:

```json
{ "features": ["phone"] }
```

Nếu ứng dụng không trả `features` hoặc thiếu `"phone"`, tiện ích không gửi lệnh `phone.*` mà báo `APP_OUTDATED` (người dùng thấy nút tải ứng dụng mới).

## Yêu cầu (tiện ích → agent)

### `phone.send`: gửi file đã tải xong

```json
{ "type": "phone.send", "reqId": "7",
  "items": [ { "path": "C:\\Users\\a\\Downloads\\DCDownload\\Video hay.mp4", "name": "Video hay.mp4" } ] }
```

- Mở cửa sổ gửi mới, hoặc **thêm vào** phiên đang mở của agent nếu cửa sổ còn mở. Đưa cửa sổ lên trên cùng.
- Mỗi `path` phải qua kiểm tra FR-024 (data-model §2). Sai một mục → bỏ mục đó. Sai tất cả → lỗi.
- Phản hồi: `{ ok: true, sessionId }`. **Không** trả URL hay mã bí mật.
- Lỗi: `FILE_GONE` (không còn file), `UNSUPPORTED_FORMAT` (không phải file media).

### `phone.open`: mở phiên cho video **sắp** tải (Tải về điện thoại)

```json
{ "type": "phone.open", "reqId": "8", "temp": true,
  "items": [ { "key": "j-1734312345-3", "name": "Video hay.mp4" } ] }
```

- Mở cửa sổ gửi ngay, các mục ở trạng thái `Preparing`, mã QR hiện luôn (FR-027).
- Mục tạo bằng lệnh này có `Owner = Extension`: ứng dụng **không bao giờ xoá** file của chúng (R12).
- Phản hồi: `{ ok: true, sessionId }`.

### `phone.item`: cập nhật một mục đang chuẩn bị

```json
{ "type": "phone.item", "reqId": "9", "sessionId": "a1b2c3d4e5f6", "key": "j-1734312345-3",
  "state": "preparing", "progress": 0.45 }
{ "type": "phone.item", "reqId": "10", "sessionId": "a1b2c3d4e5f6", "key": "j-1734312345-3",
  "state": "ready", "path": "C:\\Users\\a\\Downloads\\DCDownload\\Video hay.mp4" }
{ "type": "phone.item", "reqId": "11", "sessionId": "a1b2c3d4e5f6", "key": "j-1734312345-3",
  "state": "failed", "errorCode": "SESSION_EXPIRED" }
```

- `ready`: `path` phải qua kiểm tra FR-024. Không qua → mục chuyển `Failed` / `FILE_GONE`, phản hồi lỗi cùng mã.
- Tiện ích gửi tối đa 1 lần/giây cho mỗi mục khi `preparing`.
- Phản hồi: `{ ok: true }`. Phiên đã đóng → lỗi `SESSION_GONE`, và tiện ích ngừng gửi cho phiên đó.

### `job.create`: thêm trường `toPhone`

```json
{ "type": "job.create", "reqId": "12", "job": { "...JobRequest như 001...": "", "toPhone": true } }
```

Dùng cho YouTube (tác vụ `engine: "app"`). Agent làm như sau:
1. tải vào `%TEMP%\DCDownload\phone\<sessionId>\` thay vì `Folder`, ưu tiên định dạng phát được trên điện thoại (R10);
2. mở phiên gửi ngay khi tác vụ bắt đầu chạy, với mục `Preparing` (`Owner = App`, `Temp = true`);
3. cập nhật tiến độ mục theo tiến độ tác vụ;
4. xoá bản tạm khi phiên kết thúc, trừ khi được giữ lại. Khi đó file được chuyển sang `Folder` và `job.update` mang `outputPath` mới.

`JobSnapshot` thêm `phoneSessionId` (chuỗi hoặc `null`).

## Sự kiện (agent → tiện ích)

### `phone.ended`

```json
{ "type": "phone.ended", "sessionId": "a1b2c3d4e5f6", "kept": ["j-1734312345-3"], "received": ["j-1734312345-3"] }
```

Phát cho mọi host khi phiên kết thúc (đóng cửa sổ hoặc 15 phút rảnh).
- `kept`: các `key` người dùng chọn giữ lại.
- `received`: các `key` có ít nhất một điện thoại đã nhận đủ.

Với mục `temp` không có trong `kept`, tiện ích gọi `chrome.downloads.removeFile` + `erase` và đánh dấu lịch sử (`phoneTemp`, data-model §6).

## Mã lỗi mới

| Mã | Ý nghĩa | Khoá loc (tiện ích) |
|---|---|---|
| `APP_OUTDATED` | Ứng dụng chưa có tính năng điện thoại | `errAppOutdated` |
| `PHONE_NEEDS_APP` | Không nối được ứng dụng khi bấm Gửi / Tải về điện thoại | `errPhoneNeedsApp` |
| `SESSION_GONE` | Phiên gửi đã đóng | `errPhoneSessionGone` |
| `UNSUPPORTED_FORMAT` | (đã có ở tiện ích) file không phải media | `errDash` → đổi thành `errNotMediaFile` khi đến từ `phone.*` |

`APP_OUTDATED` và `PHONE_NEEDS_APP` được thêm vào `NEEDS_APP_CODES` (popup / trang tác vụ hiện nút tải ứng dụng).

## Dòng lệnh `DCDownload.exe` (bổ sung)

| Lệnh | Ý nghĩa |
|---|---|
| `--send <file> [<file>…]` | Mở riêng cửa sổ gửi với các file đó (ứng dụng WPF bình thường, không mở `MainWindow`) |
| `--send … --print-url` | **Chỉ bản Debug**: in URL trang (có mã) ra stdout, cho `tools/phone-check.ps1` |
