# Implementation Plan: DCDownload cho Chrome (tiện ích mở rộng trình duyệt)

**Branch**: `feat/chorme-extension` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-chrome-video-extension/spec.md`

## Summary

Đưa chế độ Bắt video và luồng "dán link là xong" của DCDownload vào thẳng trình duyệt người dùng. Tiện ích Manifest V3 viết bằng JavaScript thuần quan sát luồng mạng của mọi tab và frame (`webRequest`). Nó chuyển nguyên logic nhận diện/chọn luồng của `MediaSniffer.cs` sang JS và lấy phiên đăng nhập thật của trình duyệt.

Việc tải, ghép, chuyển đổi và nâng cấp AI giao cho **ứng dụng đồng hành** chính là `DCDownload.exe`. Tiện ích gọi nó qua Native Messaging. Exe chạy ở chế độ *host* (chỉ chuyển tiếp), nối named pipe tới một *agent* nền sống độc lập với trình duyệt. Agent dùng lại yt-dlp/ffmpeg/Real-ESRGAN qua một `DownloadPipeline` tách ra từ `MainWindow`, có hàng đợi song song.

Khi chưa có ứng dụng đồng hành, tiện ích vẫn liệt kê luồng và tải trực tiếp file MP4 đơn bằng `chrome.downloads`. Phát hành tự phân phối: bộ cài đặt sẵn thư mục tiện ích và đăng ký host cho các trình duyệt nhân Chromium. Người dùng nạp tiện ích một lần.

## Technical Context

**Language/Version**: JavaScript ES2022 (ES modules, Manifest V3) cho tiện ích; C# / .NET 10 (`net10.0-windows`, WPF) cho ứng dụng đồng hành và bộ cài.

**Primary Dependencies**:
- Tiện ích: chỉ API trình duyệt — `webRequest`, `webNavigation`, `storage`, `runtime.connectNative`, `downloads`, `declarativeNetRequest`, `cookies`, `contextMenus`, `commands`, `notifications`, `tabs`, `scripting`. Không có npm package.
- Ứng dụng đồng hành: có sẵn — yt-dlp, ffmpeg/ffprobe, deno, Real-ESRGAN ncnn-vulkan (`bin\`), `Microsoft.Web.WebView2` (chỉ ứng dụng máy tính dùng). Thêm P/Invoke `CreateProcess` + `System.Management` (WMI, dự phòng R6).

**Storage**:
- `chrome.storage.session`: TabState, ngữ cảnh phiên (RAM).
- `chrome.storage.local`: Settings, History (≤ 500 mục).
- Agent: `AppRoot\jobs.json` (journal, không có cookie), `logs\<jobId>.log`, cookie tạm `%TEMP%\DCDownload\<jobId>.cookies.txt` (xoá khi tác vụ kết thúc).

**Testing**:
- `node --test tests/extension` cho module thuần của tiện ích (không dependency).
- `dotnet build` và `tools/nm-ping.ps1` cho ứng dụng đồng hành (theo quy ước repo: không có test project .NET).
- Kịch bản tay trong [quickstart.md](quickstart.md).

**Target Platform**: Windows 10/11 x64; Chrome, Edge, Brave, Cốc Cốc, Vivaldi, Chromium (bản hiện hành hỗ trợ MV3).

**Project Type**: Browser extension + desktop companion (native messaging host) + installer.

**Performance Goals**:
- Popup hiện danh sách < 1 s (SC-006).
- Bấm Tải đến lúc tác vụ chạy < 5 s (SC-001).
- Listener `webRequest` xử lý mỗi sự kiện < 1 ms trung bình, vì chạy trên mọi request của mọi tab.
- Content script không làm tốn CPU thấy được khi trang không có `<video>`.

**Constraints**:
- MV3: service worker bị dừng khi rảnh (R3).
- Native messaging: thông điệp ≤ 1 MB agent→tiện ích (R15).
- Không lưu cookie/header xuống đĩa ngoài file tạm theo tác vụ (FR-035).
- Không mở cổng mạng nào.
- Không thêm bản .NET tự chứa thứ hai vào bộ cài.

**Scale/Scope**:
- 1 người dùng/máy.
- ≤ 200 luồng/tab, ≤ 5 tác vụ song song, lịch sử 500 mục.
- Khoảng 15 file JS, 4 màn hình: popup, trang tác vụ/lịch sử, options, hướng dẫn cài.
- Khoảng 8 file C# mới/sửa.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

`.specify/memory/constitution.md` vẫn là bản mẫu chưa điền, nên không có nguyên tắc chính thức nào để chặn. Plan dùng các quy ước bắt buộc trong `CLAUDE.md` làm cổng thay thế:

| Cổng (từ CLAUDE.md) | Trước Phase 0 | Sau Phase 1 |
|---|---|---|
| Chữ giao diện, chú thích, script, commit bằng tiếng Việt (commit không dấu) | ✅ áp dụng cho cả tiện ích | ✅ |
| Mọi chữ hiển thị qua từ điển `[vi, en]`, có hàm vẽ lại khi đổi ngôn ngữ | ✅ `loc.js` theo mẫu `Loc.cs` (R11); agent trả mã lỗi chứ không trả chữ | ✅ |
| Không thêm solution / test project .NET; xác minh bằng build + chạy | ✅ test JS dùng `node --test` không dependency, đặt ngoài `src/` | ✅ |
| Giữ reference equality cho luồng bắt được | ✅ tiện ích tham chiếu luồng theo `id`, không so giá trị (data-model §1) | ✅ |
| Sửa `Theme.xaml` của app, không sửa bản copy trong Installer | ✅ không đụng | ✅ |
| Phiên bản bộ cài ở cả `DCDownloadSetup.csproj` và `Installer.Version` | ✅ nâng cả hai | ✅ |
| `App.OnStartup` đặt biến WebView2 trước khi tạo WebView2 đầu tiên | ⚠ sẽ có `Program.Main` mới: chế độ host/agent không tạo WebView2; chế độ máy tính vẫn đi qua `App.OnStartup` như cũ | ✅ giữ nguyên thứ tự |

Không có vi phạm. Các điểm tăng độ phức tạp được giải thích ở Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/001-chrome-video-extension/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── native-messaging.md      # tiện ích ⇄ ứng dụng đồng hành
│   └── extension-internal.md    # content script / popup ⇄ service worker
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks tạo
```

