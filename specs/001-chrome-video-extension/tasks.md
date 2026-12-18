---

description: "Danh sách tác vụ triển khai DCDownload cho Chrome"
---

# Tasks: DCDownload cho Chrome (tiện ích mở rộng trình duyệt)

> **Đổi hướng sau khi làm xong (tiện ích 2.0.0)**: theo yêu cầu người dùng, tiện ích chạy **độc lập, không cần ứng dụng DCDownload** — bỏ native messaging khỏi tiện ích, tự tải trong trình duyệt (research.md R16, contracts/extension-internal.md). Các tác vụ dưới đây về companion / agent / native messaging vẫn đúng với mã C# (chưa gỡ) nhưng tiện ích không còn dùng. Không làm được khi không có ứng dụng: YouTube, AI upscale, chọn thư mục, tải theo link trang (yt-dlp).

**Input**: Design documents from `specs/001-chrome-video-extension/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/native-messaging.md](contracts/native-messaging.md), [contracts/extension-internal.md](contracts/extension-internal.md), [quickstart.md](quickstart.md)

**Tests**: Spec không bắt buộc TDD. Plan (research R14) có chốt test `node --test` cho các module thuần của tiện ích: logic chọn luồng là chỗ hồi quy nhiều nhất. Phía C# không có test project (quy ước CLAUDE.md); C# được kiểm bằng `dotnet build`, `tools/nm-ping.ps1` và kịch bản trong quickstart.

**Organization**: Tác vụ nhóm theo user story để làm và kiểm từng story độc lập.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: chạy song song được (khác file, không phụ thuộc tác vụ chưa xong)
- **[Story]**: US1…US6 theo [spec.md](spec.md)

## Quy ước chung (áp dụng cho MỌI tác vụ)

- Chú thích, chữ giao diện, script viết **tiếng Việt**. Commit tiếng Việt **không dấu**, ví dụ `Tien ich: bat luong video tren tab`.
- Mọi chữ hiển thị trong tiện ích đi qua `t(key)` của `extension/shared/loc.js`, đủ cả `vi` và `en`. Chữ mới ở ứng dụng máy tính thêm vào `src/SimpleVidDownload/Services/Loc.cs`.
- Agent **không** gửi chữ cho người dùng, chỉ gửi `errorCode` / `stage` (mã). Tiện ích tự dịch.
- Không bao giờ ghi cookie/header xuống `chrome.storage.local`, log, `jobs.json` hay dòng lệnh (FR-035).
- Luồng phát hiện được tham chiếu theo `id`, không so sánh theo giá trị (giữ tinh thần reference equality của `CapturedLink`).
- Kiểm biên dịch C#: `dotnet build src/SimpleVidDownload`. Kiểm JS: `node --test tests/extension`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dựng khung thư mục tiện ích và công cụ.

- [X] T001 Tạo `extension/manifest.json` (Manifest V3):
  - `name`/`description` dạng `__MSG_extName__` / `__MSG_extDesc__`, `default_locale: "vi"`, `version: "1.0.0"`.
  - `permissions`: `webRequest`, `webNavigation`, `storage`, `nativeMessaging`, `downloads`, `declarativeNetRequest`, `cookies`, `contextMenus`, `commands`, `notifications`, `tabs`, `scripting`. `host_permissions: ["<all_urls>"]`. `incognito: "spanning"`.
  - `background: { service_worker: "background/service-worker.js", type: "module" }`.
  - `action.default_popup: "popup/popup.html"`; `options_page: "options/options.html"`.
  - `content_scripts`: `content/video-watch.js`, matches `<all_urls>`, `all_frames: true`, `match_about_blank: true`, `run_at: "document_idle"`.
  - `commands.download-active`: `suggested_key.default` = `Alt+Shift+D`.
  - `icons` 16/32/48/128 trỏ `icons/icon-<n>.png`.
- [X] T002 Viết `tools/gen-extension-key.mjs`:
  - Dùng `node:crypto` sinh cặp khoá RSA 2048 và in ra public key DER base64.
  - Tính extension ID: sha256 của DER → 32 ký tự hex đầu → map `0-f` thành `a-p`.
  - Chạy một lần: ghi public key vào trường `"key"` của `extension/manifest.json`, ghi ID vào `tools/extension-id.txt` (các tác vụ sau dùng ID này).
  - KHÔNG lưu private key vào repo.
- [X] T003 [P] Tạo `extension/_locales/vi/messages.json` và `extension/_locales/en/messages.json` với `extName` ("DCDownload — tải video" / "DCDownload — video downloader"), `extDesc`, và tiêu đề ba mục chuột phải `menuVideo`, `menuLink`, `menuPage`.
- [X] T004 [P] Viết `tools/make-icons.ps1` (System.Drawing) xuất `src/SimpleVidDownload/appicon.ico` ra `extension/icons/icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`; chạy và commit ảnh.
- [X] T005 [P] Tạo `extension/shared/theme.css`:
  - Biến CSS lấy đúng màu từ `src/SimpleVidDownload/Theme.xaml` (`--accent: #89B4FA`, cùng các brush `Field`, `Line`, nền, chữ, màu thành công `#A6E3A1`, màu lỗi `#F38BA8` như `MainWindow`).
  - Kiểu nút/ô/danh sách dùng chung cho popup, jobs, options, welcome.
- [X] T006 [P] Tạo `package.json` ở gốc repo: `{"private": true, "type": "module", "scripts": {"test": "node --test tests/extension"}}`, không có dependency. Tạo thư mục `tests/extension/fixtures/`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Kênh tiện ích ⇄ ứng dụng đồng hành, bản địa hoá, cài đặt. Mọi story cần những thứ này.

**⚠️ CRITICAL**: Chưa xong phase này thì chưa làm user story nào.

### Phía tiện ích

- [X] T007 [P] Tạo `extension/shared/protocol.js`, export:
  - Hằng số: `PROTOCOL = 1`, `HOST_NAME = "com.dcdownload.host"`, `EXTENSION_ID` (từ `tools/extension-id.txt`).
  - `ErrorCode`: đủ mọi mã trong bảng "Mã lỗi" của [contracts/native-messaging.md](contracts/native-messaging.md), gồm cả `AGENT_START_FAILED`.
  - `JobState` = `queued | running | merging | upscaling | done | failed | cancelled | interrupted`.
  - `Kind` = `HLS | DASH | MP4 | AUDIO | EMBED`.
  - Tên mọi `type` thông điệp trong hai file contracts.
  - JSDoc typedef cho `JobRequest`, `JobSnapshot`, `StreamView`, `CompanionStatus`, `HistoryEntry`, `Settings`.
