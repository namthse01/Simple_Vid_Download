# Implementation Plan: Chuyển video sang điện thoại (Android & iPhone) không cần Internet

**Branch**: `feat/chorme-extension` (thư mục spec `002-offline-phone-transfer`, chưa tách nhánh riêng) | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-offline-phone-transfer/spec.md`

## Summary

Thêm bước **Gửi sang điện thoại** sau khi tải, cùng chế độ **Tải về điện thoại** (máy tính chỉ giữ bản tạm). Cả hai chạy trên Android và iPhone, điện thoại không cần Internet.

**Cơ chế chính** (R1–R3):
- Ứng dụng WPF mở một **máy chủ HTTP/1.1 tự viết** trên LAN, chỉ trong lúc cửa sổ gửi mở.
- Điện thoại quét **mã QR** chứa `http://<IP LAN>:47821/t/<mã bí mật 128 bit>/` và mở một trang web nhúng trong exe. Trang có xem thử (Range/206) và tải về (tải tiếp được).

**Khi không có mạng chung** (R6): máy tính tự phát Wi-Fi bằng **Wi-Fi Direct legacy soft-AP** (WinRT). Mã QR Wi-Fi giúp điện thoại vào mạng chỉ bằng camera.

**Đường phụ cho Android** (R11): chép qua **MTP** (NuGet MediaDevices).

**Định dạng phát được** (R10): trước khi gửi, ffprobe kiểm codec. Video iPhone không phát được thì đề nghị chuyển sang H.264/AAC.

**Tiện ích trình duyệt** (R12):
- Dùng lại kênh native messaging sẵn có (`app-bridge.js`), thêm `phone.send` / `phone.open` / `phone.item` / `phone.ended`.
- Ở chế độ Tải về điện thoại, tiện ích **vẫn tự tải** bằng bộ máy của nó. Ứng dụng chỉ phục vụ file qua LAN và **không bao giờ xoá file do tiện ích tải**. Tiện ích tự `removeFile` khi phiên kết thúc.
- Không có ứng dụng: popup cho **mã QR chứa link gốc**, chỉ khi luồng là MP4 công khai (cần điện thoại có Internet).

## Technical Context

**Language/Version**: C# / .NET 10 WPF; TFM đổi từ `net10.0-windows` sang `net10.0-windows10.0.19041.0` để gọi WinRT Wi-Fi Direct (R6). JavaScript ES2022 (MV3, ES modules) cho tiện ích.

