---
description: "Danh sách việc cho tính năng Gửi sang điện thoại (app + tiện ích)"
---

# Tasks: Chuyển video sang điện thoại (Android & iPhone) không cần Internet

**Input**: Tài liệu thiết kế trong `specs/002-offline-phone-transfer/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Spec không yêu cầu TDD.
- Test Node (`tests/extension/phone.test.mjs`) và `tools/phone-check.ps1` nằm trong task cài đặt vì chúng là cách kiểm chứng duy nhất mà quy ước repo cho phép (không có test project .NET).
- Kiểm thử tay theo [quickstart.md](quickstart.md).

**Organization**: Theo user story trong spec. **Phần tiện ích trình duyệt** nằm ở Phase 6 (US4: gửi file đã tải và Tải về điện thoại từ tiện ích) và Phase 9 (US7: mã QR link gốc). US2 chỉ gồm phía ứng dụng.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: làm song song được (khác file, không phụ thuộc việc chưa xong).
- **[Story]**: US1…US7 theo spec.md.

## Path Conventions

- App: `src/SimpleVidDownload/` (namespace `SimpleVidDownload`, exe `DCDownload.exe`).
- Tiện ích: `extension/` (ES modules thuần, không bundler).
- Test JS: `tests/extension/`. Script kiểm: `tools/`.
- Chú thích, chữ giao diện, script viết bằng **tiếng Việt**. Commit không dấu.

---

## Phase 1: Setup (hạ tầng chung)

**Purpose**: Đổi TFM, thêm dependency, chạy spike để chốt R6/R11 trước khi viết thật.

- [X] T001 Đổi `<TargetFramework>` thành `net10.0-windows10.0.19041.0`, thêm `<SupportedOSPlatformVersion>10.0.17763.0</SupportedOSPlatformVersion>`, thêm `PackageReference` **QRCoder** và **MediaDevices** (bản mới nhất ổn định), thêm `<EmbeddedResource Include="Assets\Phone\index.html" LogicalName="phone-index.html" />`, nâng `<Version>` lên `2.3.0` trong `src/SimpleVidDownload/SimpleVidDownload.csproj`; chạy `dotnet build src/SimpleVidDownload` cho sạch
- [X] T002 Spike R6 (Wi-Fi Direct legacy AP) và R11 (MediaDevices trên .NET 10): viết tạm lệnh ẩn `--spike-hotspot` / `--spike-mtp` trong `src/SimpleVidDownload/Program.cs`, chạy thử trên máy thật, ghi kết quả (SSID thực, IP của card Wi-Fi Direct, Android/iPhone vào được không, Wi-Fi cũ còn không, ghi được vào `Movies` không) vào mục "Kết quả spike" cuối `specs/002-offline-phone-transfer/research.md`; xoá lệnh spike sau khi ghi
- [X] T003 Đo kích thước: chạy `build-installer.ps1` trước/sau T001, ghi chênh lệch `DCDownload-Setup.exe` vào "Kết quả spike" trong `specs/002-offline-phone-transfer/research.md`; nếu > 12 MB thì đổi sang phương án dự phòng của R6 (interop COM tự khai báo) và ghi lại quyết định
- [X] T004 [P] Tạo file mẫu nhỏ bằng ffmpeg trong `tests/phone/fixtures/`: `h264-aac.mp4` (5 s, 320×240), `vp9-opus.webm` (5 s), `Tên có dấu – thử.mp4` (copy của h264-aac); thêm `tests/phone/fixtures/README.md` ghi lệnh ffmpeg đã dùng

---

## Phase 2: Foundational (điều kiện tiên quyết cho mọi story)

**Purpose**: Phiên gửi, máy chủ HTTP, QR, chọn mạng, cửa sổ gửi tối thiểu, chữ giao diện.

**⚠️ CRITICAL**: Chưa xong phase này thì chưa làm story nào.

- [X] T005 [P] Tạo `RangeSet` (gộp khoảng `[start, end)` chồng/kề nhau; `Add(long start, long endExclusive)`, `CoveredLength`, `Covers(long size)` = phủ trọn `[0, size)`) trong `src/SimpleVidDownload/Services/Phone/RangeSet.cs`
- [X] T006 [P] Tạo `QrImage.Create(string text)` → `DrawingImage` (QRCoder `QRCodeGenerator.CreateQrCode(text, ECCLevel.M)` → `ModuleMatrix`, vẽ từng ô đen thành `RectangleGeometry` trong một `GeometryGroup`, viền 4 ô trắng, không dùng `System.Drawing`) trong `src/SimpleVidDownload/Services/Phone/QrImage.cs`
- [X] T007 [P] Tạo `LanPicker` theo R5 trong `src/SimpleVidDownload/Services/Phone/LanPicker.cs`:
  - `List<LanChoice> Candidates()`: card `Up`, IPv4 riêng tư RFC 1918, bỏ `169.254.*`; bỏ `Loopback/Tunnel/Ppp` và tên hoặc mô tả chứa `Hyper-V, vEthernet, VMware, VirtualBox, TAP, WireGuard, Tailscale, ZeroTier, Npcap, Bluetooth`;
  - thứ tự: Wi-Fi Direct → Wi-Fi có gateway → Ethernet có gateway → còn lại;
  - `DisplayName` và `IsPublic` (`NetworkCategory == 0`) từ WMI `root\StandardCimv2:MSFT_NetConnectionProfile` theo `InterfaceIndex`;
  - record `LanChoice(InterfaceId, Address, DisplayName, Kind, IsPublic)` với `Kind` là `WifiDirect | Wifi | Ethernet | Other`.
- [X] T008 Tạo mô hình phiên trong `src/SimpleVidDownload/Services/Phone/PhoneSession.cs` theo data-model §1–3:
  - **`PhoneSession`**:
    - `Id` 12 hex; `Token` "128 bit base64url (22 ký tự)" từ `RandomNumberGenerator`;
    - `Items`, `Receivers`, `Network`, `Port`, `TempDir`, `Origin`, `LastActivity`;
    - `State`: `Opening | Sharing | Failed | Ended`;
    - sự kiện `Changed`.
  - **`PhoneItem`**:
    - `Id` `i1, i2…`; `Key`; `Name`; `Path`; `Size`;
    - `State`: `Preparing | Ready | Failed | Converting`;
    - `Progress`, `ErrorCode`, `Temp`, `Owner` (`App | Extension`), `Kept`, `IosOk`, `AndroidOk`, `Thumb`.
  - **`Receiver`**: `Ip`, `Label`, `Platform` (`Ios | Android | Other`), `Ranges` theo itemId, `SpeedBps` (trung bình trượt 3 s), `OpenConnections`, `LastSeen`.
  - **Hàm**:
    - `AddFile(path, name?, temp, owner, key?)` kiểm FR-024: tuyệt đối, `File.Exists`, không phải thư mục / reparse point, đuôi ∈ `mp4 m4v mov mkv webm mp3 m4a aac opus ogg wav flac ts 3gp`;
    - `AddPending(key, name, temp, owner)`, `SetReady(itemId|key, path)`, `SetFailed`, `SetProgress`, `Keep(itemId)`.
- [X] T009 Thêm quản lý bản tạm vào `src/SimpleVidDownload/Services/Phone/PhoneSession.cs`:
  - `EnsureTempDir()` tạo `%TEMP%\DCDownload\phone\<Id>\` kèm file `.lock` mở `FileShare.None` suốt phiên;
  - `static SweepStale()` chỉ xoá thư mục con của `%TEMP%\DCDownload\phone\` mà mở được `.lock` (hoặc không có `.lock`);
  - khi `End()`: xoá các mục `Temp && !Kept && Owner == App`, đóng và xoá `.lock` cùng thư mục.
- [X] T010 Tạo máy chủ HTTP theo [contracts/phone-http.md](contracts/phone-http.md) trong `src/SimpleVidDownload/Services/Phone/PhoneServer.cs`:
  - **Nghe**: `TcpListener` trên `0.0.0.0`, thử cổng 47821→47830.
  - **Giao thức**: keep-alive; chỉ `GET/HEAD` (khác → `405`); header > 16 KB → `431`; > 32 kết nối → `503 Retry-After: 2`; timeout rảnh 30 s.
  - **Tiền tố**: mọi route dưới `/t/<Token>/`, sai → `404` thân rỗng.
  - **Routes**: `""` (trang), `api/state`, `thumb/<id>.jpg`, `v/<id>`, `f/<id>/<tên>`.
  - **Range**: một khoảng `a-b` / `a-` / `-n` → `206` + `Content-Range`; nhiều khoảng → `200`; ngoài file → `416 Content-Range: bytes */size`; `If-Range` lệch `ETag` (`"<size>-<mtime ticks>"`) → `200`.
  - **Header chung**: `Accept-Ranges`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`; CSP cho trang HTML.
  - **Tải về**: `Content-Disposition: attachment; filename="<ascii>"; filename*=UTF-8''<pct>`. File mất → `410` + mục `Failed/FILE_GONE`.
  - **Gửi file**: `FileStream` `SequentialScan | Asynchronous`, bộ đệm 1 MB.
  - **Tiến độ**: chỉ route `f` cộng khoảng vào `Receiver.Ranges` (route `v` không tính).
  - **Nhận diện máy**: `Receiver.Label` / `Platform` suy từ User-Agent ("iPhone", "iPad", "Android").
  - **`Stop()`**: đóng listener và mọi socket ngay.