- [X] T008 [P] Tạo `extension/shared/loc.js`:
  - Từ điển `{key: [vi, en]}` như `Loc.cs`. `t(key, ...args)` thay `{0}`, `{1}`; khoá không có thì trả chính khoá.
  - `getLanguage()` / `setLanguage(lang)` đọc/ghi `settings.language` trong `chrome.storage.local`. `onLanguageChanged(cb)` nghe `chrome.storage.onChanged`.
  - Chép nguyên văn từ `src/SimpleVidDownload/Services/Loc.cs` các khoá: `q0..q5`, `u0..u2`, `playlist`, `upscale`, `upscaleTip`, `upscaleNoGpu`, `upscaleNoTool`, `upscaleCheck`, `srcHasIt`, `srcNeedsAi`, `upBusy`, `upDone`, `upFail`, `upSkip`, `cancelled`, `doneNamed`, `failed`, `merging`, `dlVideo`, `dlAudio`, `mergeAv`, `mergeFail`, `fragOnly`, `rescueTitle`, `rescueBody`, `rescueTitle3`, `rescueBody3`, `msgFileGone`, `msgNoLink`, `capAdBlock`, `openVideo`, `openFolder`, `update`, `updateTip`, `updating`, `embedBusy`, `embedFail`.
  - Thêm khoá mới (đủ 2 thứ tiếng) cho:
    - popup: `popTitle`, `popEmpty`, `popDownload`, `popDownloadPage`, `popStreams`, `popNeedCompanion`, `popOpenJobs`, `popDirectOnly`, `popLive`.
    - trạng thái ứng dụng đồng hành: `compReady`, `compMissing`, `compStarting`, `compIncompatible`.
    - lỗi: `errIncompatible`, `errAgentStart`, `errEngineMissing`, `errDrm`, `errSession`, `errDisk`, `errNoStream`, `errFellBack`.
    - trang tác vụ: `jobsTitle`, `jobsQueue`, `jobsHistory`, `jobsSearch`, `jobCancel`, `jobRetry`, `jobStop`, `jobLog`, `jobReveal`, `jobInterrupted`, `jobRecording`, `logCopy`, `logSave`.
    - cài đặt: `optTitle`, `optFolder`, `optBrowse`, `optQuality`, `optLanguage`, `optOverlay`, `optAdFilter`, `optNotify`, `optParallel`, `optUpscale`.
    - nút nổi: `ovlDownload`, `ovlQueued`, `ovlPlayFirst`.
    - trang hướng dẫn: `welTitle`, `welStep1..welStep4`, `welCopyPath`, `welInstallApp`.
    - thông báo: `notifDone`, `notifFailed`.
- [X] T009 [P] Viết `tests/extension/loc.test.mjs`:
  - Mọi khoá có đúng 2 phần tử, cả hai không rỗng.
  - Số chỗ `{n}` ở bản `vi` và `en` khớp nhau.
  - `t("khongco")` trả `"khongco"`.
  - Mọi khoá mà `extension/**/*.js|html` dùng (quét `t("…")` và `data-t="…"`) đều có trong từ điển.
- [X] T010 Tạo `extension/background/settings.js`:
  - Đọc/ghi `Settings` trong `chrome.storage.local` với mặc định đúng [data-model.md](data-model.md) §6: `language "vi"`, `folder` lấy `defaultFolder` của `hello` (chưa có thì `""`), `quality 0` (0..5), `playlist false`, `upscaleTarget 0` (0/1080/1440/2160), `overlayButton true`, `adFilter true`, `notifications true`, `maxParallel 3` (kẹp 1..5).
  - Export `getSettings()`, `updateSettings(patch)` (có kiểm miền giá trị), `onSettingsChanged(cb)`.
- [X] T011 Tạo `extension/background/companion.js`:
  - `connect()` dùng `chrome.runtime.connectNative(HOST_NAME)` rồi gửi `hello {protocol, extVersion, language}`.
  - Cập nhật `CompanionStatus` (data-model §7):
    - `missing` khi `runtime.lastError` báo không thấy host;
    - `incompatible` khi `PROTOCOL_MISMATCH`;
    - `error` khi `AGENT_START_FAILED`;
    - `ready` khi hello ok.
  - `request(type, params)` → Promise, tự đánh `reqId` tăng dần, timeout 30 s (`folder.pick` không timeout).
  - Phát sự kiện `job.update` / `status` cho người nghe (`onEvent(type, cb)`). Khi cổng rớt thì nối lại theo backoff 1 s, 2 s, 5 s, 10 s (tối đa 10 s), và chỉ nối lại khi còn tác vụ hoặc có người hỏi trạng thái.
  - Export `getStatus()`, `ensureConnected()`.
- [X] T012 Tạo `extension/background/service-worker.js`:
  - Import các module background. Có bảng `handlers` để đăng ký theo `type` cho `chrome.runtime.onMessage` (trả `true` khi bất đồng bộ).
  - Hàm `broadcastUi(scope, tabId?)` gửi `ui.changed` cho các trang tiện ích đang mở.
  - Handler `companion.status`.
  - `chrome.runtime.onInstalled`: nếu `CompanionStatus.state === "missing"` thì mở `welcome/welcome.html` (khi trang chưa tồn tại thì bỏ qua).

### Phía ứng dụng đồng hành (C#)

- [X] T013 [P] Tạo `src/SimpleVidDownload/Services/Companion/Protocol.cs`:
  - Hằng số `Version = 1`, `HostName = "com.dcdownload.host"`, `ExtensionId` (từ `tools/extension-id.txt`).
  - Lớp tĩnh `ErrorCodes` với đủ mã trong contracts.
  - `PipeName` = `"DCDownload.Agent." + WindowsIdentity.GetCurrent().User`.
- [X] T014 [P] Tạo `src/SimpleVidDownload/Services/Companion/NativeFraming.cs`:
  - `ReadAsync(Stream, CancellationToken)` → `string?`: đọc 4 byte độ dài uint32 little-endian, rồi đọc đủ thân UTF-8; EOF trả null.
  - `WriteAsync(Stream, string)`: khoá theo từng stream để không trộn khung.
  - Giới hạn: từ chối khung > 4 MB khi đọc; ném lỗi khi ghi khung > 1 MB.
- [X] T015 Tạo `src/SimpleVidDownload/Program.cs` (`[STAThread] static int Main(string[] args)`) và sửa `src/SimpleVidDownload/SimpleVidDownload.csproj` thêm `<ApplicationDefinition Remove="App.xaml" />` + `<Page Include="App.xaml" />`. Rẽ nhánh:
  - `args[0]` bắt đầu `chrome-extension://` → `HostRelay.Run()`;
  - `--agent` → `AgentServer.Run()`;
  - `--register-host` / `--unregister-host` → `HostRegistration`, trả mã thoát 0/1;
  - còn lại → `var app = new App(); app.InitializeComponent(); return app.Run();`.

  Hai chế độ host/agent không được tạo WebView2 hay cửa sổ WPF. `App.OnStartup` giữ nguyên (biến `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` vẫn đặt trước WebView2 đầu tiên). Kiểm: `dotnet build` và chạy app không tham số vẫn mở MainWindow.
- [X] T016 Tạo `src/SimpleVidDownload/Services/Companion/HostRegistration.cs`:
  - `Register()`:
    - ghi `dcdownload-host.json` cạnh exe (`path` = `Environment.ProcessPath` tuyệt đối, `type: "stdio"`, `allowed_origins: ["chrome-extension://<ExtensionId>/"]`);
    - đặt giá trị mặc định của các khoá `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.dcdownload.host`, cùng `Microsoft\Edge`, `Chromium`, `BraveSoftware\Brave-Browser`, `CocCoc\Browser`, `Vivaldi` = đường dẫn json.
  - `Unregister()` xoá các khoá đó và file json.
  - `IsRegistered()` kiểm khoá Chrome trỏ đúng exe hiện tại.
- [X] T017 Tạo `src/SimpleVidDownload/Services/Companion/AgentServer.cs`:
  - Một bản duy nhất / người dùng: mutex `Local\DCDownload.Agent`; bản thứ hai thoát ngay.
  - Pipe server `Protocol.PipeName` tạo bằng `NamedPipeServerStreamAcl.Create`, ACL chỉ người dùng hiện tại. Nhận nhiều client cùng lúc (mỗi trình duyệt một host); sự kiện phát cho **mọi** client.
  - Bảng định tuyến `type → Func<JsonElement, Task<object>>`; lỗi trả `{reqId, ok:false, errorCode, detail}`.
  - Handler `hello`:
    - lệch `protocol` → `PROTOCOL_MISMATCH`;
    - trả `appVersion` (assembly version), `engine {ytdlp, ffmpeg, deno}` (kiểm file trong `AppPaths.EngineDir`), `ai {tool: Upscaler.ToolAvailable, gpu: Upscaler.GpuOk}`, `defaultFolder = Settings.DefaultFolder`, `jobs: []` (US3 điền).
  - Khi khởi động: xoá mọi `%TEMP%\DCDownload\*.cookies.txt` sót lại.
  - Tự thoát sau 5 phút không có client và không có tác vụ.
  - Log của agent vào `logs\agent.log`, không bao giờ ghi giá trị cookie.
