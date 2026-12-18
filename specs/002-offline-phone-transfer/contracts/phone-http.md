# Contract: Máy chủ HTTP cục bộ ⇄ trang trên điện thoại

Máy chủ: `Services/Phone/PhoneServer.cs`.
- **Nghe**: `0.0.0.0:<cổng>`, cổng trong dải **47821–47830** (R4). Chỉ chạy khi một phiên gửi đang ở trạng thái `Sharing`.
- **Giao thức**: HTTP/1.1, có keep-alive. Không HTTPS.
- **Tiền tố**: mọi route nằm dưới `/t/<token>/`, với `<token>` là 22 ký tự base64url (R3).

## Quy tắc chung

| Tình huống | Trả lời |
|---|---|
| Phương thức khác `GET` / `HEAD` | `405`, `Allow: GET, HEAD` |
| Đường dẫn không bắt đầu bằng `/t/<token>/` đúng của phiên | `404`, thân rỗng. Không phân biệt "sai mã" với "không tồn tại" |
| `itemId` không thuộc phiên, hoặc mục chưa `Ready` | `404` |
| File của mục đã biến mất trên đĩa | `410`; mục chuyển sang `Failed` / `FILE_GONE` |
| Header request > 16 KB | `431` rồi đóng kết nối |
| Quá 32 kết nối đồng thời | `503`, `Retry-After: 2` |

**Header luôn có**:
- `Cache-Control: no-store`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`

**Header riêng trang HTML**: `Content-Security-Policy: default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'`. Trang không gọi tài nguyên ngoài (FR-002).

## Routes

| Route | Mô tả |
|---|---|
| `GET /t/<token>/` | Trang HTML (nhúng trong exe). Chữ đã chèn sẵn theo ngôn ngữ của ứng dụng: `<script>window.DCD = { lang, text: {…} }</script>` |
| `GET /t/<token>/api/state` | Trạng thái phiên, JSON bên dưới. Trang hỏi mỗi 1,5 s |
| `GET /t/<token>/thumb/<itemId>.jpg` | Ảnh thu nhỏ. `404` nếu chưa có |
| `GET\|HEAD /t/<token>/v/<itemId>` | File để **xem thử**: `Content-Disposition: inline`. **Không** tính vào tiến độ nhận (R9) |
| `GET\|HEAD /t/<token>/f/<itemId>/<tên đã encode>` | File để **tải về**: `Content-Disposition: attachment; filename="<ascii>"; filename*=UTF-8''<percent-encoded>`. Tính vào tiến độ nhận. Đặt tên ở cuối URL để trình duyệt nào bỏ qua `Content-Disposition` vẫn lưu đúng tên |

### Range (route `v` và `f`)

- Luôn gửi `Accept-Ranges: bytes`, `Content-Type` theo đuôi file (`video/mp4`, `video/webm`, `video/x-matroska`, `video/quicktime`, `audio/mpeg`, `audio/mp4`…, mặc định `application/octet-stream`), cùng `Last-Modified` và `ETag` (`"<size>-<mtime ticks>"`).
- Không có `Range` → `200`, `Content-Length` = kích thước file.
- Có `Range: bytes=a-b` / `a-` / `-n` (**một** khoảng) hợp lệ → `206`, `Content-Range: bytes a-b/size`.
- Nhiều khoảng (`bytes=0-1,5-9`) → bỏ qua Range, trả `200` cả file.
- Khoảng nằm ngoài file → `416`, `Content-Range: bytes */size`.
- Có `If-Range` không khớp `ETag` → trả `200` cả file.

### `api/state`

```json
{
  "lang": "vi",
  "pc": "LAPTOP-TIN",
  "items": [
    {
      "id": "i1",
      "name": "Bài hát hay nhất.mp4",
      "size": 104857600,
      "state": "ready",
      "progress": null,
      "thumb": true,
      "iosOk": false,
      "androidOk": true,
      "errorCode": null
    }
  ],
  "you": { "platform": "ios", "received": { "i1": 0.42 } }
}
```

- `state`: `preparing` | `converting` | `ready` | `failed`.
- `progress`: 0–1, chỉ khi `preparing` / `converting` (phía máy tính).
- `you`: điện thoại đang hỏi, nhận theo IP. `received` là phần đã tải của từng mục (R9), để trang hiện "✓ Đã tải" khi = 1.
- `pc`: tên máy tính, chỉ để hiển thị "Đang nhận từ LAPTOP-TIN".
- Không bao giờ có đường dẫn trên máy tính, mã, SSID hay mật khẩu.

### Trang HTML: hành vi bắt buộc

- `state = preparing` → thanh tiến độ "Máy tính đang chuẩn bị video… x %". Chuyển sang `ready` thì hiện nút **Tải về** mà không tải lại trang (FR-027).
- `failed` → dòng lỗi theo `errorCode`.
- `api/state` trả `404` hai lần liên tiếp → "Phiên gửi đã kết thúc. Quét mã mới trên máy tính", và ngừng hỏi.
- Chạm ảnh thu nhỏ → `<video controls playsinline preload="none" src="v/<id>">` (FR-008).
- **Tải tất cả** hiện khi có ≥ 2 mục `ready`: lần lượt kích hoạt từng `<a download>`, cách nhau 1,5 s.
- Trên iOS: hộp "Lưu vào Ảnh: mở **Tệp** → giữ video → **Lưu video**". Mục `iosOk = false` → cảnh báo "Video này có thể không phát được trên iPhone".
- Trên Android: mục `androidOk = false` → cảnh báo tương tự.