- [X] T011 Viết `api/state` trong `src/SimpleVidDownload/Services/Phone/PhoneServer.cs`: JSON đúng mẫu ở contracts/phone-http.md (`lang, pc, items[id,name,size,state,progress,thumb,iosOk,androidOk,errorCode], you{platform,received}`), **không** có đường dẫn, mã, SSID hay mật khẩu; tên máy tính lấy `Environment.MachineName`
- [X] T012 [P] Tạo trang điện thoại một file (HTML + CSS + JS, không tài nguyên ngoài) trong `src/SimpleVidDownload/Assets/Phone/index.html` theo "Trang HTML: hành vi bắt buộc" của contracts/phone-http.md:
  - **Dữ liệu**: đọc `window.DCD = {lang, text}` do máy chủ chèn; hỏi `api/state` mỗi 1,5 s; `404` hai lần → "Phiên gửi đã kết thúc" và dừng hỏi.
  - **Trạng thái mục**: `preparing` / `converting` → thanh tiến độ; `ready` → nút `<a download>` trỏ `f/<id>/<tên encode>`; `failed` → dòng lỗi.
  - **Xem thử**: chạm ảnh thu nhỏ → `<video controls playsinline preload="none" src="v/<id>">`.
  - **Tải tất cả**: hiện khi ≥ 2 mục `ready`, kích hoạt lần lượt, cách nhau 1,5 s.
  - **Đã tải**: "✓ Đã tải" khi `you.received[id] == 1`.
  - **iOS**: hộp hướng dẫn Lưu vào Ảnh; cảnh báo theo `iosOk` / `androidOk` khớp `you.platform`.
  - **Giao diện**: tối/sáng theo `prefers-color-scheme`, chữ to, nút ≥ 44 px.