- [X] T018 Tạo `src/SimpleVidDownload/Services/Companion/HostRelay.cs` và thêm `PackageReference System.Management` vào csproj:
  1. Thử nối pipe trong 300 ms.
  2. Không được thì khởi chạy `DCDownload.exe --agent` bằng P/Invoke `CreateProcess` với `CREATE_BREAKAWAY_FROM_JOB | DETACHED_PROCESS | CREATE_NO_WINDOW`. Nếu lỗi (ERROR_ACCESS_DENIED) thì dùng WMI `Win32_Process.Create`.
  3. Thử nối lại mỗi 200 ms, tối đa 5 s. Vẫn không được thì đọc khung `hello` đầu tiên, trả `{reqId, ok:false, errorCode:"AGENT_START_FAILED"}` rồi thoát.
  4. Nối được thì chép khung hai chiều stdin→pipe và pipe→stdout bằng `NativeFraming`. stdin EOF hoặc pipe đóng thì thoát.

  Không ghi gì khác ra stdout.
- [X] T019 [P] Viết `tools/nm-ping.ps1 -Exe <đường dẫn>`: khởi chạy exe với tham số `chrome-extension://<id>/`, ghi khung `hello` vào stdin, đọc một khung từ stdout, in JSON đẹp, đóng stdin. Có `-Message <json>` để gửi thông điệp tuỳ ý sau hello.
- [ ] T020 Spike R6 (rủi ro): `dotnet publish src/SimpleVidDownload -c Release -o app`, `app\DCDownload.exe --register-host`, chạy `tools/nm-ping.ps1` (phải ra `ok:true, protocol:1`). Nạp `extension/` vào Chrome, gọi `ensureConnected()` từ console của service worker, rồi **đóng toàn bộ Chrome**. `tasklist` phải còn `DCDownload.exe` (agent). Lặp lại với Edge. Ghi kết quả (đường nào hoạt động: breakaway hay WMI) vào mục R6 của `specs/001-chrome-video-extension/research.md`. Nếu cả hai hỏng thì dừng và báo lại trước khi làm US3.

**Checkpoint**: tiện ích nói chuyện được với agent; agent sống độc lập với trình duyệt.

---

## Phase 3: User Story 1 - Tải video đang phát trên tab hiện tại (Priority: P1) 🎯 MVP

**Goal**: Phát hiện luồng video của tab, chọn sẵn luồng đang phát, tải ra file hoàn chỉnh (ghép hình–tiếng, không phải mảnh), dùng phiên đăng nhập của trình duyệt.

**Independent Test**: Trang HLS và video Facebook tách hình/tiếng. Phát video, mở popup, bấm Tải xuống. File phát trọn vẹn, có tiếng ([quickstart.md](quickstart.md) 4.1–4.5).

### Tests for User Story 1

- [X] T021 [P] [US1] Tạo `tests/extension/fixtures/urls.json`, URL mẫu tổng hợp (không có token thật):
  - Facebook DASH: tham số `efg` = base64url của JSON `{"vencode_tag":"dash_vp9-basic-gen2_720p","video_id":"1234567890123","duration_s":31.5}`, có `bytestart=0&byteend=999`.
  - Facebook audio: `vencode_tag` `dash_ln_heaac_vbr3_audio`, cùng `video_id`.
  - Facebook progressive: `xpv_progressive.FACEBOOK..C3.360.sve_sd`, `xpv_asset_id`.
  - Trang story `https://www.facebook.com/stories/123/UzpfSVNDOjQ1NDkzNjU5NTg2MzEyNTI=`.
  - `googlevideo.com/videoplayback?...`, `.m3u8`, `.mpd`, `remote_control.php?file=abc.mp4`.
  - Segment `.ts`, `.m4s`, `seg-12`, `/cdn-cgi/`, host quảng cáo (`doubleclick.net`, `vietadx.vn`).
  - `blogger.com/video.g?token=x`.

  Mỗi mục ghi kết quả mong đợi (kind, stripped url, note, videoId, durationSec, skip).
- [X] T022 [P] [US1] Viết `tests/extension/sniffer.test.mjs` chạy hết fixtures qua mọi hàm của `extension/background/sniffer.js`:
  - `stripRange`: xoá tham số đầu thì `&` kế thành `?`.
  - `rangeLength`: cả `bytestart/byteend` lẫn header `Range: bytes=a-b`; `-1` khi xin cả file.
  - `isSubstantial`: ngưỡng 16 KiB.
  - `kindFromUrl`, `kindFromContentType`, `shouldSkip`, `looksLikeAudio`, `qualityNote` (`"720p"`, `"360p trọn bộ"`), `isProgressive`, `durationSeconds`, `videoId`, `idsInPageUrl` (giải được `4549365958631252` từ base64), `isEmbedPage`, `safeFileName` (bỏ `\/:*?"<>|%`, gộp khoảng trắng, cắt 120 ký tự).
- [X] T023 [P] [US1] Viết `tests/extension/selection.test.mjs` cho `extension/background/selection.js`, đúng máy trạng thái ở [data-model.md](data-model.md) §2:
  - HLS được ưu tiên trong `pickBest`.
  - Progressive thắng DASH.
  - Luồng có `videoId` trùng mã trong `pageUrl` thắng.
  - `sharpest` chọn `height` cao rồi tới `lastActivity` mới.
  - `byDuration` lệch ≤ 1.5 s mới khớp.
  - `pairedAudio`: cùng `videoId` bắt buộc; không có mã thì lấy AUDIO gần nhất theo thứ tự; progressive → null.
  - Hoạt động đáng kể ở luồng khác `activeId` → `userPicked = false` và chọn luồng mới.
  - Khi `userPicked` thì chỉ dời `activeId`.
  - AUDIO không bao giờ tự được chọn.
  - Điều hướng → reset.

### Implementation for User Story 1 — tiện ích

- [X] T024 [P] [US1] Tạo `extension/background/sniffer.js`, port nguyên logic `src/SimpleVidDownload/Services/MediaSniffer.cs`:
  - Hàm thuần: `stripRange`, `isRangeChunk`, `rangeLength(url, rangeHeader?)` (hiểu thêm header `Range: bytes=a-b`), `isSubstantial` (`SUBSTANTIAL_BYTES = 16*1024`), `idsInPageUrl`, `decodeEfg`, `looksLikeAudio`, `qualityNote`, `isProgressive`, `durationSeconds`, `videoId`, `isEmbedPage`, `shouldSkip(url, {adFilter})`, `kindFromUrl`, `kindFromContentType`, `safeFileName`.
  - Danh sách host quảng cáo = hợp của `AdHosts` (MediaSniffer.cs) và regex `AdHost` (`src/SimpleVidDownload/Services/AdBlock.cs`). Chỉ áp dụng khi `adFilter` bật. Segment, `/cdn-cgi/` luôn bị bỏ.
  - Không dùng API `chrome.*` trong file này (để test bằng Node).
  - Chạy T022 phải pass.
- [X] T025 [US1] Tạo `extension/background/selection.js` (thuần, không `chrome.*`):
  - `pickBest(streams, pageUrl)`, `sharpest`, `byDuration(streams, seconds)`, `pairedAudio(streams, video)` — port từ MediaSniffer.cs.
  - Reducer máy trạng thái: `onStreamActivity(state, streamId, substantial)`, `onPlayerReport(state, report)`, `onUserPick(state, streamId)`, `onNavigate(state, pageUrl)` trả TabState mới, đúng sơ đồ [data-model.md](data-model.md) §2.
  - Chạy T023 phải pass.