**Primary Dependencies**:
- Có sẵn: yt-dlp, ffmpeg/ffprobe (`bin\`), `System.Management` (WMI: tên và loại mạng, R5).
- Mới, phía app:
  - **QRCoder** (MIT): ma trận QR (R7);
  - **MediaDevices** (MIT): MTP/USB (R11);
  - **CsWinRT projection** đi kèm TFM mới (`Windows.Devices.WiFiDirect`);
  - COM `HNetCfg.FwPolicy2`: đọc luật tường lửa (R4).
- Mới, phía tiện ích: vendor **qrcode-generator** (MIT) → `extension/vendor/qrcode.js`.
- Không thêm framework web nào.

**Storage**:
- Không có dữ liệu bền mới phía app. Bản tạm nằm ở `%TEMP%\DCDownload\phone\<sessionId>\` (có `.lock`). Log ở `logs\phone.log`, không ghi mã, SSID, mật khẩu, cookie (FR-025).
- Tiện ích: `meta.phone` trong `storage.session`; `phoneTemp` / `phoneKept` trong lịch sử (`storage.local`).

**Testing**:
- `npm test`: `tests/extension/phone.test.mjs` cho `phoneLinkCheck` và `qrSvg`, cùng test loc sẵn có.
- `dotnet build`.
- `tools/phone-check.ps1` (curl.exe: Range, 206/416/404, SHA-256, đóng phiên).
- Kiểm tay theo [quickstart.md](quickstart.md) trên một máy Android và một iPhone.
- Không có test project .NET (quy ước repo).

**Target Platform**:
- Windows 10 1809+ / Windows 11 x64.
- Điện thoại Android 10+ và iOS 15+ với trình duyệt mặc định.
- Trình duyệt máy tính: Chrome, Edge, Brave, Cốc Cốc, Vivaldi (MV3, ≥ 116).

**Project Type**: Desktop app (WPF) + browser extension + installer (có sẵn). Không có app di động.

**Performance Goals**:
- Mã QR hiện ≤ 3 s sau khi bấm (US1-1).
- Phục vụ file ≥ 20 MB/s trên LAN gigabit / Wi-Fi 6 (SC-002 chỉ cần ≥ 6 MB/s).
- USB 1 GB < 2 phút (SC-003).
- Đóng phiên: URL chết ≤ 2 s; Wi-Fi tạm tắt ≤ 30 s (SC-007).

**Constraints**:
- Bộ cài **không chạy quyền admin**, nên luật tường lửa được thêm qua UAC một lần từ app (R4).
- Không có máy chủ ngoài, không HTTPS tự ký.
- Bộ cài tăng **≤ 12 MB**, vượt thì dùng interop WinRT tự khai báo (R6).
- Tiện ích không đọc cookie, không lưu header (FR-035 của 001).
- Agent không tự thoát khi còn phiên gửi mở.

**Scale/Scope**:
- 1 phiên mỗi tiến trình (agent có thể có nhiều cửa sổ nhưng dùng chung một luồng UI).
- ≤ 32 kết nối, khoảng 10 điện thoại, khoảng 100 mục mỗi phiên.
- Khoảng 12 file C# mới, khoảng 10 file sửa; khoảng 3 file JS mới, khoảng 9 file sửa; 1 trang HTML cho điện thoại.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

`.specify/memory/constitution.md` vẫn là bản mẫu chưa điền. Như ở 001, các quy ước bắt buộc trong `CLAUDE.md` được dùng làm cổng:

| Cổng (từ CLAUDE.md) | Trước Phase 0 | Sau Phase 1 |
|---|---|---|
| Chữ giao diện, chú thích, script, commit bằng tiếng Việt (commit không dấu) | ✅ | ✅ Trang điện thoại cũng lấy chữ từ `Loc.cs` (R8) |
| Mọi chữ qua `Loc.T` / `t()` với cặp `[vi, en]`; mỗi cửa sổ có `ApplyTexts()` | ✅ | ✅ `SendWindow.ApplyTexts()`. Khoá tiện ích mới không trùng khoá copy từ `Loc.cs`. `npm test` bắt khoá thiếu |
| Không thêm solution / test project .NET | ✅ | ✅ Kiểm C# bằng `tools/phone-check.ps1` + quickstart |
| Sửa contract doc **trước** khi sửa code tiện ích | ✅ | ✅ `contracts/*-phone.md` sẽ được gộp vào doc 001 ở task đầu của phần tiện ích |
| Hai bản logic chọn luồng (C# ⇄ JS) phải đồng bộ | ✅ không đụng logic chọn luồng | ✅ `phoneLinkCheck` chỉ đọc thuộc tính luồng, không đổi cách chọn |
| Giữ reference equality của `CapturedLink` | ✅ không đụng | ✅ |
| Sửa `Theme.xaml` của app, không sửa bản copy trong Installer | ✅ | ✅ `SendWindow` gộp `Theme.xaml` của app |
| Riêng tư FR-035: không ghi cookie/header vào log, `jobs.json`, `outputs.json`, `storage.local` | ✅ | ✅ Phiên điện thoại không nhận cookie. `phone.*` không mang header. Mã, SSID, mật khẩu chỉ ở RAM (FR-025) |
| `file.open` / `file.reveal` chỉ mở file do tác vụ tạo | ✅ | ✅ `phone.send` có kiểm tra riêng (file media thường, tồn tại). App **không xoá** file của tiện ích (R12) |
| Phiên bản bộ cài ở cả `DCDownloadSetup.csproj` và `Installer.Version` | ✅ | ✅ Nâng app 2.3.0, tiện ích 2.2.0, bộ cài theo |
| `App.OnStartup` đặt biến WebView2 trước WebView2 đầu tiên | ✅ | ✅ `--send` đi qua `App` nhưng không tạo WebView2. Agent mở `SendWindow` trên luồng STA riêng, không WebView2 |

Không có vi phạm. Các điểm tăng độ phức tạp ghi ở Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/002-offline-phone-transfer/
├── plan.md                         # file này
├── research.md                     # Phase 0: R1–R14
├── data-model.md                   # Phase 1: PhoneSession, PhoneItem, Receiver, LanChoice, Hotspot, phía tiện ích
├── quickstart.md                   # Phase 1: kịch bản kiểm A–G
├── contracts/
│   ├── phone-http.md               # máy chủ LAN ⇄ trang điện thoại
│   ├── native-messaging-phone.md   # phone.send/open/item/ended, job.create.toPhone, --send
│   └── extension-internal-phone.md # download.stream.toPhone, phone.send, phone.link, popup/jobs
├── checklists/requirements.md
└── tasks.md                        # Phase 2 (/speckit-tasks), chưa tạo
```

### Source Code (repository root)

```text
src/SimpleVidDownload/
├── SimpleVidDownload.csproj        # SỬA: TFM 10.0.19041.0, QRCoder, MediaDevices, EmbeddedResource Assets\Phone\index.html, Version 2.3.0
├── Program.cs                      # SỬA: --send <file…> [--print-url (Debug)]
├── MainWindow.xaml(.cs)            # SỬA: nút "📱 Gửi sang điện thoại" cạnh "Mở video"; nút "📱 Tải về điện thoại" cạnh TẢI XUỐNG; nhận kéo-thả
├── SendWindow.xaml(.cs)            # MỚI: QR, danh sách mục, điện thoại nhận, chọn mạng, Wi-Fi tạm, USB, tường lửa, Giữ lại, Chuyển định dạng
├── Assets/Phone/index.html         # MỚI: trang cho điện thoại (HTML+CSS+JS một file)
└── Services/
    ├── Loc.cs                      # SỬA: khoá snd* (cửa sổ gửi), ph* (trang điện thoại), hs* (Wi-Fi tạm), usb*
    ├── YtDlpRunner.cs              # SỬA: BuildDownloadArgs(forPhone) → avc1 + m4a (R10)
    ├── Phone/                      # MỚI
    │   ├── PhoneSession.cs         # phiên, mục, trạng thái, bản tạm + .lock, dọn khi khởi động (R13)
    │   ├── PhoneHub.cs             # các phiên của tiến trình; luồng UI PhoneUi cho agent; chống ngủ (R9)
    │   ├── PhoneServer.cs          # HTTP/1.1 tối giản, routes theo contracts/phone-http.md (R2)
    │   ├── RangeSet.cs             # gộp khoảng byte → tiến độ (R9)
    │   ├── LanPicker.cs            # chọn card mạng + tên/loại mạng qua WMI (R5)
    │   ├── FirewallRule.cs         # đọc FwPolicy2, thêm luật qua netsh runas (R4)
    │   ├── Hotspot.cs              # Wi-Fi Direct legacy AP + chuỗi QR Wi-Fi (R6)
    │   ├── MediaCompat.cs          # ffprobe → IosOk/AndroidOk; chuyển H.264/AAC; ảnh thu nhỏ (R10)
    │   ├── UsbPhone.cs             # MTP: liệt kê, dung lượng trống, chép, huỷ (R11)
    │   └── QrImage.cs              # QRCoder ModuleMatrix → DrawingImage (R7)
    ├── Jobs/
    │   ├── JobRequest.cs           # SỬA: JobRequest.ToPhone, JobSnapshot.PhoneSessionId
    │   ├── DownloadPipeline.cs     # SỬA: PipelineRequest.ForPhone → BuildDownloadArgs(forPhone)
    │   └── JobQueue.cs             # SỬA: job ToPhone → thư mục tạm của phiên, nối tiến độ vào PhoneItem
    └── Companion/
        ├── AgentServer.cs          # SỬA: routes phone.*, hello.features, phát phone.ended, Idle không thoát khi còn phiên, dọn bản tạm khi khởi động
        └── Protocol.cs             # SỬA: ErrorCodes APP_OUTDATED, SESSION_GONE, UNSUPPORTED_FORMAT

extension/
├── manifest.json                   # SỬA: version 2.2.0
├── vendor/qrcode.js (+ qrcode-LICENSE.txt)   # MỚI: qrcode-generator (MIT)
├── shared/
│   ├── phone.js                    # MỚI: phoneLinkCheck, qrSvg (thuần)
│   ├── protocol.js                 # SỬA: mã lỗi mới, NEEDS_APP_CODES
│   └── loc.js                      # SỬA: khoá mới (vi + en)
├── background/
│   ├── app-bridge.js               # SỬA: sink phone.ended, đọc hello.features
│   ├── jobs.js                     # SỬA: toPhone (phone.open → phone.item), phone.send, dọn bản tạm, busy()
│   ├── tab-state.js                # SỬA: StreamView.phoneLink
│   ├── history.js                  # SỬA: phoneTemp / phoneKept
│   └── service-worker.js           # SỬA: route phone.send, phone.link
├── popup/popup.{html,js,css}       # SỬA: nút Tải về điện thoại, Mở trên điện thoại, khung QR
└── jobs/jobs.js                    # SỬA: nút Gửi sang điện thoại, nhãn 📱

tests/
├── extension/phone.test.mjs        # MỚI
└── phone/fixtures/                 # MỚI: h264-aac.mp4, vp9-opus.webm, "Tên có dấu – thử.mp4" (nhỏ, tạo bằng ffmpeg)

tools/phone-check.ps1               # MỚI: kiểm máy chủ bằng curl.exe (quickstart A)

specs/001-chrome-video-extension/contracts/{native-messaging,extension-internal}.md   # SỬA: gộp phần *-phone.md
src/Installer/{DCDownloadSetup.csproj, Installer.cs}                                  # SỬA: nâng phiên bản
CLAUDE.md                                                                             # SỬA: mục "Gửi sang điện thoại"
```

**Structure Decision**:
- Giữ hai project sẵn có (`SimpleVidDownload`, `Installer`) và tiện ích `extension/`. Không thêm project.
- Mọi logic điện thoại phía app gom trong `Services/Phone/`. `MainWindow`, agent và `--send` dùng chung qua `PhoneHub`, giống cách `DownloadPipeline` được dùng chung ở 001.

## Thứ tự làm (gợi ý cho /speckit-tasks)

1. **Spike** (R6, R11): Wi-Fi Direct legacy AP với Android và iPhone; MediaDevices trên .NET 10; đo bộ cài tăng bao nhiêu khi đổi TFM. Kết quả spike quyết định giữ phương án chính hay chuyển dự phòng.
2. **Nền móng**: `PhoneSession`, `PhoneServer`, `RangeSet`, `QrImage`, `LanPicker`, `SendWindow` tối thiểu, `--send`, `tools/phone-check.ps1` → **US1 chạy được** (MVP).
3. **US2 ở app**: `forPhone`, bản tạm + `.lock`, Giữ lại, dọn khi khởi động; nút ở `MainWindow`.
4. **Tường lửa** (R4) và chọn mạng (R5), hướng dẫn khi điện thoại không vào được (FR-014).
5. **US3**: `Hotspot`.
6. **US4 + US2 ở tiện ích**: contract 001 → agent routes → `app-bridge` / `jobs` / popup / trang tác vụ.
7. **US5** (nhiều mục, kéo-thả), **FR-022** (MediaCompat).
8. **US6** (USB), **US7** (QR link gốc + vendor qrcode).
9. Loc, CLAUDE.md, nâng phiên bản, `npm test`, `build-installer.ps1`, quickstart A–G.

## Complexity Tracking

| Điểm phức tạp | Vì sao cần | Phương án đơn giản hơn bị loại vì |
|---|---|---|
| Tự viết máy chủ HTTP (khoảng 400 dòng) | Phục vụ LAN không cần admin; Range/206 bắt buộc cho `<video>` trên iOS | `HttpListener` cần admin/urlacl ngoài localhost; Kestrel thêm khoảng 30 MB |
| Đổi TFM sang `windows10.0.19041.0` (+8–10 MB bộ cài) | Wi-Fi Direct legacy AP là cách duy nhất còn hỗ trợ để phát Wi-Fi không cần Internet | Mobile Hotspot cần Internet nguồn; Hosted Network đã bị bỏ. Dự phòng interop tự khai báo nếu kích thước vượt 12 MB |
| Nâng quyền một lần (UAC) cho luật tường lửa | Bộ cài chạy theo người dùng; hộp thoại tường lửa mặc định cần admin, bấm Huỷ sẽ tạo luật Block âm thầm | Để Windows tự hỏi: người không có quyền admin bị kẹt, không biết vì sao điện thoại không vào được |
| Hai dependency NuGet mới (QRCoder, MediaDevices) + một file vendor JS | Mã hoá QR và COM MTP dễ sai nếu tự viết | Tự viết bộ mã hoá QR / interop `IPortableDevice*` (vẫn giữ làm dự phòng cho MTP) |
| Giao thức native messaging thêm 4 lệnh, 1 sự kiện | Tiện ích tự tải được mọi luồng, nhưng không mở được cổng LAN | Giao hết việc tải cho app: mất luồng inline và trang cần cookie, phải gửi header (trái FR-035) |

**Kiểm lại sau Phase 1**: các thiết kế ở `data-model.md` và `contracts/` không tạo vi phạm mới. Bảng Constitution Check ở trên đã cập nhật cột "Sau Phase 1".