- [X] T013 Máy chủ phục vụ trang trong `src/SimpleVidDownload/Services/Phone/PhoneServer.cs`: đọc resource `phone-index.html`, chèn `<script>window.DCD={lang,text}</script>` với `text` = mọi khoá `ph*` từ `Loc` theo ngôn ngữ hiện tại (JSON-encode an toàn, escape `</`)
- [X] T014 [P] Thêm khoá chữ vào `src/SimpleVidDownload/Services/Loc.cs` (đủ `[vi, en]`):
  - `snd*` cho cửa sổ gửi: tiêu đề, hướng dẫn quét, mạng, đổi mạng, đang nhận, đã nhận đủ, đóng, giữ lại, chuyển định dạng, cảnh báo mạng Công cộng, tường lửa, gợi ý khi điện thoại không vào được;
  - `ph*` cho trang điện thoại: tải về, tải tất cả, xem thử, đang chuẩn bị, đã tải, phiên kết thúc, hướng dẫn iOS, cảnh báo không phát được, mã lỗi;
  - `hs*` cho Wi-Fi tạm: `hsNoWifi, hsNotSupported, hsRadioOff, hsFailed`, bước 1/bước 2, giữ kết nối;
  - `usb*` cho cáp;
  - `sendToPhone` = "📱 Gửi sang điện thoại", `downloadToPhone` = "📱 Tải về điện thoại".
- [X] T015 Tạo `PhoneHub` trong `src/SimpleVidDownload/Services/Phone/PhoneHub.cs`:
  - `Open(...)` → `PhoneSession` + mở `SendWindow`;
  - luồng STA `PhoneUi` dùng chung (`Dispatcher.Run()`) khi chạy trong agent; trong app thì dùng `Application.Current.Dispatcher`;
  - `ActiveSessions`, `HasOpenSessions`;
  - chống ngủ R9: `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` trên luồng UI khi có `Receiver.OpenConnections > 0`, xoá khi hết;
  - log `logs\phone.log` (số mục, dung lượng, số máy nhận, lỗi; **không** mã / SSID / mật khẩu).
- [X] T016 Tạo `SendWindow` tối thiểu trong `src/SimpleVidDownload/SendWindow.xaml` + `src/SimpleVidDownload/SendWindow.xaml.cs`:
  - tự gộp `Theme.xaml` của app vào `Resources` (chạy được không cần `App`);
  - **Nội dung**: mã QR lớn (`QrImage`), URL dạng chữ, ô chọn mạng theo `DisplayName` (đổi mạng = đổi QR), danh sách mục (tên, dung lượng, trạng thái, tiến độ), danh sách điện thoại đang nhận (nhãn, %, tốc độ, "Đã nhận đủ");
  - `ApplyTexts()` dùng `Loc.T`;
  - đóng cửa sổ → `session.End()` + `server.Stop()`;
  - `Topmost` khi mới mở rồi tắt sau khi `Activated`.
- [X] T017 Thêm chế độ `--send <file…>` (và `--print-url` chỉ trong `#if DEBUG`, in URL ra stdout) vào `src/SimpleVidDownload/Program.cs`: chạy `App` nhưng chỉ mở `SendWindow` qua `PhoneHub`, thoát khi đóng cửa sổ; gọi `PhoneSession.SweepStale()` khi khởi động app thường và `--send`
- [X] T018 [P] Tạo `tools/phone-check.ps1` theo quickstart A:
  - chạy bản Debug với `--send <File> --print-url`;
  - kiểm bằng `curl.exe`: trang `200`; `HEAD` có `Accept-Ranges: bytes`; `Range: bytes=0-99` → `206` + `Content-Range`; Range ngoài file → `416`; sai mã → `404`; `Content-Disposition` có `filename*=UTF-8''`; tải trọn → SHA-256 khớp;
  - đóng tiến trình, URL cũ lỗi trong ≤ 2 s;
  - in `PASS` / `FAIL` từng dòng, exit code ≠ 0 khi có `FAIL`.

**Checkpoint**: `dotnet build` sạch; `tools/phone-check.ps1` toàn `PASS`.

---

## Phase 3: User Story 1 - Quét mã QR lấy video đã tải qua Wi-Fi (Priority: P1) 🎯 MVP

**Goal**: Tải xong → bấm 📱 Gửi sang điện thoại → điện thoại Android/iPhone quét QR, xem thử, tải về qua Wi-Fi chung không cần Internet.

**Independent Test**: Quickstart **B**. Router rút Internet; Android và iPhone nhận file đúng dung lượng; đóng cửa sổ → trang báo phiên kết thúc.

- [X] T019 [US1] Thêm nút `BtnSendPhone` ("📱 Gửi sang điện thoại", `Loc.T("sendToPhone")`) cạnh `BtnOpenVideo` trong `src/SimpleVidDownload/MainWindow.xaml`; trong `src/SimpleVidDownload/MainWindow.xaml.cs`: bật/tắt cùng lúc với `BtnOpenVideo` (theo `_lastSavedPath`), click → `PhoneHub.Open` với file `_lastSavedPath` (file mất → `msgFileGone`), cập nhật trong `ApplyTexts()`
- [X] T020 [US1] Tạo ảnh thu nhỏ trong `src/SimpleVidDownload/Services/Phone/MediaCompat.cs`: `MakeThumbAsync(item, dir)` chạy `ffmpeg -ss <10% thời lượng> -i <file> -frames:v 1 -vf scale=480:-2 <dir>\<itemId>.jpg` (thời lượng lấy từ ffprobe); gọi khi mục chuyển `Ready` trong `src/SimpleVidDownload/Services/Phone/PhoneSession.cs`
- [X] T021 [US1] Theo dõi điện thoại nhận trong `src/SimpleVidDownload/SendWindow.xaml.cs`: làm mới danh sách mỗi 500 ms từ `session.Receivers` (nhãn kèm IP, % = `RangeSet.CoveredLength / Size`, tốc độ, "Đã nhận đủ" khi `Covers(Size)`); dòng trạng thái "Đã gửi xong" khi mọi mục `Ready` đã được ít nhất một máy nhận đủ
- [X] T022 [US1] Tự dừng FR-011 trong `src/SimpleVidDownload/Services/Phone/PhoneHub.cs`: hẹn giờ 30 s; phiên `Sharing` mà không có kết nối mở, không có mục `Preparing` / `Converting`, `LastActivity` ≥ 15 phút → `End()` và đóng cửa sổ
- [X] T023 [US1] Hướng dẫn khi điện thoại không vào được (FR-014) trong `src/SimpleVidDownload/SendWindow.xaml.cs`: 20 s sau khi mở mà `Receivers` rỗng → hiện khối gợi ý (tường lửa, mạng Công cộng, Wi-Fi cách ly thiết bị, dùng Phát Wi-Fi / hotspot điện thoại / cáp USB) bằng các khoá `snd*`; `LanChoice.IsPublic` → dải cảnh báo mạng Công cộng ngay từ đầu