- [X] T026 [US1] Tạo `extension/background/tab-state.js`:
  - Map `tabId → TabState` trong bộ nhớ, đủ trường theo data-model §1–§2. `DetectedStream.id` sinh ngẫu nhiên; khoá gộp là `url` không phân biệt hoa thường.
  - Mỗi `DetectedStream` giữ `sessionRef` → `SessionContext {referer, userAgent, cookieStoreId}` (data-model §3, **không** có cookie).
  - Ghi gộp vào `chrome.storage.session` tối đa 1 lần/500 ms/tab. `restore()` đọc lại khi worker khởi động, gọi trước khi xử lý sự kiện đầu tiên.
  - Giới hạn **200 luồng/tab**: vượt thì bỏ luồng cũ nhất không phải `chosenId`/`activeId`.
  - Xoá TabState khi `tabs.onRemoved`.
  - Cập nhật badge (`chrome.action.setBadgeText/BackgroundColor` theo tab): số luồng không phải `AUDIO`, trống khi 0, nền đỏ khi `drm`.
  - Gọi `broadcastUi("tab", tabId)` khi đổi.
- [X] T027 [US1] Tạo `extension/background/capture.js` (research R2):
  - `webRequest.onBeforeRequest`: `stripRange` → `shouldSkip` → `kindFromUrl` → thêm/chạm luồng (`range` để tính `bytes`/`substantial`). Lưu `frameId` lần đầu.
  - `onSendHeaders` (`extraHeaders`, `requestHeaders`): lấy `Referer`, `User-Agent`, `Range`.
  - `onHeadersReceived` (`responseHeaders`): `kindFromContentType`, `Content-Length` (chỉ thêm luồng, không tính hoạt động).
  - Bộ lọc `{urls: ["<all_urls>"], types: ["media","xmlhttprequest","other","sub_frame"]}`, bỏ `tabId < 0`.
  - MP4 có efg audio → kind `AUDIO`. Note = `qualityNote`; `durationSec`, `videoId`, `progressive`, `height` tính lúc thêm.
  - `webNavigation.onCommitted` frame 0: không phải `server_redirect`/`client_redirect` → `onNavigate`.
  - `onHistoryStateUpdated` frame 0 → chỉ đổi `pageUrl`. `tabs.onUpdated` → `pageTitle`, `incognito`.
  - Listener phải nhẹ: không `await` storage trong đường nóng.
- [X] T028 [P] [US1] Tạo `extension/content/video-watch.js`, phần báo cáo player (research R4):
  - Chỉ chạy vòng lặp khi trang có `<video>` (dùng `MutationObserver` để phát hiện) và `document.visibilityState === "visible"`.
  - Mỗi 1 s chọn video to nhất trong khung nhìn bằng đúng công thức `JsPlaying` của `CaptureWindow.xaml.cs`: bỏ video < 80×80 hoặc ngoài màn hình; điểm = diện tích + 1e7 nếu đang phát.
  - Gửi `player.report {durationSec, paused, area, visible, currentSrc, drm: video.mediaKeys !== null, live: duration === Infinity}` khi khác lần trước ([contracts/extension-internal.md](contracts/extension-internal.md)).
- [X] T029 [US1] Trong `extension/background/service-worker.js` đăng ký handler:
  - `player.report` → `onPlayerReport`, cập nhật `drm`/`live` của tab.
  - `tab.get` → trả `{pageUrl, pageTitle, streams: StreamView[], chosenId, activeId, drm, live, supportedPage}`. `StreamView` theo contracts: `sizeText` từ `bytes` / `contentLength` (≥ 100 000 byte mới hiện, dạng `"12.4 MB"`), `shortUrl` cắt 110 ký tự, `hasPairedAudio`, `directOk = kind === "MP4" && !hasPairedAudio`, `supportedPage = /^https?:/.test(pageUrl)`.
  - `tab.pick` → `onUserPick`.

### Implementation for User Story 1 — ứng dụng đồng hành

- [X] T030 [P] [US1] Tạo `src/SimpleVidDownload/Services/Jobs/JobRequest.cs`:
  - Record `JobRequest`, `JobSource` (`type` page/stream, `url`, `kind`, `audioUrl?`), `JobSession` (`referer`, `userAgent`, `cookies[]`), `CookieItem` (`domain`, `hostOnly`, `path`, `secure`, `expirationDate?`, `name`, `value`).
  - Record `JobSnapshot` (đủ trường của JobSnapshot trong contracts, gồm `requestedHeight`, `actualHeight`), enum `JobState`.
  - JSON camelCase (System.Text.Json). Tên trường đúng [contracts/native-messaging.md](contracts/native-messaging.md).
- [X] T031 [P] [US1] Tạo `src/SimpleVidDownload/Services/Jobs/CookieFile.cs`:
  - `Write(jobId, cookies)` → ghi `%TEMP%\DCDownload\<jobId>.cookies.txt` định dạng Netscape: header `# Netscape HTTP Cookie File`; cột domain, `TRUE/FALSE` theo `!hostOnly`, path, secure, expiry (0 nếu phiên), name, value.
  - Đặt ACL file chỉ cho người dùng hiện tại. Trả đường dẫn.
  - `Delete(jobId)` (nuốt lỗi) và `DeleteAll()`.
- [X] T032 [US1] Sửa `src/SimpleVidDownload/Services/YtDlpRunner.cs`:
  - `RunAsync(args, string? logName = null)`: log ghi `logs\<logName>.out.log` / `.err.log`; không truyền thì giữ tên theo giờ như cũ.
  - Thêm sự kiện `ProgressDetail(double pct, long? speedBps, int? etaSec)`, parse từ dòng `[download]  42.5% of ~ 120MiB at 3.0MiB/s ETA 00:37`.
  - `BuildDownloadArgs` thêm tham số `string? cookieFile` → `--cookies <file>`. Khi có `cookieFile` thì **không** thêm `--add-header Cookie:` (giữ nhánh cũ cho ứng dụng máy tính khi `cookieFile` null).
  - Tách `LooksUnsupported` từ `MainWindow.xaml.cs` sang `public static bool LooksUnsupported(string stdErr)` trong YtDlpRunner.
  - Thêm `public static string? MapError(string stdErr)` → `UNSUPPORTED_URL`, `DRM` (chữ "DRM"), `SESSION_EXPIRED` (HTTP 401/403), `DISK` (No space / Permission denied), còn lại null.
- [X] T033 [US1] Tạo `src/SimpleVidDownload/Services/Jobs/DownloadPipeline.cs` (research R7):
  - Dời logic từ `MainWindow.xaml.cs`: `BtnDownload_Click` (phần sau khi giải trang nhúng), `DownloadSplitAsync`, `RunAsync` / `RunCoreAsync` / `ReportFailure`, `Landed`, `UniquePath`, `RunUpscaleAsync`.
  - API: `Task<PipelineResult> RunAsync(PipelineRequest req, CancellationToken ct)`, phát sự kiện `Stage(string code)`, `Progress(double?, long?, int?)`, `Line(string)`.
  - `PipelineRequest` gồm `url`, `folder`, `quality`, `playlist`, `useCookieFromBrowser`/`browser` (ứng dụng máy tính), `cookieFile` (agent), `referer`, `userAgent`, `audioUrl`, `titleForFile`, `upscaleTarget`, `logName`.
  - Giữ đúng hành vi:
    - dò `ProbeMaxHeightAsync` trước khi AI;
    - tải tách → `Ffmpeg.MergeAsync` → xoá hai file tạm (lỗi ghép thì giữ);
    - `MediaFile.IsBareFragment` → xoá, trả `FRAGMENT_ONLY`;
    - xoá file tạm `.hinh.*` / `.tieng.*` cũ trước khi tải;
    - quality 5 + `audioUrl` → chỉ tải tiếng.
  - Hủy qua `ct`: gọi `YtDlpRunner.Cancel()` / hủy Upscaler, xoá `.part`, `.hinh.*`, `.tieng.*` của lần này.
  - Mã `stage`: `probing`, `dlVideo`, `dlAudio`, `merging`, `upscaling`, `fetching`.
