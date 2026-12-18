# Data Model: Chuyển video sang điện thoại

Các thực thể sống **trong bộ nhớ** suốt một phiên gửi. Không có thực thể nào ghi xuống đĩa, trừ:
- bản tạm của video (§2) và file `.lock` của phiên;
- cờ `phoneTemp` trong lịch sử của tiện ích (§6).

Mã bí mật, SSID và mật khẩu không bao giờ ra khỏi bộ nhớ (FR-025).

## 1. PhoneSession (C#, `Services/Phone/PhoneSession.cs`)

Một lần mở cửa sổ gửi.

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `Id` | string | 12 ký tự hex ngẫu nhiên. Dùng làm tên thư mục tạm và `sessionId` trong native messaging. **Không** phải mã bí mật |
| `Token` | string | 128 bit base64url (22 ký tự), nằm trong đường dẫn `/t/<Token>/`. Chỉ trong RAM |
| `Items` | `List<PhoneItem>` | Thứ tự hiển thị. Thêm được trong phiên (kéo-thả, `phone.send` tiếp vào phiên đang mở) |
| `Receivers` | `Dictionary<IPAddress, Receiver>` | Điện thoại đã kết nối |
| `Network` | `LanChoice` | Card mạng đang dùng cho QR (R5) |
| `Hotspot` | `Hotspot?` | Có khi người dùng bật Phát Wi-Fi |
| `Port` | int | 47821–47830 |
| `TempDir` | string? | `%TEMP%\DCDownload\phone\<Id>\`, chỉ tạo khi có mục `Temp` |
| `Origin` | enum `App \| Agent` | Tiến trình sở hữu phiên |
| `LastActivity` | long (tick) | Lần gần nhất có request hoặc mục đổi trạng thái |
| `State` | enum | Xem chuyển trạng thái bên dưới |

**Chuyển trạng thái**:

```text
Opening ──(máy chủ nghe được cổng)──► Sharing ──(đóng cửa sổ | 15 phút rảnh)──► Ended
   │                                                                            ▲
   └──(hết cổng trong dải / lỗi socket)──► Failed ─────────(đóng cửa sổ)────────┘
```

- **"Rảnh"**: không có kết nối HTTP mở, không có mục `Preparing`, và `LastActivity` cách đây ≥ 15 phút (FR-011).
- **Khi vào `Ended`**:
  1. dừng máy chủ (các request sau → kết nối bị từ chối, SC-007);
  2. `Hotspot.Stop()`;
  3. xoá các mục `Temp && !Kept` mà ứng dụng sở hữu (`Owner = App`);
  4. phát `phone.ended` nếu phiên do tiện ích mở;
  5. bỏ chống ngủ.

## 2. PhoneItem

Một video trong phiên.

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `Id` | string | `i1`, `i2`… Dùng trong URL, không lộ đường dẫn |
| `Key` | string? | Khoá phía tiện ích (thường là `jobId`), để gửi `phone.item` / `phone.ended` |
| `Name` | string | Tên file hiển thị và tên lưu trên điện thoại (giữ dấu tiếng Việt) |
| `Path` | string? | Đường dẫn tuyệt đối. `null` khi còn `Preparing` |
| `Size` | long | Byte. 0 khi chưa có file |
| `State` | enum | `Preparing \| Ready \| Failed \| Converting` |
| `Progress` | double? | 0–1. Khi `Preparing` / `Converting` |
| `ErrorCode` | string? | Khi `Failed` (mã lỗi sẵn có trong `ErrorCodes`) |
| `Temp` | bool | Bản tạm, xoá khi hết phiên trừ khi `Kept` |
| `Owner` | enum `App \| Extension` | Ai được xoá file. `Extension` thì ứng dụng **không bao giờ** xoá (R12) |
| `Kept` | bool | Người dùng bấm **Giữ lại trên máy tính** |
| `IosOk` / `AndroidOk` | bool? | Kết quả ffprobe (R10). `null` khi chưa dò |
| `Thumb` | string? | `<TempDir hoặc %TEMP%\DCDownload\phone\<Id>>\<Id>.jpg`, ffmpeg chụp ở 10 % thời lượng |

**Chuyển trạng thái**:

```text
Preparing ──(tải xong, path hợp lệ)──► Ready ──(Chuyển định dạng)──► Converting ──► Ready (mục mới cạnh mục cũ)
    │                                    │                               │
    └──(tải lỗi)──► Failed               └──(file biến mất)──► Failed     └──(ffmpeg lỗi)──► Ready (mục cũ, báo lỗi)
