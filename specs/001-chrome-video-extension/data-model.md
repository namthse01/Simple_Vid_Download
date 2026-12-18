# Data Model: DCDownload cho Chrome

**Feature**: [spec.md](spec.md) · **Research**: [research.md](research.md)

Ký hiệu nơi lưu: **mem** = bộ nhớ service worker · **sess** = `chrome.storage.session` (RAM, mất khi tắt trình duyệt) · **local** = `chrome.storage.local` · **agent-mem** = bộ nhớ agent · **agent-disk** = file trong `AppRoot` của ứng dụng đồng hành.

---

## 1. DetectedStream — luồng phát hiện (mem + sess)

Tương ứng `CapturedLink` của bản máy tính, bỏ phần header (tách sang SessionContext).

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `id` | string | Ngẫu nhiên, duy nhất trong tab. Giao diện và lựa chọn tham chiếu theo `id` — **không** so sánh theo giá trị (cùng lý do `CapturedLink` dùng reference equality) |
| `kind` | `"HLS" \| "DASH" \| "MP4" \| "AUDIO" \| "EMBED"` | Từ `KindFromUrl` / `KindFromContentType`; MP4 mà efg chỉ ra audio → `AUDIO` |
| `url` | string | Đã `StripRange`. Khoá gộp trong tab (không phân biệt hoa thường) |
| `frameId` | number | Frame đã yêu cầu luồng lần đầu (R2, R8) |
| `note` | string | `QualityNote` (vd `"720p trọn bộ"`) |
| `height` | number | 0 nếu không biết |
| `durationSec` | number | Từ efg (`DurationSeconds`); 0 nếu không có |
| `videoId` | string | `VideoId` (efg); `""` nếu không có |
| `progressive` | boolean | `IsProgressive` |
| `bytes` | number | Tổng byte trang đã xin (theo range) |
| `contentLength` | number | Từ phản hồi, 0 nếu không biết |
| `lastActivity` | number (ms) | Chỉ cập nhật khi khúc ≥ 16 KiB hoặc xin cả file (`IsSubstantial`) |
| `firstSeen` | number (ms) | Thứ tự hiển thị / `PairedAudio` theo khoảng cách |
| `live` | boolean | Từ content script hoặc agent |
| `sessionRef` | string | Khoá tới SessionContext của luồng |

**Quy tắc**: bỏ qua nếu `ShouldSkip` (segment `.ts/.m4s`, `seg-N`, `/cdn-cgi/`) hoặc (lọc quảng cáo bật và host khớp danh sách quảng cáo). Một tab tối đa 200 luồng; vượt thì bỏ luồng cũ nhất không phải `chosen`/`active`.

## 2. TabState — trạng thái theo tab (mem + sess)

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `tabId` | number | |
| `pageUrl` | string | Cập nhật cả khi trang đổi địa chỉ không tải lại (`webNavigation.onHistoryStateUpdated`) |
| `pageTitle` | string | Đặt tên file |
| `incognito` | boolean | |
| `streams` | DetectedStream[] | |
| `activeId` | string \| null | Luồng có hoạt động đáng kể gần nhất — dấu ▶ |
| `chosenId` | string \| null | Luồng được chọn sẵn |
| `userPicked` | boolean | Người dùng tự chọn dòng |
| `player` | `{frameId, durationSec, paused, live, drm}` \| null | Báo cáo gần nhất từ content script (R4) |
| `drm` | boolean | Có video nào trong tab dùng DRM |

**Chuyển trạng thái lựa chọn** (giữ nguyên hành vi `CaptureWindow.Add/SetChoice/WatchPlayingAsync`):

```text
luồng mới / khúc mới đến
 ├─ substantial && kind≠AUDIO:
 │     nếu luồng ≠ activeId → userPicked = false      (người dùng vừa phát video khác)
 │     activeId = luồng; nếu !userPicked → chosenId = luồng
 └─ còn lại: nếu activeId == null && !userPicked → chosenId = PickBest(streams, pageUrl)

báo cáo player mỗi giây (duration)
 └─ hit = ByDuration(streams, duration); hit → activeId = hit; nếu !userPicked → chosenId = hit

người dùng bấm một dòng → chosenId = dòng đó; userPicked = true

điều hướng khung chính sang trang mới (không phải redirect) → streams = [], activeId = chosenId = null, userPicked = false
đóng tab → xoá TabState
```

## 3. SessionContext — ngữ cảnh phiên (mem + sess; agent-mem)

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `referer` | string | Header thật của request |
| `userAgent` | string | |
| `cookieStoreId` | string | Kho cookie của tab (thường / ẩn danh) |
| `cookies` | Cookie[] | **Chỉ** lấy lúc tạo tác vụ (`chrome.cookies.getAll`), gửi kèm `job.create`; không lưu ở tiện ích |