- [X] T034 [US1] Tạo `src/SimpleVidDownload/Services/Jobs/JobQueue.cs`:
  - Giữ `Dictionary<jobId, Job>`. `Enqueue(JobRequest)` trùng `jobId` thì trả tác vụ cũ. Chạy tối đa `MaxParallel` (mặc định 3) tác vụ ở `running | merging | upscaling`, phần còn lại `queued`.
  - Mỗi tác vụ:
    1. `CookieFile.Write` từ `session.cookies`.
    2. Gọi `DownloadPipeline` với `logName = jobId`.
    3. `finally` luôn `CookieFile.Delete`.
  - Ánh xạ kết quả sang `JobState`/`errorCode` (`YtDlpRunner.MapError`, mặc định `DOWNLOAD_FAILED`).
  - Phát `JobSnapshot` qua sự kiện, tối đa 4 lần/giây/tác vụ, luôn phát khi đổi `state`.
  - Giữ `JobSession` trong RAM tới khi tác vụ bị bỏ (cho retry ở US3).
- [X] T035 [US1] Trong `src/SimpleVidDownload/Services/Companion/AgentServer.cs`:
  - Thêm handler `job.create`: kiểm `source.kind != "EMBED"`, `folder` tồn tại (tạo nếu chưa có; lỗi → `DISK`), engine đủ (không → `ENGINE_MISSING`). Trả `{jobId}`.
  - Thêm handler `job.list`.
  - Phát sự kiện `job.update` cho mọi client từ `JobQueue`.
  - Agent không tự thoát khi còn tác vụ chưa kết thúc.
- [X] T036 [US1] Sửa `src/SimpleVidDownload/MainWindow.xaml.cs` để `BtnDownload_Click` gọi `DownloadPipeline`, giữ nguyên:
  - giải trang nhúng bằng `ResolveWindow`;
  - nút Tải/Hủy dùng chung;
  - thanh tiến trình, nhật ký, bảng cứu cánh (`ShowRescue` khi `UNSUPPORTED_URL`/`FRAGMENT_ONLY`), nút Mở video.

  Ánh xạ mã `stage` sang `Loc.T(...)`. Kiểm hồi quy theo [quickstart.md](quickstart.md) §2: tải YouTube 720p, một lần Bắt video Facebook tách hình–tiếng, hủy giữa chừng.

### Implementation for User Story 1 — tải

- [X] T037 [US1] Tạo `extension/background/jobs.js`:
  - `createFromStream(tabId, streamId, overrides)`:
    1. Lấy luồng + `pairedAudio`.
    2. Lấy `title` = `safeFileName(pageTitle)`, rỗng thì `video_yyyyMMdd_HHmmss`.
    3. Lấy cookie bằng `chrome.cookies.getAll({url, storeId})` cho URL luồng + URL trang (gộp, bỏ trùng `name+domain+path`).
    4. Dựng `JobRequest` (jobId = `crypto.randomUUID()`, `folder`/`quality`/`upscaleTarget` từ settings) và gửi `job.create`.
  - Giữ danh sách `JobSnapshot` trong bộ nhớ + `storage.session` (không có cookie). Nghe `job.update`.
  - Gửi `chrome.notifications` khi `done` (`notifDone`, nút mở) hoặc `failed` (`notifFailed`).
  - Gọi `broadcastUi("jobs")`.
- [X] T038 [P] [US1] Tạo `extension/background/direct-download.js` (FR-033a, research R9):
  - Chỉ cho luồng `directOk`.
  - `fetch(url, {headers: {Range: "bytes=0-7"}, credentials: "include"})`: byte 4–8 là `moof`/`styp`/`sidx` → từ chối với `FRAGMENT_ONLY`.
  - Thêm session rule DNR `modifyHeaders` đặt `Referer` cho đúng URL (`urlFilter` = URL đầy đủ, `resourceTypes: ["other","media","xmlhttprequest"]`, id tăng dần).
  - `chrome.downloads.download({url, filename: "DCDownload/<title>.mp4", conflictAction: "uniquify"})`.
  - Theo dõi `downloads.onChanged` → `JobSnapshot` (`engine: "browser"`). Xong/lỗi thì gỡ rule.
  - Ánh xạ đuôi: luôn `.mp4` (FR-015).
- [X] T039 [US1] Spike R9 (kết quả trong research.md R9: DNR **không** áp vào request của `downloads` → bỏ DNR, dò không Referer, 401/403 thì chuyển bộ máy tải offscreen): thử T038 trên một máy chủ đòi Referer (ví dụ trang phim có player nhúng khác domain). Ghi vào mục R9 của `specs/001-chrome-video-extension/research.md` xem rule DNR có áp vào request của `downloads` không. Nếu không thì bỏ phần DNR và cho `directOk = false` khi `referer` khác origin của URL luồng.
- [X] T040 [US1] Tạo `extension/popup/popup.html`, `popup.js`, `popup.css` (dùng `shared/theme.css`):
  - Khi mở: gọi `tab.get` với tab hiện tại và `companion.status`, vẽ xong trong < 1 s (SC-006).
  - Danh sách dòng dạng `▶ [KIND note] size host  shortUrl`. Dòng `chosen` được tô; bấm dòng → `tab.pick`.
  - Nút **Tải xuống** → `download.stream`.
  - Danh sách rỗng → `popEmpty`/`msgNoLink`. Tab DRM → `errDrm`, nút bị khoá.
  - Ứng dụng đồng hành không `ready`:
    - dòng không `directOk` có ghi chú `popNeedCompanion`;
    - dòng trạng thái hiện `compMissing`/`compIncompatible`/`errAgentStart` kèm link `welcome/welcome.html`.
  - Khu "đang tải" hiện các `JobSnapshot` của tab này (tiêu đề, `stage` đã dịch, %, tốc độ, ETA).
  - Vẽ lại khi nhận `ui.changed`. Mọi chữ qua `t()`.
- [X] T041 [US1] Trong `extension/background/service-worker.js` thêm handler `download.stream`:
  - Tab `drm` → `{error:"DRM"}` (FR-018).
  - Companion `ready` → `jobs.createFromStream`.
  - Không `ready` mà luồng `directOk` → `direct-download`.
  - Không thì `{error:"NEED_COMPANION"}`.
  - Luồng `EMBED` → để US2 xử lý (tạm trả `{error:"NEED_COMPANION"}`).
- [ ] T042 [US1] Kiểm chứng theo [quickstart.md](quickstart.md):
  - §1 (`node --test tests/extension` pass), §2, §3;
  - 4.1–4.5;
  - §6 bước 2–3;
  - 4.17 (DRM).

  Sửa lỗi phát hiện được.

**Checkpoint**: MVP — tải được video đang phát trên mọi trang mà chế độ Bắt video tải được.

---

## Phase 4: User Story 2 - Tải bằng link trang với lựa chọn chất lượng (Priority: P1)

**Goal**: "Tải trang này" / chuột phải trên liên kết cho trang yt-dlp hỗ trợ; chọn chất lượng, MP3, playlist; tự giải trang nhúng; gợi ý khi trang không hỗ trợ.

**Independent Test**: YouTube với "Tối đa 1080p" ra file ≤1080p avc1; với "Chỉ âm thanh" ra .mp3; link playlist vào hàng đợi đủ video ([quickstart.md](quickstart.md) 4.6–4.10).

- [X] T043 [US2] Trong `src/SimpleVidDownload/Services/Jobs/JobQueue.cs` và `Services/Companion/AgentServer.cs`:
  - `job.create` với `playlist: true` → chạy `yt-dlp --flat-playlist -J <url>` (kèm cookie file), tạo các tác vụ con `"<jobId>-<n>"` (n từ 1, `playlist:false`, `title` = tiêu đề mục). Trả `{jobId, childJobIds}`; tác vụ cha `done` ngay.
  - Thêm handler `probe.formats` → `{maxHeight, live, title}` (dùng `YtDlpRunner.ProbeMaxHeightAsync`, mở rộng để trả `is_live` và `title`).