**Checkpoint**: MVP. Quickstart A + B pass trên Android và iPhone.

---

## Phase 4: User Story 2 - Tải thẳng về điện thoại, không giữ file trên máy (Priority: P1)

**Goal**: Trong ứng dụng, bấm 📱 Tải về điện thoại → mã QR hiện ngay, điện thoại chờ máy tính tải xong, nhận xong thì bản tạm tự xoá. Có **Giữ lại trên máy tính**.

**Independent Test**: Quickstart **C** (ứng dụng, link YouTube 1080p).

- [X] T024 [P] [US2] Thêm tham số `bool forPhone = false` vào `YtDlpRunner.BuildDownloadArgs` trong `src/SimpleVidDownload/Services/YtDlpRunner.cs`: khi `true` gọi `Video(maxHeight, "avc1")` cho mọi mức chất lượng 0–4 và `-S` thêm `,acodec:m4a` (R10, FR-030); mức 5 (MP3) giữ nguyên
- [X] T025 [US2] Thêm `public bool ForPhone { get; init; }` vào `PipelineRequest` và truyền `forPhone: req.ForPhone` vào `BuildDownloadArgs` trong `src/SimpleVidDownload/Services/Jobs/DownloadPipeline.cs`
- [X] T026 [US2] Thêm nút `BtnDownloadPhone` ("📱 Tải về điện thoại") cạnh nút TẢI XUỐNG trong `src/SimpleVidDownload/MainWindow.xaml`; trong `src/SimpleVidDownload/MainWindow.xaml.cs`:
  - click → mở phiên qua `PhoneHub` với mục `AddPending(key, tiêu đề tạm, temp: true, owner: App)`;
  - chạy cùng luồng tải của `BtnDownload_Click` nhưng `Folder = session.EnsureTempDir()`, `ForPhone = true`;
  - nối `Progress` của pipeline → `SetProgress`;
  - xong → `SetReady(key, r.OutputPath)` (đổi `Name` theo tên file thật); lỗi / huỷ → `SetFailed(key, mã)`.
- [X] T027 [US2] Nút **Giữ lại trên máy tính** cho mục `Temp` trong `src/SimpleVidDownload/SendWindow.xaml.cs`: `File.Move` sang thư mục tải (`Settings.Folder` hoặc `Settings.DefaultFolder`) qua `DownloadPipeline.UniquePath`, đặt `Kept = true`, cập nhật `Path`; báo đã giữ
- [X] T028 [US2] Gọi `PhoneSession.SweepStale()` khi agent khởi động (cạnh `CookieFile.DeleteAll()`) trong `src/SimpleVidDownload/Services/Companion/AgentServer.cs` (FR-029)

**Checkpoint**: Quickstart C pass; `%TEMP%\DCDownload\phone\` sạch sau khi đóng.

---

## Phase 5: User Story 3 - Máy tính tự phát Wi-Fi (Priority: P2)

**Goal**: Không có mạng chung → bấm Phát Wi-Fi từ máy tính → QR bước 1 (vào mạng) + QR bước 2 (tải).

**Independent Test**: Quickstart **D**.

- [X] T029 [US3] Tạo `Hotspot` trong `src/SimpleVidDownload/Services/Phone/Hotspot.cs` theo R6 và kết quả spike T002:
  - **Khởi động**: `WiFiDirectAdvertisementPublisher` với `IsAutonomousGroupOwnerEnabled = true`, `LegacySettings.IsEnabled = true`, `Ssid = "DCDownload-XXXX"`, `Passphrase` "12 ký tự ngẫu nhiên" (bỏ ký tự dễ nhầm) qua `PasswordCredential`.
  - **Trạng thái**: `Unavailable(lý do) | Starting | On | Failed(lý do) | Off`. Lý do ∈ `hsNoWifi | hsNotSupported | hsRadioOff | hsFailed`.
  - **Chờ IP**: tối đa 10 s cho card Wi-Fi Direct có IPv4.
  - **QR Wi-Fi**: `WifiQr` = `WIFI:T:WPA;S:<ssid>;P:<pass>;;`, escape `\ ; , : "`.
  - **Tắt**: `Stop()`.
  - **Riêng tư**: không ghi SSID hay mật khẩu vào log.
- [X] T030 [US3] Thêm khối "Phát Wi-Fi từ máy tính" vào `src/SimpleVidDownload/SendWindow.xaml` + `.xaml.cs`:
  - **Nút**: mờ kèm lý do khi `Unavailable` (dò ngay khi mở cửa sổ: không có card Wi-Fi → `hsNoWifi`).
  - **Khi `On`**: hiện QR bước 1 (Wi-Fi) + tên mạng, mật khẩu dạng chữ, và QR bước 2 (trang tải, `LanPicker` chọn card `WifiDirect`). Đánh số bước 1, 2. Kèm dòng "Nếu điện thoại hỏi, chọn Giữ kết nối".
  - **Khi máy không phát được**: hướng dẫn dùng hotspot điện thoại (FR-018).
  - **Đóng phiên**: `Hotspot.Stop()` (FR-017).

**Checkpoint**: Quickstart D pass trên Android và iPhone; Wi-Fi cũ của máy tính còn.

---

## Phase 6: User Story 4 - Gửi từ tiện ích trình duyệt (Priority: P2) — **phần extension**

**Goal**:
- Tiện ích có nút **📱 Gửi sang điện thoại** (tác vụ đã xong) và **📱 Tải về điện thoại** (popup).
- Ứng dụng mở cửa sổ gửi. Tiện ích tự tải rồi giao file. Hết phiên thì tiện ích tự xoá bản tạm.
- Không có ứng dụng → nút tải ứng dụng.

