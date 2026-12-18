# Quickstart & kịch bản kiểm chứng: DCDownload cho Chrome

Hướng dẫn chạy và chứng minh tính năng hoạt động đầu-cuối. Chi tiết giao thức: [contracts/native-messaging.md](contracts/native-messaging.md); dữ liệu: [data-model.md](data-model.md).

> **Tiện ích 2.0.0 chạy độc lập** (research.md R16): chỉ cần `chrome://extensions` → Developer mode → Load unpacked → thư mục `extension\`. Không cần cài ứng dụng, không cần `--register-host`. Các bước về ứng dụng / agent bên dưới chỉ còn đúng với bản cũ. Kịch bản thử nhanh: mở trang có video, bấm ▶, bấm biểu tượng DCDownload → chọn dòng → Tải xuống; file vào `Downloads\DCDownload\`. HLS (kể cả AES-128, tiếng riêng, livestream), MP4, Facebook / Instagram tải được; YouTube / DRM / DASH báo không hỗ trợ.

## 0. Chuẩn bị

- Windows 10/11, .NET 10 SDK, Node ≥ 20, Chrome (và Edge để thử lần 2).
- Engine đã có: `powershell -ExecutionPolicy Bypass -File setup.ps1` (một lần).

## 1. Test logic tiện ích (không cần trình duyệt)

```powershell
npm test        # = node --test "tests/extension/**/*.test.mjs"
```

Node ≥ 22 không nhận thư mục làm tham số của `node --test` (báo "Cannot find module"), nên phải dùng glob như trên.

Kỳ vọng: tất cả pass — gồm bộ URL mẫu cho `StripRange`, `KindFrom*`, efg Facebook, `PickBest`/`ByDuration`/`PairedAudio`, máy trạng thái lựa chọn ([data-model.md](data-model.md) §2), và kiểm tra mọi khoá `loc.js` đủ vi + en.

## 2. Build và đăng ký ứng dụng đồng hành

```powershell
dotnet publish src/SimpleVidDownload -c Release -o app
app\DCDownload.exe --register-host        # mã thoát 0
powershell -File tools/nm-ping.ps1 -Exe app\DCDownload.exe   # gửi `hello`, in phản hồi
```

Kỳ vọng: phản hồi `ok: true, protocol: 1`, `engine.ytdlp = true`; `tasklist | findstr DCDownload` thấy một tiến trình `--agent`. Chạy `nm-ping` lần hai không sinh agent thứ hai.

Hồi quy ứng dụng máy tính: chạy `app\DCDownload.exe` không tham số, tải một video YouTube 720p và một lần Bắt video — vẫn như trước (luồng tải đã chuyển sang `DownloadPipeline` dùng chung).

## 3. Nạp tiện ích

`chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn thư mục `extension\`. Kiểm tra ID tiện ích trùng ID trong `dcdownload-host.json`. Mở popup: dòng trạng thái ứng dụng đồng hành = sẵn sàng.

## 4. Kịch bản theo user story

| # | Bước | Kỳ vọng | Liên quan |
|---|---|---|---|
| 4.1 | Mở trang có video HLS, bấm ▶ | Badge hiện số; popup có dòng `[HLS]` mang ▶ và được chọn sẵn | US1, FR-001..006 |
| 4.2 | Bấm Tải xuống | Tác vụ chạy, xong có thông báo; file mở được, phát hết | US1, FR-010, FR-023 |
| 4.3 | Facebook (video thường + story nhiều thẻ), đang đăng nhập | Tải đúng thẻ đang xem, có tiếng, không phải mảnh giữa | US1-AS2..5, FR-003, FR-011 |
| 4.4 | Trang 2 video: phát video A, tự chọn dòng A, rồi phát video B | Lựa chọn chuyển sang B | US1-AS5 |
| 4.5 | Chuyển tab sang trang khác | Danh sách chỉ còn luồng trang mới | US1-AS6 |
| 4.6 | YouTube, chất lượng "≤1080p", và "MP3" | File ≤1080p avc1 / file .mp3 | US2, FR-012, FR-013 |
| 4.7 | Link playlist, bật playlist | Mọi video vào hàng đợi | FR-014 |
| 4.8 | Link `blogger.com/video.g?...` | Tự giải ra link thật và tải | FR-008 |
| 4.9 | Trang không được hỗ trợ → "Tải trang này" | Gợi ý phát video và chọn luồng | FR-017 |
| 4.10 | Video phát qua `.php?file=x.mp4` | File lưu `.mp4` | FR-015 |
| 4.11 | 3 tác vụ cùng lúc, hủy 1 | 2 cái xong; không còn `.part` của cái bị hủy | US3, FR-019..021 |
| 4.12 | Đóng popup giữa chừng, mở lại | Tiến trình đúng | FR-022 |
| 4.13 | Rê chuột lên video thứ 2 trên trang, bấm nút nổi | Tải đúng video thứ 2 | US4, FR-027 |
| 4.14 | `Alt+Shift+D` khi đang phát | Luồng đang phát vào hàng đợi | FR-028 |
| 4.15 | Đổi ngôn ngữ sang English | Popup, trang tác vụ, nút nổi, thông báo đổi ngay | FR-030 |
| 4.16 | Bật AI 1080p, nguồn 480p | Có file 1080p cạnh file gốc | US6, FR-032 |
| 4.17 | Trang phim có DRM | Badge đỏ; tải bị từ chối với thông báo DRM | FR-018 |
| 4.18 | Livestream, ghi 30 s rồi Dừng | File .mp4 ~30 s phát được | Edge case live |
| 4.19 | Tab ẩn danh (đã cho phép) tải xong | Không có mục lịch sử | Edge case |
| 4.20 | Tìm "facebook" trong lịch sử, bấm Mở thư mục | Explorer mở và chọn sẵn file | FR-024, FR-025 |

## 5. Ứng dụng đồng hành sống sót (FR-033c, research R6)

1. Tải một video dài (≥ 500 MB).
2. Khi đang 20%, đóng **toàn bộ** cửa sổ Chrome.
3. Kiểm tra `tasklist` còn `DCDownload.exe --agent`; chờ file hoàn tất trong thư mục lưu.
4. Mở Chrome → popup → tác vụ hiện **Xong**, có thông báo; lịch sử có mục.

Lặp lại với Edge.

## 6. Không có ứng dụng đồng hành (FR-033a, FR-033b)

1. `app\DCDownload.exe --unregister-host`, tải lại tiện ích.
2. Trang có MP4 đơn → Tải xuống → file vào `Downloads\DCDownload\`.
3. Trang HLS → nút tải hiện "Cần ứng dụng DCDownload" kèm hướng dẫn cài.
4. Đăng ký lại host bằng một bản app có `protocol` khác → popup báo cần cập nhật.

## 7. Quyền riêng tư (FR-035)

- Sau khi tải video Facebook xong: `%TEMP%\DCDownload\` không còn file `*.cookies.txt`; `AppRoot\jobs.json` và `logs\` không chứa chuỗi giá trị cookie (`findstr /s /i "c_user" logs\* jobs.json` → không có kết quả).
- Đóng trình duyệt → `chrome.storage.session` trống (mở lại, danh sách luồng các tab cũ không còn).

## 8. Tỷ lệ thành công (SC-002, SC-003)

Bộ ≥ 20 trang thử ghi trong `tests/e2e-sites.md` (các trang mà chế độ Bắt video của bản máy tính đã tải được, lấy từ `logs\capture_*.log`). Ghi kết quả từng trang; đạt khi ≥ 95% tải thành công và ≥ 90% trang nhiều video chọn đúng video đang xem.

## 9. Bộ cài

```powershell
powershell -ExecutionPolicy Bypass -File build-installer.ps1
```

Chạy `dist\DCDownload-Setup.exe` trên máy sạch: có `<thư mục cài>\extension\`, `dcdownload-host.json`, khoá registry cho các trình duyệt; cuối cài đặt mở trang hướng dẫn nạp tiện ích. Gỡ cài đặt xoá các khoá registry. `dist\DCDownload-portable.zip` có thư mục `extension\`.