### Source Code (repository root)

```text
extension/                              # MỚI — nạp thẳng vào trình duyệt (Load unpacked)
├── manifest.json                       # MV3, có "key" cố định extension ID
├── _locales/{vi,en}/messages.json      # chỉ tên/mô tả manifest
├── background/
│   ├── service-worker.js               # điểm vào, đăng ký listener
│   ├── sniffer.js                      # port MediaSniffer.cs (thuần, có test)
│   ├── selection.js                    # máy trạng thái chọn luồng (thuần, có test)
│   ├── tab-state.js                    # TabState + đồng bộ storage.session
│   ├── capture.js                      # listener webRequest / webNavigation
│   ├── companion.js                    # connectNative, bắt tay, reqId, tự nối lại
│   ├── jobs.js                         # danh sách tác vụ, lịch sử, thông báo, badge
│   ├── direct-download.js              # FR-033a: chrome.downloads + DNR Referer
│   ├── embed-resolver.js               # FR-008: tab ẩn giải trang nhúng
│   └── menus.js                        # contextMenus + commands
├── content/
│   └── video-watch.js                  # báo player mỗi giây, nút tải nổi, DRM/live
├── popup/      popup.html  popup.js  popup.css
├── jobs/       jobs.html   jobs.js           # hàng đợi + lịch sử + log
├── options/    options.html options.js
├── welcome/    welcome.html welcome.js       # hướng dẫn nạp tiện ích / cài ứng dụng
├── shared/
│   ├── loc.js                          # từ điển [vi, en]
│   ├── protocol.js                     # hằng số giao thức, mã lỗi, kiểu JSDoc
│   └── theme.css                       # màu theo Theme.xaml
└── icons/

tests/extension/                        # MỚI — node --test
├── sniffer.test.mjs
├── selection.test.mjs
├── loc.test.mjs
└── fixtures/urls.json                  # URL mẫu (đã ẩn token) từ logs\capture_*.log

tools/nm-ping.ps1                       # MỚI — gửi khung native messaging để kiểm tra

src/SimpleVidDownload/
├── Program.cs                          # MỚI — Main: chọn chế độ desktop / host / agent / --register-host
├── App.xaml(.cs)                       # đổi thành Page build action; OnStartup giữ nguyên
├── MainWindow.xaml.cs                  # SỬA — gọi DownloadPipeline thay cho logic tải tại chỗ; nút "Cài tiện ích trình duyệt"
├── Services/
│   ├── YtDlpRunner.cs                  # SỬA — log theo jobId; nhận file cookie; tách tiến trình speed/ETA
│   ├── Jobs/
│   │   ├── JobRequest.cs               # MỚI — mô hình theo contracts/native-messaging.md
│   │   ├── DownloadPipeline.cs         # MỚI — luồng tải tách từ MainWindow (R7)
│   │   ├── JobQueue.cs                 # MỚI — giới hạn song song, trạng thái, journal
│   │   └── CookieFile.cs               # MỚI — ghi/xoá file cookie Netscape tạm (R10)
│   ├── Companion/
│   │   ├── NativeFraming.cs            # MỚI — đọc/ghi khung 4 byte
│   │   ├── HostRelay.cs                # MỚI — stdio ⇄ pipe, khởi chạy agent (R6)
│   │   ├── AgentServer.cs              # MỚI — named pipe server, định tuyến yêu cầu
│   │   └── HostRegistration.cs         # MỚI — host manifest + khoá registry các trình duyệt
│   └── Loc.cs                          # SỬA — thêm chữ cho nút cài tiện ích
src/Installer/
├── Installer.cs                        # SỬA — bung extension\, đăng ký/gỡ host, mở hướng dẫn
└── DCDownloadSetup.csproj              # SỬA — nhúng extension.zip, nâng version
build-installer.ps1                     # SỬA — nén extension\ vào payload; thêm vào bản portable
```