**Independent Test**: Quickstart **E1–E4**.

### Hợp đồng (sửa doc trước code, theo CLAUDE.md)

- [X] T031 [US4] Gộp [contracts/native-messaging-phone.md](contracts/native-messaging-phone.md) vào `specs/001-chrome-video-extension/contracts/native-messaging.md`: `hello.features`, `phone.send`, `phone.open`, `phone.item`, `job.create.toPhone`, `JobSnapshot.phoneSessionId`, sự kiện `phone.ended`, mã lỗi `APP_OUTDATED, PHONE_NEEDS_APP, SESSION_GONE, UNSUPPORTED_FORMAT`, dòng lệnh `--send`
- [X] T032 [P] [US4] Gộp [contracts/extension-internal-phone.md](contracts/extension-internal-phone.md) vào `specs/001-chrome-video-extension/contracts/extension-internal.md`: `download.stream.toPhone`, `phone.send`, `phone.link`, `StreamView.phoneLink`, việc mới của service worker, popup, trang tác vụ, `shared/phone.js`

### Phía ứng dụng (agent)

- [X] T033 [US4] Thêm `APP_OUTDATED`, `SESSION_GONE`, `UNSUPPORTED_FORMAT` vào `ErrorCodes` trong `src/SimpleVidDownload/Services/Companion/Protocol.cs`
- [X] T034 [US4] Thêm vào `src/SimpleVidDownload/Services/Companion/AgentServer.cs`:
  - `hello` trả thêm `features = new[] { "phone" }`;
  - route `phone.send`: mở phiên mới hoặc thêm vào phiên đang mở của agent; kiểm FR-024 từng mục, bỏ mục sai, sai hết → lỗi `FILE_GONE` / `UNSUPPORTED_FORMAT`; trả `{ sessionId }`, **không** URL / mã;
  - route `phone.open`: `temp`, `items[key,name]` → mục `Preparing`, `Owner = Extension`;
  - route `phone.item`: `preparing + progress` | `ready + path` | `failed + errorCode`; phiên đã đóng → `SESSION_GONE`;
  - `IdleWatchAsync` coi `PhoneHub.HasOpenSessions` là bận.
- [X] T035 [US4] Phát sự kiện `phone.ended { sessionId, kept: [key], received: [key] }` cho mọi host khi phiên do agent mở kết thúc, trong `src/SimpleVidDownload/Services/Companion/AgentServer.cs` (đăng ký `PhoneHub` → `Broadcast(WithType("phone.ended", …))`)
- [X] T036 [US4] Hỗ trợ `toPhone` cho tác vụ YouTube của tiện ích:
  - `src/SimpleVidDownload/Services/Jobs/JobRequest.cs`: thêm `bool ToPhone` vào `JobRequest`, `string? PhoneSessionId` vào `JobSnapshot`;
  - `src/SimpleVidDownload/Services/Jobs/JobQueue.cs`: job `ToPhone` mở phiên qua `PhoneHub` khi chạy, mục `Preparing` (`Temp = true`, `Owner = App`, `Key = jobId`); tải vào `session.EnsureTempDir()` với `ForPhone = true`; nối tiến độ; xong → `SetReady`. Nếu người dùng bấm Giữ lại thì file chuyển sang `Folder` của job và `outputPath` của snapshot đổi theo (đăng ký lại `outputs.json`).

### Phía tiện ích

- [X] T037 [P] [US4] Thêm vào `ErrorCode` trong `extension/shared/protocol.js`: `APP_OUTDATED`, `PHONE_NEEDS_APP`, `SESSION_GONE`, `PHONE_LINK_NA`; thêm `APP_OUTDATED`, `PHONE_NEEDS_APP` vào `NEEDS_APP_CODES`; ánh xạ `ERROR_TEXT_KEY` (`errAppOutdated`, `errPhoneNeedsApp`, `errPhoneSessionGone`, `errPhoneLinkNa`)
- [X] T038 [P] [US4] Thêm khoá vi + en vào `extension/shared/loc.js`: `downloadToPhone`, `sendToPhone`, `openOnPhone`, `phoneNeedsAppBox`, `phoneSending`, `phoneSentDeleted`, `phoneKept`, `errAppOutdated`, `errPhoneNeedsApp`, `errPhoneSessionGone`, `errPhoneLinkNa`, `phNaSplit`, `phNaStream`, `phNaInline`, `phNaAd`, `phNaYoutube`, `phNaLong`, `phNaAuth`, `phoneQrNote`, `back` (nếu chưa có); không trùng khoá đã copy từ `Loc.cs`
- [X] T039 [US4] Mở rộng `extension/background/app-bridge.js`:
  - lưu `features` từ phản hồi `hello`; thêm `hasFeature(name)`;
  - `setPhoneEndedSink(fn)`, chuyển sự kiện `type === "phone.ended"` vào sink;
  - cập nhật chú thích đầu file: cầu nối giờ dùng cho YouTube **và** Gửi sang điện thoại.
- [X] T040 [US4] Thêm `sendToPhone(jobId)` vào `extension/background/jobs.js`:
  - tác vụ `engine: "app"` → `outputPath`;
  - tác vụ trình duyệt → `chrome.downloads.search({ id: downloadId })`, phải có `state === "complete" && exists`, nếu không thì `FILE_GONE`;
  - `app.connect()` lỗi → `PHONE_NEEDS_APP`; thiếu `hasFeature("phone")` → `APP_OUTDATED`;
  - gửi `app.request("phone.send", { items: [{ path, name }] })`.