```

**Kiểm tra khi nhận `Path`** (FR-024):
- đường dẫn tuyệt đối;
- `File.Exists`;
- không phải thư mục hay reparse point;
- đuôi thuộc danh sách media (R12).

Sai một điều → `Failed` với `FILE_GONE`, hoặc từ chối lệnh với `UNSUPPORTED_FORMAT`.

## 3. Receiver

Một điện thoại đang hoặc đã tải qua Wi-Fi.

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `Ip` | IPAddress | Khoá |
| `Label` | string | "iPhone", "iPad", "Android"…, suy từ User-Agent (R9) |
| `Platform` | enum `Ios \| Android \| Other` | Để trang điện thoại chọn hướng dẫn và cảnh báo |
| `Ranges` | `Dictionary<itemId, RangeSet>` | Các khoảng byte đã gửi qua route **tải** (không tính xem thử) |
| `SpeedBps` | long | Trung bình trượt 3 s |
| `OpenConnections` | int | > 0 thì đang nhận, bật chống ngủ |
| `LastSeen` | long | Tick |

`Progress(item) = RangeSet.CoveredLength / item.Size`. Khi `RangeSet` phủ trọn `[0, Size)` thì mục đó là "Đã nhận đủ" với máy này.

## 4. LanChoice

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `InterfaceId` | string | `NetworkInterface.Id` |
| `Address` | IPAddress | IPv4 riêng tư đưa vào QR |
| `DisplayName` | string | Tên mạng từ `MSFT_NetConnectionProfile.Name` (ví dụ "Nha Tin 5G"), hoặc tên card |
| `Kind` | enum `WifiDirect \| Wifi \| Ethernet \| Other` | Thứ tự ưu tiên ở R5 |
| `IsPublic` | bool | `NetworkCategory == 0` → cảnh báo (Edge case "Mạng Công cộng") |

## 5. Hotspot

Mạng Wi-Fi tạm (R6).

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `Ssid` | string | `DCDownload-XXXX`, hoặc tên driver thực dùng |
| `Passphrase` | string | 12 ký tự ngẫu nhiên. Chỉ trong RAM |
| `State` | enum | `Unavailable(lý do) \| Starting \| On \| Failed(lý do) \| Off` |
| `ClientCount` | int | Số máy đã vào, nếu đọc được |
| `WifiQr` | string | `WIFI:T:WPA;S:…;P:…;;` |

**Lý do của `Unavailable` / `Failed`** là mã để dịch:
- `hsNoWifi`: không có card Wi-Fi;
- `hsNotSupported`: driver không hỗ trợ;
- `hsRadioOff`: Wi-Fi đang tắt;
- `hsFailed`: lỗi khác.

## 6. Phía tiện ích

**`meta.phone` của tác vụ** (trong `jobs.js`, lưu cùng tác vụ trong `storage.session`):

```js
{ sessionId: "a1b2c3d4e5f6", temp: true }
```

- `temp: true` khi tác vụ được tạo bằng **Tải về điện thoại**.
- Mỗi tác vụ như vậy gửi `phone.item` khi đổi tiến độ (≤ 1 lần/s), khi xong và khi lỗi.

**`HistoryEntry`** thêm hai trường tuỳ chọn:
- `phoneTemp: true`: file là bản tạm, cần `removeFile` khi phiên kết thúc mà không được giữ;
- `phoneKept: true`: người dùng đã chọn giữ lại.

Khi tiện ích khởi động, nó quét các mục `phoneTemp && !phoneKept` có `downloadId` của phiên đã kết thúc (agent không còn biết `sessionId` đó) → `removeFile` + `erase`. Không lưu đường dẫn, mã, cookie hay header nào mới (FR-035 của 001).

**`PhoneLinkCheck`**: kết quả thuần của `shared/phone.js` `phoneLinkCheck(stream)` (FR-031). Trả `{ ok: true }` hoặc `{ ok: false, why }`, với `why` ∈ `phNaSplit | phNaStream | phNaInline | phNaAd | phNaYoutube | phNaLong | phNaAuth`. `phNaAuth` có sau lần dò 16 byte không Referer bị 401/403.