**Structure Decision**: Tiện ích nằm ở `extension/` gốc repo, không ở `src/`, vì đây là sản phẩm phát hành dạng thư mục chứ không phải project .NET. Ứng dụng đồng hành **không** là project mới. Nó là chế độ chạy của `src/SimpleVidDownload`, để dùng chung engine, `AppPaths`, `Upscaler` và không nhân đôi dung lượng bộ cài. Test JS đặt ở `tests/extension/`, ngoài thư mục phát hành.

## Thứ tự thực hiện gợi ý (đầu vào cho /speckit-tasks)

1. **Spike rủi ro** (R6, R9): agent sống sót khi đóng Chrome/Edge; DNR có gắn Referer cho `downloads` không. Kết quả có thể đổi thiết kế, nên làm trước.
2. **Nền móng**: `Program.cs` + chế độ; `NativeFraming`/`HostRelay`/`AgentServer` với `hello`; `HostRegistration`; `nm-ping.ps1`.
3. **P1 – US1**: `sniffer.js`/`selection.js` + test → `capture.js`/`tab-state.js` → popup danh sách. Rồi `DownloadPipeline` (tách từ MainWindow) + `JobQueue` + `job.create` → tải luồng có ghép hình–tiếng. Song song làm `direct-download.js`.
4. **P1 – US2**: `download.page`, chất lượng/MP3/playlist, `embed-resolver.js`, gợi ý khi không hỗ trợ.
5. **P2 – US3**: trang tác vụ, hủy/thử lại/dừng, thông báo, lịch sử, log, journal sau khi đóng trình duyệt.
6. **P3 – US4/5/6**: nút nổi + menu + phím tắt; options + ngôn ngữ; AI.
7. **Phát hành**: bộ cài + portable + trang hướng dẫn; quickstart §9.

## Complexity Tracking

| Điểm phức tạp | Vì sao cần | Phương án đơn giản hơn bị loại vì |
|---|---|---|
| Hai chế độ tiến trình host + agent nối bằng named pipe | Trình duyệt giết host khi đóng; tác vụ phải sống tiếp (FR-033c) | Một tiến trình host duy nhất chết theo trình duyệt; HTTP localhost mở bề mặt tấn công cho mọi trang web |
| `Program.cs` tự viết, App.xaml không còn là ApplicationDefinition | Phải rẽ nhánh chế độ trước khi WPF khởi động (host cần stdio sạch, khởi động nhanh) | Rẽ nhánh trong `App.OnStartup` vẫn dựng WPF Application cho mỗi lần trình duyệt gọi host |
| Tách `DownloadPipeline` khỏi `MainWindow` và cho MainWindow dùng lại | Một nguồn sự thật cho logic tải đang được sửa liên tục | Agent viết lại riêng → hai bản lệch nhau |
| Port logic `MediaSniffer` sang JS (hai bản cùng quy tắc) | Tiện ích phải nhận diện ngay trong trình duyệt, không thể gọi C# cho mỗi request | Gửi mọi request sang agent: chậm, và không hoạt động khi chưa cài ứng dụng (FR-033a). Giảm lệch bằng fixtures URL dùng chung (R14) |