- [X] T044 [US2] Trong `src/SimpleVidDownload/Services/Jobs/DownloadPipeline.cs`:
  - Tính `requestedHeight` từ `quality` (0→2160, 1→1440, 2→1080, 3→720, 4→480, 5→0).
  - Sau khi xong đọc `actualHeight` bằng `Upscaler.ProbeVideoAsync`, đưa vào `JobSnapshot`.
  - Lỗi khớp `LooksUnsupported` → `UNSUPPORTED_URL`.
- [X] T045 [P] [US2] Tạo `extension/background/embed-resolver.js` (FR-008):
  - `resolve(url)`: `chrome.tabs.create({url, active:false})`, rồi `chrome.tabs.update(id, {muted:true})`.
  - Chờ tối đa 20 s tới khi TabState của tab đó có luồng `HLS`/`MP4` (qua `selection.pickBest`).
  - Đóng tab, trả `{stream, session}`; hết giờ → `null` (`embedFail`).
- [X] T046 [US2] Trong `extension/background/jobs.js` thêm `createFromPage(url, {quality, playlist, upscaleTarget})`:
  - `isEmbedPage(url)` → `embed-resolver` rồi `createFromStream`-tương-đương với luồng giải được.
  - Không thì dựng `JobRequest` `source.type:"page"` với cookie của trang (`chrome.cookies.getAll({url})`), `referer` = URL trang, `userAgent` = `navigator.userAgent`.
  - Cần companion `ready`, không thì `{error:"NEED_COMPANION"}`.
  - Có `childJobIds` thì theo dõi cả các tác vụ con.
- [X] T047 [US2] Tạo `extension/background/menus.js`: tạo `contextMenus` `dcd-link` (contexts `link`) → `createFromPage(linkUrl)` và `dcd-page` (contexts `page`) → `createFromPage(tab.url)`, dùng chữ từ `_locales`. Đăng ký trong `service-worker.js` (`onInstalled` + `onStartup`).
- [X] T048 [US2] Trong `extension/popup/`, thêm khu **Tải trang này**:
  - Chọn chất lượng `q0..q5` (mặc định theo settings), ô `playlist`, nút → `download.page`.
  - Khi `JobSnapshot.actualHeight > 0 && actualHeight < requestedHeight` → hiện `errFellBack`.
  - Khi `errorCode === "UNSUPPORTED_URL"` → hiện `rescueTitle`/`rescueBody`, cuộn tới danh sách luồng, kèm nhắc "Bấm ▶ phát video" (FR-017).
- [X] T049 [US2] Trong `extension/background/service-worker.js` thêm handler `download.page` gọi `jobs.createFromPage`.
- [ ] T050 [US2] Kiểm chứng [quickstart.md](quickstart.md) 4.6–4.10 và sửa lỗi.

**Checkpoint**: US1 + US2 hoạt động độc lập.

---

## Phase 5: User Story 3 - Hàng đợi, tiến trình và lịch sử tải (Priority: P2)

**Goal**: Nhiều tác vụ song song; hủy / thử lại / dừng ghi; thông báo; mở file/thư mục; lịch sử; log; tác vụ sống sót khi đóng trình duyệt.

**Independent Test**: 3 tác vụ, hủy 1, hai cái xong có thông báo, mở file từ lịch sử. Đóng Chrome giữa chừng rồi mở lại, thấy kết quả ([quickstart.md](quickstart.md) 4.11, 4.12, 4.18–4.20, §5).

- [X] T051 [US3] Trong `src/SimpleVidDownload/Services/Jobs/JobQueue.cs` và `Services/Companion/AgentServer.cs`, thêm handler:
  - `job.cancel` → `cancelled`, xoá file tạm.
  - `job.retry` → về `queued` với cùng request. Không còn `JobSession` → `SESSION_EXPIRED`.
  - `job.log {jobId, fromLine=0, maxLines=500}` đọc `logs\<jobId>.out.log` → `{lines, nextLine, total}`, mỗi phản hồi < 1 MB.
  - `job.ack`.
  - `file.open` / `file.reveal`: chỉ chấp nhận đường dẫn bằng `outputPath`/`upscaledPath` của một tác vụ đã biết. `reveal` dùng `explorer.exe /select,"<path>"`. File không còn → `FILE_GONE`.
- [X] T052 [US3] Journal `AppRoot\jobs.json` trong `src/SimpleVidDownload/Services/Jobs/JobQueue.cs`:
  - Chỉ ghi `jobId, source.url, title, state, outputPath, upscaledPath, errorCode, createdAt, finishedAt, acked` — **không** cookie/header.
  - Ghi mỗi khi đổi `state`.
  - Khi agent khởi động: nạp lại; tác vụ đang `queued|running|merging|upscaling` → `interrupted`.
  - Bỏ mục `acked` hoặc quá 7 ngày.
  - `hello` trả `jobs` = các tác vụ chưa `acked`.
- [X] T053 [US3] Livestream (research R13) trong `src/SimpleVidDownload/Services/Jobs/DownloadPipeline.cs` và `JobQueue.cs`:
  - `JobRequest.live` → thêm `--hls-use-mpegts`, `stage: "recording"`, `liveElapsedSec` tăng mỗi giây, `progress: null`.
  - Handler `job.stop`: kết thúc yt-dlp, đổi `.part` → `.ts`, `ffmpeg -c copy` sang `.mp4` (`UniquePath`), xoá `.ts`, → `done`.
- [X] T054 [P] [US3] Tạo `extension/background/history.js`:
  - `HistoryEntry` trong `chrome.storage.local` (data-model §5), **giữ 500 mục mới nhất**, không ghi tác vụ `incognito`.
  - `add(entry)`, `query({text, limit, offset})` (tìm theo tiêu đề và tên miền `pageUrl`), `remove(jobIds)`, `clear()`.
- [X] T055 [US3] Mở rộng `extension/background/jobs.js` và `service-worker.js`:
  - Handler `job.cancel` / `job.stop` / `job.retry` / `job.log` / `jobs.list` / `history.query` / `history.remove` / `history.clear` / `file.open` / `file.reveal`.
  - `engine:"browser"` dùng `chrome.downloads.cancel` / `open` / `show`.
  - Sau `hello`, đối chiếu `jobs` của agent → ghi lịch sử cho tác vụ đã kết thúc → `job.ack`.
  - Khi worker khởi động: tác vụ `engine:"browser"` mà `downloads.search` báo `interrupted` → `interrupted`.
  - Thông báo chỉ khi `settings.notifications`; bấm thông báo → `file.open`.
- [X] T056 [US3] Tạo `extension/jobs/jobs.html`, `jobs.js`:
  - Tab **Hàng đợi**: mỗi tác vụ có tiêu đề, `stage` đã dịch, thanh %, tốc độ, ETA (live: `jobRecording` + thời gian). Nút Hủy / Dừng (live) / Thử lại / Mở video / Mở thư mục / Xem log.
  - Tab **Lịch sử**: ô tìm, danh sách, Mở / Mở thư mục / Tải lại (`download.page` với `pageUrl`) / Xoá, nút xoá hết.
  - Hộp xem log có phân trang `job.log`, nút Copy (`navigator.clipboard`) và Lưu ra file (Blob + `chrome.downloads`).
  - `FILE_GONE` → `msgFileGone`. Vẽ lại khi `ui.changed`.
- [X] T057 [US3] Trong `extension/popup/`: nút `popOpenJobs` mở `jobs/jobs.html`; mỗi tác vụ trong khu "đang tải" có nút Hủy (và Dừng cho live). Tab đang `live` thì nút Tải hiện `popLive` ("Ghi trực tiếp").
- [ ] T058 [US3] Kiểm chứng [quickstart.md](quickstart.md) 4.11, 4.12, 4.18, 4.19, 4.20 và §5 (cả Chrome lẫn Edge); sửa lỗi.