- [X] T041 [US4] Hỗ trợ `toPhone` khi tạo tác vụ trong `extension/background/jobs.js`:
  - **Kiểm ứng dụng**: `app.connect()` + `hasFeature("phone")`, lỗi → `PHONE_NEEDS_APP` / `APP_OUTDATED`.
  - **YouTube**: `createYoutubeJob` thêm `toPhone: true` vào `job.create`.
  - **Luồng khác**: `phone.open { temp: true, items: [{ key: jobId, name: title }] }` → lưu `meta.phone = { sessionId, temp: true }`, rồi tải như thường.
  - **Đồng bộ trạng thái**: tiến độ → `phone.item preparing` (≤ 1 lần/giây/mục); `done` → `phone.item ready` + `path` (`chrome.downloads.search` theo `downloadId`); `failed` / `cancelled` → `phone.item failed`; lỗi `SESSION_GONE` thì ngừng gửi.
  - **Giữ cổng**: `busy()` trả `true` khi còn tác vụ có `meta.phone` chưa nhận `phone.ended`.
- [X] T042 [US4] Xử lý `phone.ended` và dọn bản tạm:
  - trong `extension/background/jobs.js`: với tác vụ hoặc mục lịch sử cùng `sessionId`, `temp` và không thuộc `kept` → `chrome.downloads.removeFile(downloadId)` (bỏ qua lỗi) + `chrome.downloads.erase({ id })` + lịch sử `phoneTemp: true`; thuộc `kept` → `phoneKept: true`; phát `ui.changed { scope: "jobs" }`;
  - khi `init()`: quét lịch sử `phoneTemp && !phoneKept` còn file (`downloads.search` → `exists`) mà không thuộc tác vụ sống → dọn như trên;
  - trong `extension/background/history.js`: thêm `phoneTemp`, `phoneKept`, `phoneSessionId` vào `HistoryEntry`.
- [X] T043 [US4] Thêm route `phone.send { jobId }` và `download.stream` nhận `toPhone` trong `extension/background/service-worker.js`; lỗi trả `{ error: code }` như các route khác
- [X] T044 [US4] Thêm nút **📱 Tải về điện thoại** trong popup:
  - `extension/popup/popup.html` + `extension/popup/popup.js` + `extension/popup/popup.css`: nút cạnh **Tải xuống** → `download.stream { …, toPhone: true }`; lỗi thuộc `NEEDS_APP_CODES` → hộp `phoneNeedsAppBox` + nút **Tải ứng dụng** (`INSTALLER_URL`);
  - mọi chữ qua `t()` / `data-t`.
- [X] T045 [US4] Trong `extension/jobs/jobs.js`: tác vụ `done` có nút **📱 Gửi sang điện thoại** cạnh `openVideo` / `jobReveal` → `phone.send { jobId }` (lỗi thuộc `NEEDS_APP_CODES` → nút tải ứng dụng như `shared/job-view.js`); tác vụ có `meta.phone` hiện nhãn 📱 + `phoneSending`, sau `phone.ended` hiện `phoneSentDeleted` hoặc `phoneKept`
- [X] T046 [US4] Nâng `"version"` lên `2.2.0` trong `extension/manifest.json`

**Checkpoint**: `npm test` pass; quickstart E1–E4 pass; agent.log và storage không chứa mã / SSID / cookie.

---

## Phase 7: User Story 5 - Gửi nhiều video một lần (Priority: P3)

**Goal**: Nhiều mục trong một phiên, Tải tất cả, kéo-thả từ Explorer, playlist.

**Independent Test**: Gửi 5 video, điện thoại "Tải tất cả" nhận đủ 5.

- [X] T047 [US5] Nhận kéo-thả file vào `src/SimpleVidDownload/SendWindow.xaml` (`AllowDrop`) + `.xaml.cs`: mỗi file qua `session.AddFile(path, temp: false, owner: App)`, file không hợp lệ thì báo tên file bị bỏ qua; thêm nút "Thêm video…" mở `OpenFileDialog` (Multiselect, lọc đuôi media)
- [X] T048 [US5] Khi tải playlist ở chế độ Tải về điện thoại trong `src/SimpleVidDownload/MainWindow.xaml.cs`: mỗi video xong của playlist thêm một mục `Ready` vào phiên (quét file mới trong `TempDir` sau mỗi lần pipeline báo xong một mục, hoặc dùng `OutputPath` từng mục nếu pipeline cung cấp)
- [X] T049 [US5] Hiện tổng số mục và tổng dung lượng ở đầu danh sách trong `src/SimpleVidDownload/Assets/Phone/index.html` và `src/SimpleVidDownload/SendWindow.xaml.cs`

---

## Phase 8: User Story 6 - Cáp USB, chép vào Android (Priority: P3)

**Goal**: Android cắm cáp hiện trong cửa sổ gửi, chép vào `Movies/DCDownload`, có tiến độ, huỷ được.

**Independent Test**: Quickstart **F**.