**Quy tắc (FR-035)**: không bao giờ ghi vào `local` hay đĩa. Agent giữ trong RAM cho tới khi tác vụ bị xoá khỏi danh sách (để "Thử lại" dùng lại); file cookie tạm xoá ngay khi tác vụ kết thúc (R10). Agent khởi động lại → mất ngữ cảnh → "Thử lại" trả `SESSION_EXPIRED`.

## 4. DownloadJob — tác vụ tải (agent-mem + agent-disk journal; bản sao hiển thị ở mem)

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `jobId` | string (uuid) | Do tiện ích tạo — dùng làm khoá chống gửi trùng |
| `source` | `{type:"page", url}` \| `{type:"stream", url, kind, audioUrl?}` | `audioUrl` khi hình–tiếng tách |
| `pageUrl`, `title` | string | `title` đã qua `SafeFileName` |
| `quality` | `0..5` | Như `q0..q5` của bản máy tính (5 = MP3) |
| `playlist` | boolean | |
| `upscaleTarget` | `0 \| 1080 \| 1440 \| 2160` | 0 = tắt |
| `folder` | string | Thư mục lưu (đường dẫn Windows) |
| `engine` | `"companion" \| "browser"` | `browser` = tải trực tiếp (FR-033a) |
| `state` | xem dưới | |
| `stage` | string (mã) | `probing`, `dlVideo`, `dlAudio`, `merging`, `upscaling`, `recording`... |
| `progress` | number 0–100 \| null | null = không xác định (live, ghép) |
| `speedBps`, `etaSec` | number \| null | |
| `liveElapsedSec` | number \| null | Chỉ cho livestream |
| `outputPath` | string | Khi xong |
| `upscaledPath` | string | Khi AI xong (file gốc giữ nguyên) |
| `errorCode` | string \| null | Xem [contracts/native-messaging.md](contracts/native-messaging.md#mã-lỗi) |
| `incognito` | boolean | Không vào lịch sử |
| `createdAt`, `finishedAt` | number (ms) | |
| `acked` | boolean | Tiện ích đã nhận kết quả cuối — agent mới được bỏ khỏi journal |

**Trạng thái**:

```text
queued ──► running ──► merging ──► upscaling ──► done
   │          │           │            │
   │          ├──────────►┴────────────┴──► failed ──(retry)──► queued
   └──────────┴──(cancel)─────────────────► cancelled ─(retry)─► queued
running(live) ──(stop)──► merging ──► done
agent chết / trình duyệt đóng với engine=browser ──► interrupted ─(retry)─► queued
```

Ràng buộc: tối đa `maxParallel` tác vụ ở `running|merging|upscaling`; `cancelled` không để lại file tạm (`.part`, `.hinh.*`, `.tieng.*`, khung AI). Kết quả là mảnh rời → `failed` với `FRAGMENT_ONLY` và xoá file.

**Journal agent** (`AppRoot\jobs.json`): chỉ `jobId, source.url, title, state, outputPath, upscaledPath, errorCode, timestamps, acked` — **không** có cookie/header. Dùng để báo lại kết quả cho tiện ích sau khi trình duyệt mở lại (FR-033c). Xoá mục khi `acked` hoặc quá 7 ngày.

## 5. HistoryEntry — lịch sử (local)

| Trường | Kiểu |
|---|---|
| `jobId`, `title`, `pageUrl`, `quality`, `engine` | |
| `outputPath` / `downloadId` | `downloadId` cho engine=browser |
| `result` | `done \| failed \| cancelled \| interrupted` |
| `errorCode` | string \| null |
| `finishedAt` | number |

Quy tắc: không ghi mục cho tác vụ ẩn danh; giữ 500 mục mới nhất; tìm theo tiêu đề/tên miền; "Tải lại" tạo DownloadJob mới từ `pageUrl` (luồng bắt được đã hết hạn nên tải theo trang; trang không hỗ trợ → mở lại trang và gợi ý phát video).

## 6. Settings — cài đặt (local)

| Trường | Kiểu | Mặc định |
|---|---|---|
| `language` | `"vi" \| "en"` | `"vi"` |
| `folder` | string | Hỏi agent (`Settings.DefaultFolder`: `D:\vid` nếu có, không thì Videos) |
| `quality` | 0..5 | 0 |
| `playlist` | boolean | false |
| `upscaleTarget` | 0/1080/1440/2160 | 0 |
| `overlayButton` | boolean | true |
| `adFilter` | boolean | true |
| `notifications` | boolean | true |
| `maxParallel` | 1..5 | 3 |

Tiện ích là nơi giữ cài đặt; gửi cho agent qua `settings.push` mỗi khi đổi (agent cần `maxParallel`, `language` cho log). Ứng dụng máy tính vẫn giữ `settings.json` riêng của nó.

## 7. CompanionStatus (mem)

| Trường | Kiểu |
|---|---|
| `state` | `missing \| starting \| ready \| incompatible \| error` |
| `appVersion`, `protocol` | string, number |
| `engine` | `{ytdlp: bool, ffmpeg: bool, deno: bool}` |
| `ai` | `{tool: bool, gpu: true \| false \| null}` |