**Checkpoint**: US1–US3 hoạt động; tác vụ sống sót khi đóng trình duyệt.

---

## Phase 6: User Story 4 - Tải nhanh ngay trên trang (Priority: P3)

**Goal**: Nút tải nổi trên video, mục chuột phải trên video, phím tắt.

**Independent Test**: Trang hai video, rê chuột lên video thứ hai và bấm nút nổi; tải đúng video thứ hai ([quickstart.md](quickstart.md) 4.13, 4.14).

- [X] T059 [US4] Trong `extension/background/selection.js` thêm `pickForFrame(streams, frameId, {durationSec, currentSrc})` theo thứ tự research R8:
  1. `currentSrc` http(s) → luồng có url đó (chưa có thì tạo luồng MP4 tạm từ `currentSrc`).
  2. `byDuration` trong luồng cùng `frameId`.
  3. Luồng có `lastActivity` mới nhất của frame đó.
  4. Không có → null.

  Thêm ca test tương ứng vào `tests/extension/selection.test.mjs`.
- [X] T060 [US4] Trong `extension/content/video-watch.js` thêm nút nổi:
  - Shadow DOM gắn vào `document.documentElement`, định vị theo `getBoundingClientRect` của video đang rê chuột (video ≥ 160×90). Hiện khi `mouseenter`, ẩn sau 1.5 s rời chuột.
  - Bấm → `overlay.download {durationSec, currentSrc}`; hiện phản hồi `ovlQueued` / `ovlPlayFirst` / `errDrm`.
  - Nhận `overlay.config {enabled, language}` (tắt thì gỡ hết nút) và `overlay.feedback`.
- [X] T061 [US4] Trong `extension/background/service-worker.js`:
  - Handler `overlay.download`: `pickForFrame` với `sender.frameId` → `download.stream`; null → `{ok:false, reason:"NO_STREAM"}`; DRM → `reason:"DRM"`.
  - Gửi `overlay.config` cho tab khi `webNavigation.onCompleted` và khi đổi settings.
- [X] T062 [US4] Trong `extension/background/menus.js`:
  - Thêm `dcd-video` (contexts `video`): gửi tin cho frame `info.frameId` lấy `durationSec`/`currentSrc` của video đã nhấp, rồi xử lý như `overlay.download`.
  - Thêm `chrome.commands.onCommand("download-active")` → `download.stream` với `chosenId` của tab đang hoạt động.
- [ ] T063 [US4] Kiểm chứng [quickstart.md](quickstart.md) 4.13, 4.14; sửa lỗi.

---

## Phase 7: User Story 5 - Cài đặt, ngôn ngữ và lọc rác (Priority: P3)

**Goal**: Trang cài đặt đầy đủ, đổi ngôn ngữ tức thì, lọc quảng cáo, chọn thư mục, cập nhật engine.

**Independent Test**: Đổi English + thư mục; khởi động lại trình duyệt; mọi chữ tiếng Anh, file mới vào thư mục mới ([quickstart.md](quickstart.md) 4.15).

- [X] T064 [US5] Trong `src/SimpleVidDownload/Services/Companion/AgentServer.cs`:
  - Handler `folder.pick {initial}`: chạy `Microsoft.Win32.OpenFolderDialog` trên một luồng STA riêng, cửa sổ đưa lên trên cùng. Hủy → `CANCELLED`.
  - Handler `settings.push {maxParallel, language}` → `JobQueue.MaxParallel`.
  - Handler `engine.update`: chạy `yt-dlp -U` qua `YtDlpRunner`, trả `{version}` (đọc `yt-dlp --version`), rồi phát `status`.
- [X] T065 [US5] Tạo `extension/options/options.html`, `options.js`, đủ các trường Settings với miền giá trị đúng data-model §6:
  - ngôn ngữ `vi`/`en`;
  - thư mục (ô chỉ đọc + nút `optBrowse` → `folder.pick`; không có companion thì ghi chú "Tải trực tiếp lưu vào Downloads\DCDownload");
  - chất lượng `q0..q5`; playlist;
  - `overlayButton`, `adFilter`, `notifications`;
  - `maxParallel` 1..5.

  Thêm nút `update` (`companion.updateEngine`) kèm `updateTip`. Engine thiếu → `errEngineMissing` + hướng dẫn chạy setup. Mỗi lần đổi → `updateSettings`; đổi `maxParallel`/`language` → `settings.push`.
- [X] T066 [US5] Đổi ngôn ngữ tức thì:
  - `popup.js`, `jobs.js`, `options.js`, `welcome.js` gọi `onLanguageChanged` để vẽ lại chữ (dùng `data-t` trên phần tử tĩnh).
  - `service-worker.js` gửi `overlay.config` mới cho mọi tab và cập nhật tiêu đề `contextMenus`.
  - Thông báo mới dùng ngôn ngữ mới.
- [X] T067 [US5] Trong `extension/background/tab-state.js` + `capture.js`: khi `adFilter` đổi, lọc lại danh sách luồng hiện có của mọi tab (bật → bỏ luồng host quảng cáo; luồng đã bỏ không khôi phục được, chỉ luồng mới), cập nhật badge và `chosenId` nếu luồng được chọn bị bỏ.
- [ ] T068 [US5] Kiểm chứng [quickstart.md](quickstart.md) 4.15 và Independent Test của US5; sửa lỗi.

---

## Phase 8: User Story 6 - Nâng độ phân giải bằng AI (Priority: P3)

**Goal**: Bật AI với đích 1080p/1440p/4K; dò nguồn trước; giữ file gốc; vô hiệu kèm lý do khi máy không đủ điều kiện.

**Independent Test**: Video 480p, đích 1080p → có file 1080p cạnh file gốc ([quickstart.md](quickstart.md) 4.16).

- [X] T069 [US6] Trong `src/SimpleVidDownload/Services/Companion/AgentServer.cs` và `Services/Jobs/JobQueue.cs`:
  - Khi agent khởi động: chạy nền `Upscaler.ProbeGpuAsync()`, xong thì phát `status {engine, ai}`.
  - `job.create` với `upscaleTarget > 0`: `!Upscaler.ToolAvailable` → `NO_AI_TOOL`; `GpuOk == false` → `NO_GPU`.
  - Trong lúc AI: `stage: "upscaling"`, `progress` và `etaSec` từ tiến trình của `Upscaler`.
  - Xong: `upscaledPath`. Nguồn đã đủ cao: `stage: "srcHasIt"` trước khi tải.
- [X] T070 [US6] Trong `extension/options/options.js` và `extension/popup/popup.js`:
  - Chọn đích `u0..u2` / tắt. Bị khoá với chú thích `upscaleNoTool` / `upscaleNoGpu` / `upscaleCheck` theo `CompanionStatus.ai`. Không áp dụng khi `quality === 5`.
  - `extension/jobs/jobs.js` hiện `upBusy` với % / ETA, nút mở `upscaledPath`, thông điệp `srcHasIt` / `srcNeedsAi` / `upFail`.
- [ ] T071 [US6] Kiểm chứng [quickstart.md](quickstart.md) 4.16 và AS1/AS2 của US6; sửa lỗi.

---

## Phase 9: Phát hành & Polish (Cross-Cutting)

**Purpose**: FR-034 (tự phân phối), tài liệu, quyền riêng tư, hiệu năng, kiểm chứng toàn bộ.

- [X] T072 [P] Tạo `extension/welcome/welcome.html`, `welcome.js`:
  - Các bước `welStep1..4`: mở `chrome://extensions` (hiện chữ để người dùng tự gõ, vì không mở được bằng link), bật Developer mode, Load unpacked, chọn thư mục.
  - Nút `welCopyPath`.
  - Dòng trạng thái companion (`companion.status`, tự làm mới mỗi 3 s), và hướng dẫn cài DCDownload khi `missing`.