- [X] T050 [US6] Tạo `UsbPhone` trong `src/SimpleVidDownload/Services/Phone/UsbPhone.cs` (MediaDevices, theo R11 và spike T002):
  - **Liệt kê**: `List()` trả `{ Id, FriendlyName, IsApple, Locked }`; `Locked` = thiết bị có nhưng không có Storage; `IsApple` = `Manufacturer` chứa "Apple".
  - **Chép**: `CopyAsync(deviceId, path, IProgress<double>, CancellationToken)`:
    - đích: kho đầu tiên → `Movies\DCDownload\` (tạo nếu thiếu);
    - kiểm dung lượng trống, thiếu thì báo thiếu bao nhiêu;
    - trùng tên thêm ` (1)`, ` (2)`…;
    - bọc stream để báo tiến độ;
    - huỷ hoặc lỗi → xoá file dở nếu thiết bị còn.
- [X] T051 [US6] Thêm mục "Qua cáp USB" vào `src/SimpleVidDownload/SendWindow.xaml` + `.xaml.cs`:
  - hỏi `UsbPhone.List()` mỗi 2 s khi cửa sổ mở;
  - **Không có máy**: luôn hiện dòng gợi ý "Kéo thanh thông báo → chọn Truyền tệp".
  - **Máy `Locked`**: hiện "Mở khoá điện thoại".
  - **iPhone (`IsApple`)**: "iPhone dùng mã QR".
  - **Android**: nút **Chép vào điện thoại** cho mục đang chọn, thanh tiến độ, nút huỷ, lỗi rõ ràng khi rút cáp (`usb*`).

---

## Phase 9: User Story 7 - Mã QR chứa link gốc (Priority: P3) — **phần extension**

**Goal**: Không có ứng dụng, luồng là MP4 công khai → popup hiện QR link gốc để điện thoại có Internet tự tải.

**Independent Test**: Quickstart **E5**.

- [X] T052 [P] [US7] Vendor **qrcode-generator** (Kazuhiko Arase, MIT): lấy `qrcode.js` từ gói npm `qrcode-generator` (tải tarball bằng `npm pack qrcode-generator`, đọc lại toàn bộ file trước khi chép) vào `extension/vendor/qrcode.js` (global `qrcode`), giấy phép vào `extension/vendor/qrcode-LICENSE.txt`, ghi phiên bản ở dòng đầu file
- [X] T053 [US7] Tạo `extension/shared/phone.js` (thuần):
  - `phoneLinkCheck(stream)` theo FR-031: `kind === "MP4"` (không thì `phNaStream`), không `hasPairedAudio` (`phNaSplit`), không `inline` (`phNaInline`), không `ad` (`phNaAd`), host không phải `googlevideo.com` / `youtube.com` (`phNaYoutube`), URL `http(s)` dài ≤ 1800 ký tự (`phNaLong`);
  - `qrSvg(text, { size = 220, margin = 4 })` dùng `globalThis.qrcode` (type 0, mức M), trả chuỗi `<svg>` vẽ ô đen bằng một `<path>`.
- [X] T054 [P] [US7] Tạo `tests/extension/phone.test.mjs`: test đủ các nhánh của `phoneLinkCheck`; `qrSvg` nạp `extension/vendor/qrcode.js` vào `globalThis` (đọc file + `vm.runInThisContext`) rồi kiểm trả `<svg` có `viewBox` vuông và cùng input cho cùng output
- [X] T055 [US7] Trong `extension/background/tab-state.js` `view()`: mỗi `StreamView` thêm `phoneLink: phoneLinkCheck({...s, hasPairedAudio})`
- [X] T056 [US7] Thêm route `phone.link { tabId, streamId }` trong `extension/background/service-worker.js`: `phoneLinkCheck` → nếu ok thì dò 16 byte **không Referer** (xuất `probe` từ `extension/background/direct-download.js`, 401/403 → `phNaAuth`) → trả `{ url }` hoặc `{ error: "PHONE_LINK_NA", why }`; không lưu `url` vào đâu
- [X] T057 [US7] Popup trong `extension/popup/popup.html` + `popup.js` + `popup.css`:
  - nạp `../vendor/qrcode.js`;
  - link "Mở trên điện thoại (cần Internet) ›" dưới hàng nút, mờ kèm tooltip `t(why)` khi `phoneLink.ok === false`;
  - bấm → `phone.link` → khung QR (`qrSvg(url)`, cạnh khoảng 220 px), chú thích `phoneQrNote`, nút **Quay lại**;
  - trong hộp `phoneNeedsAppBox` (T044) cũng có nút này khi `phoneLink.ok`.

---

## Phase 10: Định dạng phát được (FR-022, chung US1/US2) & Polish

**Purpose**: Kiểm và chuyển định dạng, cài tường lửa, tài liệu, phiên bản, kiểm toàn bộ.

- [X] T058 Thêm `ProbeAsync(path)` vào `src/SimpleVidDownload/Services/Phone/MediaCompat.cs`, chạy `ffprobe -v error -show_entries format=format_name:stream=codec_type,codec_name -of json`:
  - `IosOk` = container mp4/mov/m4v, hình `h264`/`hevc`, tiếng `aac`/`mp3`/`alac`/`ac3`/`eac3` hoặc không có tiếng;
  - `AndroidOk` = hình `h264`/`hevc`/`vp8`/`vp9`/`av1`, tiếng `aac`/`mp3`/`opus`/`vorbis`/`flac`, container mp4/webm/mkv/3gp.

  Gọi khi mục `Ready` (cạnh T020).
- [X] T059 Thêm `ConvertAsync(item, IProgress<double>, ct)` vào `src/SimpleVidDownload/Services/Phone/MediaCompat.cs`:
  - hình đạt mà tiếng chưa → `-c:v copy -c:a aac -b:a 192k`;
  - còn lại → `-c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -c:a aac -b:a 192k`;
  - luôn `-movflags +faststart`;
  - ra `<tên> (điện thoại).mp4` cạnh file gốc (hoặc trong `TempDir` nếu mục `Temp`) qua `UniquePath`;
  - tiến độ từ `-progress pipe:1`.

  Trong `src/SimpleVidDownload/SendWindow.xaml.cs`: mục `IosOk == false` hiện cảnh báo + nút **Chuyển sang định dạng phổ thông**. Mục mới vào trạng thái `Converting` rồi `Ready`; lỗi thì giữ mục cũ và báo.
- [X] T060 Tạo `FirewallRule` trong `src/SimpleVidDownload/Services/Phone/FirewallRule.cs` (R4):
  - `Check(exePath)`: đọc COM `HNetCfg.FwPolicy2` qua `dynamic`, trả `Ok | Missing | Blocked`;
  - `FixAsync(exePath)`: `ShellExecute runas` `cmd /c netsh advfirewall firewall delete rule name=all dir=in program="<exe>" & netsh advfirewall firewall add rule name="DCDownload - Gửi sang điện thoại" dir=in action=allow program="<exe>" protocol=TCP localport=47821-47830 remoteip=localsubnet profile=any`; người dùng huỷ UAC → báo, không lỗi.

  Trong `src/SimpleVidDownload/SendWindow.xaml.cs`: dải cảnh báo + nút **Cho phép trong tường lửa** khi `!= Ok`.
- [X] T061 [P] Cập nhật `CLAUDE.md`:
  - mục "Gửi sang điện thoại (`Services/Phone/`)": máy chủ LAN tự viết vì sao, dải cổng 47821–47830 + luật tường lửa, mã bí mật, Wi-Fi Direct legacy AP, MTP, bản tạm và `.lock`;
  - app không xoá file của tiện ích;
  - `--send`, `tools/phone-check.ps1`, TFM mới;
  - phần tiện ích: `shared/phone.js`, `vendor/qrcode.js`, lệnh `phone.*` trên `app-bridge.js` (cầu nối giờ không chỉ cho YouTube).
- [X] T062 [P] Nâng phiên bản bộ cài trong `src/Installer/DCDownloadSetup.csproj` và hằng `Version` trong `src/Installer/Installer.cs` (khớp nhau)
- [X] T063 Kiểm riêng tư FR-025 / FR-035: grep code mới bảo đảm không ghi `Token`, `Passphrase`, `Ssid`, cookie hay header vào log, `jobs.json`, `outputs.json`, `chrome.storage.local`; xem lại `logs\phone.log` sau quickstart
- [ ] T064 Chạy `npm test`, `dotnet build src/SimpleVidDownload`, `tools/phone-check.ps1`, `build-installer.ps1`; chạy quickstart A–G trên một máy Android và một iPhone; ghi kết quả vào `specs/002-offline-phone-transfer/checklists/requirements.md` (mục Notes)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: T001 trước mọi việc C#. T002 và T003 quyết định cách cài T029 (Hotspot) và T050 (USB).
- **Foundational (Phase 2)**: sau T001. Chặn mọi story.
- **US1 (Phase 3)**: sau Phase 2. Đây là MVP.
- **US2 (Phase 4)**: sau Phase 2 (dùng `SendWindow` / `PhoneHub`). Không cần US1.
- **US3 (Phase 5)**: sau Phase 2 và T002.
- **US4 (Phase 6)**: sau Phase 2. T036 dùng T024–T025 (US2). Phần tiện ích T037–T046 chỉ cần T031–T035 xong (hợp đồng + routes).
- **US5 (Phase 7)**: sau US1 (T048 sau US2).
- **US6 (Phase 8)**: sau Phase 2 và T002.
- **US7 (Phase 9)**: **không cần ứng dụng**, chỉ cần T037–T038 (mã lỗi, loc). Có thể làm song song với mọi phase C#.
- **Phase 10**: T058–T060 sau US1. T061–T064 làm cuối.

### Trong mỗi story

Hợp đồng doc → mô hình / service C# → UI → tích hợp tiện ích. Mỗi checkpoint chạy quickstart tương ứng.

### Parallel Opportunities

- Phase 1: T004 song song với T002–T003.
- Phase 2: T005, T006, T007, T012, T014, T018 cùng lúc (khác file). T008 → T009 → T010 → T011 → T013 tuần tự (cùng chuỗi phụ thuộc). T015 → T016 → T017.
- US4: T031 ∥ T032; T037 ∥ T038 (khác file JS) trong lúc làm T033–T036 phía C#.
- US7: T052 ∥ T054 sau khi có T053; cả phase song song với Phase 3–8.

---

## Parallel Example: User Story 4

```bash
# Hợp đồng cùng lúc:
Task: "Gộp native-messaging-phone.md vào specs/001-chrome-video-extension/contracts/native-messaging.md"
Task: "Gộp extension-internal-phone.md vào specs/001-chrome-video-extension/contracts/extension-internal.md"

# Hằng số và chữ tiện ích cùng lúc với phần agent C#:
Task: "Mã lỗi mới trong extension/shared/protocol.js"
Task: "Khoá loc mới trong extension/shared/loc.js"
Task: "Routes phone.* trong src/SimpleVidDownload/Services/Companion/AgentServer.cs"
```

## Parallel Example: Foundational

```bash
Task: "RangeSet trong src/SimpleVidDownload/Services/Phone/RangeSet.cs"
Task: "QrImage trong src/SimpleVidDownload/Services/Phone/QrImage.cs"
Task: "LanPicker trong src/SimpleVidDownload/Services/Phone/LanPicker.cs"
Task: "Trang điện thoại src/SimpleVidDownload/Assets/Phone/index.html"
Task: "Khoá Loc snd*/ph*/hs*/usb* trong src/SimpleVidDownload/Services/Loc.cs"
Task: "tools/phone-check.ps1"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Phase 1 (T001; spike T002–T003 có thể làm song song với Phase 2 vì chỉ ảnh hưởng US3/US6).
2. Phase 2 → `tools/phone-check.ps1` PASS.
3. Phase 3 (US1) → quickstart B trên Android + iPhone.
4. **Dừng, kiểm, demo**: đã gửi được video sang mọi điện thoại không cần Internet.

### Incremental Delivery

1. MVP (US1).
2. US2: Tải về điện thoại trong ứng dụng.
3. US4: tiện ích gửi + tải về điện thoại; US7 có thể đi cùng (chỉ JS).
4. US3: Wi-Fi tạm.
5. FR-022 + tường lửa (Phase 10 phần đầu).
6. US5, US6.
7. Polish, nâng phiên bản, build bộ cài, quickstart A–G.

---

## Notes

- [P] = khác file, không phụ thuộc việc chưa xong.
- Commit sau mỗi nhóm việc, tiêu đề tiếng Việt không dấu (ví dụ `Gui video sang dien thoai qua ma QR`).
- Không tạo test project .NET. Kiểm C# bằng `dotnet build` + `tools/phone-check.ps1` + quickstart.
- Đọc toàn bộ file vendor (`qrcode.js`) trước khi chép vào repo.
- Đừng sửa `src/Installer/Theme.xaml` (bản sinh ra). `SendWindow` gộp `Theme.xaml` của app.