- [X] T073 [P] Trong `src/SimpleVidDownload/MainWindow.xaml` + `MainWindow.xaml.cs`:
  - Thêm nút **"Cài tiện ích trình duyệt"**: gọi `HostRegistration.Register()`, mở Explorer tại thư mục `extension` cạnh exe (hoặc ở gốc repo khi chạy dev), chép đường dẫn vào clipboard, hiện hộp thoại các bước nạp tiện ích.
  - Thêm khoá `extInstall`, `extInstallTip`, `extInstallSteps`, `extNoFolder` (vi + en) vào `src/SimpleVidDownload/Services/Loc.cs`; cập nhật `ApplyTexts()`.
- [X] T074 Sửa `build-installer.ps1`:
  - Nén `extension\` thành `src/Installer/payload/extension.zip`. Giữ nguyên trường `key` trong `manifest.json` (mất nó là đổi extension ID, host sẽ từ chối kết nối).
  - Chép `extension\` vào bản portable (`DCDownload-portable.zip`).
  - Cập nhật chữ trong `DOC-TRUOC-KHI-CHAY.txt` có hướng dẫn nạp tiện ích.
- [X] T075 Sửa `src/Installer/Installer.cs` + `src/Installer/DCDownloadSetup.csproj`:
  - Nhúng `payload/extension.zip` làm resource, bung vào `<targetDir>\extension\` (xoá bản cũ trước).
  - Sau khi bung app chạy `DCDownload.exe --register-host`.
  - Bước cuối hiện hướng dẫn nạp tiện ích, chép đường dẫn thư mục, mở Explorer tại đó.
  - `Uninstall()` chạy `--unregister-host` trước khi xoá file.
  - Nâng phiên bản lên `2.2.0` ở **cả** `DCDownloadSetup.csproj` và `Installer.Version`, và `src/SimpleVidDownload/SimpleVidDownload.csproj`.
- [X] T076 [P] Tạo `tests/e2e-sites.md`: bảng ≥ 20 trang thử (YouTube, Facebook video/story/reel, Instagram, TikTok, trang phim nhúng player khác domain, trang `.php?file=`, Blogger nhúng, trang HLS, trang DASH, livestream, trang DRM…), cột kết quả và ngày thử, dùng cho SC-002/SC-003.
- [X] T077 [P] Cập nhật `CLAUDE.md`:
  - Thêm mục kiến trúc tiện ích (`extension/`, host/agent, `Program.cs` rẽ chế độ, `DownloadPipeline` dùng chung).
  - Thêm lệnh `node --test tests/extension` và `tools/nm-ping.ps1`.
  - Ghi chú: logic chọn luồng có hai bản (C# và JS) phải sửa cùng nhau, có fixtures chung.
- [ ] T078 Kiểm quyền riêng tư theo [quickstart.md](quickstart.md) §7: không còn `*.cookies.txt` sau tác vụ; `findstr /s /i` giá trị cookie thử trong `logs\*`, `jobs.json`, `chrome.storage.local` (xuất bằng console) → không có. Sửa nếu lộ.
- [ ] T079 Kiểm hiệu năng:
  - Đo thời gian listener `webRequest` bằng `performance.now()` trên trang nặng (Facebook feed) — trung bình < 1 ms.
  - Popup < 1 s (SC-006).
  - Trang không có `<video>`: content script không chạy vòng lặp.

  Ghi số đo vào `specs/001-chrome-video-extension/quickstart.md` §8.
- [ ] T080 Chạy toàn bộ [quickstart.md](quickstart.md) (§1–§9) trên máy sạch bằng `dist\DCDownload-Setup.exe`, điền `tests/e2e-sites.md`. Đạt khi SC-002 ≥ 95% và SC-003 ≥ 90%; ghi kết quả và lỗi còn lại.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: không phụ thuộc. Lưu ý T002 cần T001.
- **Foundational (Phase 2)**: cần Setup. **Chặn mọi story.** T020 (spike R6) cần T011–T019.
- **US1 (Phase 3)**: cần Foundational. Là MVP.
- **US2 (Phase 4)**: cần Foundational và các phần chung của US1: `jobs.js` (T037), `DownloadPipeline`/`JobQueue` (T033–T035), `tab-state`/`selection` cho `embed-resolver`.
- **US3 (Phase 5)**: cần T034/T037 (hàng đợi và tác vụ có sẵn). Kiểm độc lập được bằng luồng US1.
- **US4 (Phase 6)**: cần US1 (luồng + `download.stream`).
- **US5 (Phase 7)**: cần Foundational (settings, companion). Đổi ngôn ngữ cần các trang đã có (popup US1, jobs US3) — làm sau US3 hoặc chỉ áp cho trang đã tồn tại.
- **US6 (Phase 8)**: cần `DownloadPipeline` (T033, đã gồm AI) + options (T065).
- **Phase 9**: T072–T073 làm bất kỳ lúc nào sau Foundational; T074–T075 cần tiện ích ổn định; T078–T080 làm cuối.

### Within Each User Story

- Test JS (T021–T023) viết trước hoặc cùng lúc với `sniffer.js`/`selection.js` và phải pass trước khi làm `capture.js`.
- Phía C#: mô hình (T030, T031) → runner (T032) → pipeline (T033) → hàng đợi (T034) → giao thức (T035) → MainWindow (T036).
- Mỗi story kết thúc bằng tác vụ kiểm chứng quickstart.

### Parallel Opportunities

- Setup: T003, T004, T005, T006 song song (sau T001).
- Foundational: T007, T008, T009, T013, T014, T019 song song. Nhánh JS (T010–T012) và nhánh C# (T015–T018) do hai người làm song song được.
- US1: T021, T022, T023, T024, T028, T030, T031, T038 song song. Nhánh tiện ích (T024–T029) và nhánh agent (T030–T036) song song tới T037.
- US4 và US6 làm song song với nhau sau US1/US3.
- Phase 9: T072, T073, T076, T077 song song.

---

## Parallel Example: User Story 1

```text
# Test + logic thuần (tiện ích):
Task: "T021 fixtures/urls.json"
Task: "T022 sniffer.test.mjs"
Task: "T023 selection.test.mjs"
Task: "T024 extension/background/sniffer.js"
Task: "T028 extension/content/video-watch.js (báo cáo player)"

# Song song phía agent:
Task: "T030 Services/Jobs/JobRequest.cs"
Task: "T031 Services/Jobs/CookieFile.cs"

# Khi đã có jobs.js:
Task: "T038 extension/background/direct-download.js"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 + Phase 2. **Spike T020 phải đạt** trước khi đầu tư tiếp vào agent nền.
2. Phase 3 (US1) → dừng, kiểm theo T042. Lúc này tiện ích đã thay được chế độ Bắt video của bản máy tính.
3. Demo / dùng thử.

### Incremental Delivery

1. Setup + Foundational → kênh nói chuyện sẵn sàng.
2. US1 → MVP.
3. US2 → thay được "dán link là xong".
4. US3 → hàng đợi, lịch sử, sống sót khi đóng trình duyệt.
5. US4, US5, US6 → tiện lợi, cài đặt, AI.
6. Phase 9 → bộ cài 2.2.0 có tiện ích.

---

## Notes

- `[P]` = khác file và không phụ thuộc tác vụ chưa xong.
- Commit sau mỗi tác vụ hoặc nhóm logic, message tiếng Việt không dấu.
- Hai bản logic chọn luồng (C# `MediaSniffer.cs` và JS `sniffer.js`/`selection.js`): sửa một bên thì sửa bên kia và cập nhật `tests/extension/fixtures/urls.json`.
- Nếu spike R6 hoặc R9 cho kết quả trái với research, cập nhật `research.md` / `plan.md` trước khi làm tiếp phần liên quan.
