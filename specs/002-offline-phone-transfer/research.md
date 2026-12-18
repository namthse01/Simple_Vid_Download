# Research: Chuyển video sang điện thoại (Android & iPhone) không cần Internet

Phase 0 của [plan.md](plan.md). Mỗi mục: **Quyết định**, **Lý do**, **Phương án đã cân nhắc**. Mục nào ghi "⚠ kiểm bằng spike" thì phải chạy thử trên máy thật ở task đầu tiên. Nếu kết quả khác, chuyển sang phương án dự phòng đã ghi.

---

## R1. Đường truyền chính: máy chủ HTTP cục bộ + trang web cho điện thoại

**Quyết định**: Ứng dụng mở một máy chủ HTTP/1.1 nhỏ trên mạng cục bộ, chỉ trong lúc cửa sổ gửi đang mở. Điện thoại quét mã QR chứa `http://<IP LAN>:<cổng>/t/<mã bí mật>/` và mở trang bằng trình duyệt có sẵn. Trang liệt kê video, cho xem thử và tải về.

**Lý do**:
- Chỉ cần camera và trình duyệt, nên chạy được như nhau trên Android và iPhone (FR-005a, SC-005). Điện thoại không phải cài gì.
- Không có máy chủ trung gian và không cần Internet (FR-002). Tốc độ đạt mức Wi-Fi LAN, thường 10–40 MB/s, đủ cho SC-002 (1 GB dưới 3 phút ≈ 6 MB/s).
- Trình duyệt di động đều tải tiếp được bằng `Range`. `<video>` của Safari bắt buộc máy chủ trả `206 Partial Content`, nên hỗ trợ Range là bắt buộc chứ không phải tuỳ chọn.

**Phương án đã cân nhắc**:
- *LocalSend* (giao thức mở, có app Android/iOS): nhanh, tự dò thiết bị, nhưng điện thoại phải cài app. Để dành cho sau.
- *Quick Share / Nearby Share*: cần app Google trên Windows và đăng nhập. iPhone không dùng được.
- *Bluetooth OBEX*: khoảng 0,2 MB/s, 1 GB mất hơn 1 giờ. iPhone không nhận file qua Bluetooth. Loại.
- *WebRTC từ tiện ích*: cần máy chủ báo hiệu (signaling) trên Internet. Loại.

## R2. Cài máy chủ HTTP bằng gì

**Quyết định**: Tự viết máy chủ tối giản trên `System.Net.Sockets.TcpListener`, đặt trong `Services/Phone/PhoneServer.cs`. Phạm vi:
- Chỉ `GET`/`HEAD`, có keep-alive, một khoảng Range (`bytes=a-b`, `a-`, `-n`) → `206`/`416`.
- `Content-Disposition` có `filename*=UTF-8''…` để giữ tên tiếng Việt.
- Giới hạn header 16 KB, tối đa 32 kết nối, timeout 30 s khi đứng yên.
- Gửi file bằng `FileStream` (`FileOptions.SequentialScan | Asynchronous`) với bộ đệm 1 MB.

**Lý do**:
- `HttpListener` chỉ nghe được ngoài `localhost` khi có quyền admin hoặc đã đăng ký `netsh http add urlacl`. Bộ cài chạy theo người dùng, không có quyền admin (`Installer.cs` cài vào `%LOCALAPPDATA%`).
- Kestrel kéo theo cả shared framework ASP.NET Core vào bản tự chứa: khoảng +30 MB, quá nặng cho vài route.
- Phần cần làm rất nhỏ (khoảng 5 route, chỉ đọc file), tự viết vẫn kiểm soát được. Có script `tools/phone-check.ps1` dùng `curl.exe` kiểm Range, 416, mã sai và hash file.

**Phương án đã cân nhắc**: HttpListener + urlacl (cần UAC mỗi máy, lại vướng tường lửa riêng); Kestrel (nặng); EmbedIO hay NHttp (thêm dependency cho một việc nhỏ).

## R3. Bảo mật phiên chia sẻ

**Quyết định**:
- **Mã bí mật**: mỗi phiên một mã 128 bit ngẫu nhiên (`RandomNumberGenerator`, base64url), đặt trong đường dẫn `/t/<mã>/…`. Sai mã → `404` và không trả gì thêm.
- **Phạm vi**: chỉ phục vụ những file nằm trong danh sách của phiên, tham chiếu theo `itemId` chứ không theo đường dẫn. Vì vậy không có cách nào duyệt sang thư mục khác.
- **Thời gian sống**: máy chủ dừng khi đóng cửa sổ. Tự dừng sau 15 phút không có kết nối và không còn mục đang chuẩn bị (FR-011).
- **Nhật ký**: không ghi mã bí mật, SSID hay mật khẩu (FR-025). Log `logs\phone.log` chỉ ghi số mục, dung lượng, số máy nhận và lỗi.

**Lý do**: Mạng LAN coi như không tin cậy, nhất là Wi-Fi công cộng. Mã nằm trong đường dẫn nên quét QR là có, không cần đăng nhập. Một trang lạ mở trên trình duyệt máy tính cũng không đoán được mã (không bị DNS rebinding hay CSRF).

**Phương án đã cân nhắc**: mã PIN 6 số gõ trên điện thoại (thêm thao tác, trái SC-001); HTTPS tự ký (trình duyệt di động cảnh báo đỏ, rất tệ cho người dùng phổ thông).

## R4. Cổng và tường lửa Windows

**Quyết định**:
- **Cổng**: dùng dải cố định **47821–47830**, lấy cổng trống đầu tiên. Có hai tiến trình (cửa sổ chính và agent) cùng mở phiên thì mỗi bên một cổng.
- **Kiểm tra luật**: khi mở cửa sổ gửi, đọc luật tường lửa qua COM `HNetCfg.FwPolicy2` (đọc không cần admin). Tìm luật inbound cho chính `DCDownload.exe`:
  - Có luật **Block**: thường do người dùng bấm Huỷ ở hộp thoại tường lửa trước đó.
  - Không có luật **Allow** nào khớp.

  Gặp một trong hai trường hợp trên, cửa sổ hiện dải cảnh báo và nút **Cho phép trong tường lửa**.
- **Nút Cho phép**: chạy `netsh advfirewall` qua `ShellExecute` với `runas` (một lần UAC). Lệnh xoá luật Block của exe, rồi thêm luật `DCDownload - Gửi sang điện thoại`:
  - chỉ cho đúng `program=<exe>`, TCP, `localport=47821-47830`;
  - chỉ máy trong cùng mạng con (`remoteip=localsubnet`), mọi profile.
- **Khi đã cho phép nhưng điện thoại vẫn không vào**: sau 20 s chưa có điện thoại nào kết nối, cửa sổ hiện hướng dẫn (FR-014).

**Lý do**:
- Khi chưa có luật, lần `Listen` đầu tiên Windows tự hiện hộp thoại tường lửa. Người không có quyền admin không bấm Cho phép được.
- Luật giới hạn `localsubnet` cộng đúng dải cổng thì hẹp hơn luật "cho phép mọi thứ" mà hộp thoại mặc định tạo ra.
- Cần cả profile Public vì mạng Wi-Fi Direct (R6) và Wi-Fi lạ thường bị xếp vào Public. Mã bí mật (R3) bảo vệ phần còn lại.
- Bộ cài không thêm luật này vì nó không chạy với quyền admin. Thêm UAC vào bộ cài chỉ để làm việc này là trái mục tiêu "nháy đúp là cài".

**Phương án đã cân nhắc**: để Windows tự hỏi (người không có quyền admin bị kẹt, và bấm Huỷ sẽ tạo luật Block âm thầm); thêm luật từ bộ cài (cần nâng quyền); UPnP hay cổng ngẫu nhiên (không viết được luật tường lửa hẹp theo cổng).

## R5. Chọn mạng và địa chỉ đưa vào QR

**Quyết định**: Dùng `NetworkInterface.GetAllNetworkInterfaces()`, lấy các card đang `Up` có địa chỉ IPv4 riêng tư (RFC 1918, bỏ `169.254.*`).
- **Loại bỏ**: card ảo, nhận theo loại (`Loopback`, `Tunnel`, `Ppp`) và theo tên/mô tả (`Hyper-V`, `vEthernet`, `VMware`, `VirtualBox`, `TAP`, `WireGuard`, `Tailscale`, `ZeroTier`, `Npcap`, `Bluetooth`).
- **Thứ tự ưu tiên**:
  1. card Wi-Fi Direct đang phát (R6);
  2. Wi-Fi có gateway;
  3. Ethernet có gateway;
  4. còn lại.
- **Tên mạng và loại Riêng tư/Công cộng**: đọc từ WMI `root\StandardCimv2:MSFT_NetConnectionProfile` (`Name`, `InterfaceIndex`, `NetworkCategory`). `System.Management` đã có sẵn trong project.
- **Đổi mạng**: người dùng chọn theo tên mạng trong ô chọn (FR-013).
- **Máy chủ**: nghe trên `0.0.0.0`, nên đổi mạng chỉ cần đổi mã QR, không phải khởi động lại máy chủ.

**Lý do**: Máy có VPN hay Hyper-V thường có nhiều địa chỉ IPv4, và lấy nhầm là điện thoại không vào được. Gateway là dấu hiệu chắc nhất của "mạng thật trong nhà".

## R6. Máy tính tự phát Wi-Fi khi không có mạng chung

**Quyết định**: Dùng **Wi-Fi Direct ở chế độ legacy (soft AP)** qua WinRT `Windows.Devices.WiFiDirect.WiFiDirectAdvertisementPublisher`:
- **Bật phát**: `Advertisement.IsAutonomousGroupOwnerEnabled = true`, `LegacySettings.IsEnabled = true`.
- **Tên mạng (SSID)**: `DCDownload-XXXX`.
- **Mật khẩu**: 12 ký tự ngẫu nhiên, mới cho mỗi phiên, bỏ các ký tự dễ nhầm.
- **Gửi cho điện thoại**: mã QR Wi-Fi theo chuẩn `WIFI:T:WPA;S:<ssid>;P:<pass>;;` (escape `\ ; , : "`). Camera Android 10+ và iOS 11+ quét là tự vào mạng.
- **Sau khi phát**: chờ tối đa 10 s cho card "Wi-Fi Direct Virtual Adapter" có IPv4 (thường `192.168.137.1`), rồi đưa mã QR thứ hai (trang tải).
- **Tắt**: `Stop()` khi phiên kết thúc (FR-017).

**Lý do**:
- Đây là API còn được hỗ trợ trên Windows 10/11 cho phép tạo điểm phát **không cần Internet**.
- *Mobile Hotspot* (`NetworkOperatorTetheringManager`) cần một kết nối nguồn để chia sẻ.
- *Hosted Network* (`netsh wlan … hostednetwork`) đã bị bỏ, phần lớn driver mới báo "Hosted network supported: No".
- Card Wi-Fi hiện đại hỗ trợ chạy cùng lúc kết nối Wi-Fi cũ và điểm phát, nên máy tính không mất mạng cũ. Chậm hơn chút trong lúc phát thì chấp nhận được (theo Assumptions của spec).

**Cách gọi WinRT**: đổi TFM của app sang `net10.0-windows10.0.19041.0`, có `SupportedOSPlatformVersion` = `10.0.17763.0`. Khi đó CsWinRT projection có sẵn.
- **Cái giá**: `Microsoft.Windows.SDK.NET.dll` khoảng 25 MB, sau khi nén single-file thì khoảng +8–10 MB cho bộ cài.
- **Dự phòng nếu bộ cài tăng quá 12 MB**: tự khai báo interop COM tối thiểu cho 3 interface (`IWiFiDirectAdvertisementPublisher`, `IWiFiDirectAdvertisement`, `IWiFiDirectLegacySettings`) qua `RoActivateInstance` và `WindowsCreateString`. Code dài hơn nhưng không thêm gì vào bộ cài.

**⚠ Kiểm bằng spike (T-spike-1)**:
- (a) Điện thoại Android và iPhone vào được mạng và nhận IP qua DHCP của group owner.
- (b) Tên mạng tuỳ chọn được dùng đúng (một số driver ép tiền tố `DIRECT-`). Nếu bị ép thì hiển thị đúng tên mà driver dùng.
- (c) Kết nối Wi-Fi cũ của máy vẫn còn.
- (d) Điện thoại Android vào mạng "không có Internet" vẫn mở được `192.168.137.1`. Nếu Android chuyển sang 4G thì trang điện thoại không cần làm gì, nhưng cửa sổ gửi phải ghi "Nếu điện thoại hỏi, chọn *Giữ kết nối*".

**Khi máy không phát được**: không có card Wi-Fi hoặc publisher báo `Aborted`. Tuỳ chọn bị mờ kèm lý do, và cửa sổ hướng dẫn dùng điểm phát sóng của điện thoại (FR-018).

**Phương án đã cân nhắc**: Mobile Hotspot (cần Internet nguồn); Hosted Network (đã bỏ); Wi-Fi Direct thuần (P2P) (iPhone không hỗ trợ).

## R7. Vẽ mã QR

**Quyết định**:
- **Ứng dụng**: dùng NuGet **QRCoder** (MIT), chỉ phần `QRCodeGenerator` → `QRCodeData.ModuleMatrix`. Tự vẽ thành `GeometryDrawing` trong WPF nên nét luôn sắc ở mọi DPI, không cần `System.Drawing`. Mức sửa lỗi M, viền 4 ô.
- **Tiện ích (US7)**: vendor **qrcode-generator** (Kazuhiko Arase, MIT, một file khoảng 55 KB, biến global `qrcode`) vào `extension/vendor/qrcode.js`, kèm `qrcode-LICENSE.txt`, theo cách đã làm với `mux.min.js`. Vẽ bằng SVG trong popup.

**Lý do**: Hai thư viện đều phổ biến, giấy phép MIT, không kéo thêm dependency. Tự viết bộ mã hoá QR (Reed-Solomon, mask, chọn version) dễ sai mà không đáng.

## R8. Trang trên điện thoại

**Quyết định**:
- **Một trang duy nhất**: HTML + CSS + JS trong một file, nhúng vào exe dưới dạng `EmbeddedResource` (`Assets/Phone/index.html`).
- **Lấy dữ liệu**: trang hỏi `GET /t/<mã>/api/state` mỗi 1,5 s. Hết phiên thì nhận `404` và báo "Phiên gửi đã kết thúc". Polling chứ không dùng SSE để giữ máy chủ đơn giản, và chạy ổn sau khi điện thoại tắt màn hình rồi mở lại.
- **Chữ hiển thị**: lấy từ `Loc.cs` (khoá `ph*`), chèn vào trang theo ngôn ngữ đang chọn trong ứng dụng (FR-004). Từ điển chỉ có một chỗ.
- **Mỗi video**: ảnh thu nhỏ; chạm vào là phát xem thử bằng `<video preload="none">` trỏ tới route inline (FR-008). Nút **Tải về** là `<a download>` trỏ tới route attachment.
- **Tải tất cả**: bấm lần lượt từng link, cách nhau 1,5 s. Android hỏi cho phép tải nhiều file một lần, iOS hỏi "Cho phép tải về?". Không làm file ZIP vì trên iOS giải nén ra ứng dụng Tệp rắc rối hơn.
- **Trên iPhone/iPad** (nhận theo User-Agent): hiện hộp hướng dẫn "Tệp → giữ video → Lưu video", và cảnh báo video có thể không phát được (R10).
- **Video chưa sẵn sàng** (chế độ Tải về điện thoại): hiện thanh "Máy tính đang tải… x%". Sẵn sàng thì nút Tải về tự hiện, không phải tải lại trang (FR-027).

**Lý do**: Không framework, không gọi tài nguyên ngoài (FR-002), nên trang tải tức thì qua LAN.

## R9. Theo dõi điện thoại đang nhận

**Quyết định**:
- **Nhận diện máy**: mỗi điện thoại nhận theo IP nguồn.
- **Tên hiển thị**: suy từ User-Agent: "iPhone", "iPad", "Android", "Android · Samsung" nếu UA còn ghi hãng (Chrome đã rút gọn UA nên thường chỉ còn "Android").
- **Tiến độ**: với mỗi cặp (máy, video), gộp các khoảng byte đã gửi thành một tập khoảng. Phần trăm = tổng độ dài các khoảng / kích thước file; phủ trọn `[0, size)` nghĩa là "Đã nhận đủ". Cách tính này đúng cả khi trình duyệt tải tiếp hay tải song song nhiều khúc.
- **Không tính** các khoảng từ route xem thử, để xem thử không bị đếm là đã tải.
- **Chống ngủ**: khi còn ít nhất một kết nối đang gửi, gọi `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` trên luồng UI của cửa sổ gửi. Hết kết nối thì xoá (FR-015).

## R10. Video phát được trên điện thoại

**Quyết định**:
- **Kiểm định dạng**: khi thêm một video vào phiên, chạy `ffprobe -v error -show_entries format=format_name:stream=codec_type,codec_name -of json` (dùng `bin\ffprobe.exe` sẵn có), rồi đặt hai cờ:
  - `iosOk` = container mp4/mov/m4v, hình `h264`/`hevc`, tiếng `aac`/`mp3`/`alac`/`ac3`/`eac3` hoặc không có tiếng;
  - `androidOk` = hình `h264`/`hevc`/`vp8`/`vp9`/`av1`, tiếng `aac`/`mp3`/`opus`/`vorbis`/`flac`, container mp4/webm/mkv/3gp.
- **Chuyển định dạng** (FR-022), ra file mới `<tên> (điện thoại).mp4` cạnh file gốc (hoặc trong thư mục tạm của phiên nếu là bản tạm):
  - hình đã đạt mà tiếng chưa → `-c:v copy -c:a aac -b:a 192k`;
  - còn lại → `-c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -c:a aac -b:a 192k`;
  - luôn thêm `-movflags +faststart` để điện thoại xem thử được ngay.
- **Chế độ Tải về điện thoại** (FR-030): `BuildDownloadArgs` nhận thêm `forPhone`. Khi bật, luôn ưu tiên `vcodec:avc1` và thêm `acodec:m4a` vào `-S`. Từ 1440p trở lên YouTube không có H.264 nên tự lùi xuống VP9, và cờ `iosOk = false` sẽ đề nghị chuyển định dạng.

**Lý do**: iPhone không phát WebM/VP9/Opus trong ứng dụng Tệp và Ảnh, còn Android phát gần như mọi thứ. Kiểm trước giúp tránh trường hợp "gửi xong mà không mở được".

## R11. Chép qua cáp USB (Android, P3)

**Quyết định**: Dùng NuGet **MediaDevices** (MIT, bọc Windows Portable Devices / MTP).
- **Dò thiết bị**: hỏi lại mỗi 2 s khi cửa sổ gửi đang mở (FR-019, trong vòng 5 s).
- **Nhận iPhone**: `Manufacturer` chứa "Apple" thì hiện "iPhone dùng mã QR".
- **Đích chép**: kho lưu trữ đầu tiên (`Storage`) → `Movies\DCDownload\`, tạo thư mục nếu chưa có. Ghi qua MTP thì MediaProvider của Android tự lập chỉ mục, nên video hiện ngay trong Thư viện / Google Photos.
- **Trước khi chép**: kiểm `FreeSpaceInBytes`. Trùng tên thì thêm ` (1)`, ` (2)`… (FR-020).
- **Tiến độ và huỷ**: bọc stream nguồn để đếm byte. Huỷ hoặc rút cáp → xoá file dở nếu thiết bị còn kết nối (FR-021).
- **Khi không thấy máy**: không phân biệt được "chưa cắm" với "chỉ sạc", nên luôn hiện dòng gợi ý "Không thấy điện thoại? Kéo thanh thông báo → chọn *Truyền tệp*".
- **Máy khoá màn hình**: thiết bị có mà không có `Storage` nào → báo "Mở khoá điện thoại".

**⚠ Kiểm bằng spike (T-spike-2)**: MediaDevices chạy trên .NET 10 (COM interop `PortableDeviceApi`) và ghi được vào Movies trên một máy Samsung hoặc Pixel. Nếu không chạy được thì dự phòng tự khai báo interop `IPortableDevice*`, hoặc Shell `Folder.CopyHere` (có hộp tiến độ của Windows nhưng không huỷ được từ app).

**Phương án đã cân nhắc**: ADB (bắt bật gỡ lỗi USB, trái spec); chép bằng Explorer (người dùng tự mò thư mục, đây chính là vấn đề cần giải).

## R12. Tiện ích: gửi sang điện thoại nhờ ứng dụng

**Quyết định**: Mở rộng kênh native messaging sẵn có (`app-bridge.js` → host → agent), giữ `Protocol.Version = 1` vì chỉ **thêm** lệnh.
- **Kiểm phiên bản ứng dụng**: `hello` trả thêm `features: ["phone"]`. Ứng dụng cũ không có trường này thì tiện ích báo `APP_OUTDATED` và hiện nút tải ứng dụng (thêm vào `NEEDS_APP_CODES`).
- **Gửi file đã tải** (US4): tiện ích gửi `phone.send { items: [{ path, name }] }`. Đường dẫn lấy từ `snap.outputPath` (tác vụ của ứng dụng) hoặc `chrome.downloads.search({id}).filename` (tác vụ của trình duyệt).
- **Tải về điện thoại** (US2 trong tiện ích), luồng không phải YouTube: **tiện ích vẫn tự tải bằng bộ máy của nó**, vì nó tải được mọi thứ nó bắt được, kể cả luồng inline và trang cần cookie, còn yt-dlp thì không chắc. Các bước:
  1. `phone.open { items: [{ key, name, state: "preparing" }], temp: true }` → ứng dụng mở cửa sổ gửi và hiện mã QR ngay;
  2. trong lúc tải: `phone.item { sessionId, key, state: "preparing", progress }`, tối đa 1 lần/giây;
  3. tải xong: `phone.item { …, state: "ready", path }`; lỗi: `state: "failed", errorCode`.
- **Tải về điện thoại với YouTube**: thêm `toPhone: true` vào `job.create` sẵn có. Agent tải vào thư mục tạm của chính nó và tự mở phiên gửi.
- **Ai xoá bản tạm**: **ứng dụng không bao giờ xoá file do tiện ích tải**. Hết phiên, agent phát `phone.ended { sessionId, kept: [key] }`, và tiện ích tự gọi `chrome.downloads.removeFile(id)` + `erase` cho các mục không được giữ lại. Nếu lúc đó không nối được (trình duyệt đã đóng), tiện ích dọn khi khởi động lại theo cờ `phoneTemp` trong lịch sử. Nhờ vậy tiện ích có bị lợi dụng cũng không bắt được ứng dụng xoá file tuỳ ý.
- **Ràng buộc FR-024 phía ứng dụng**: `phone.send` / `phone.item` chỉ nhận đường dẫn tuyệt đối tới **file thường** (không phải thư mục, không phải reparse point), đang tồn tại, đuôi thuộc danh sách media (`mp4 m4v mov mkv webm mp3 m4a aac opus ogg wav flac ts 3gp`). Phản hồi **không** chứa URL hay mã bí mật. File chỉ được phục vụ sau khi cửa sổ gửi đã hiện tên của nó cho người dùng.
- **Giữ cổng mở**: `closeWhenIdle(busy)` coi phiên điện thoại còn mở là đang bận, nên cổng native không bị đóng giữa chừng.

**Lý do**: Dùng lại đúng con đường mà YouTube đã chạy ổn. Tiện ích giữ được khả năng tải của nó, ứng dụng chỉ lo phần phục vụ qua LAN, thứ mà trình duyệt không làm được.

**Phương án đã cân nhắc**: giao luôn việc tải cho ứng dụng qua `job.create` (mất cookie và luồng inline, phải gửi header, trái FR-035 của 001); ứng dụng xoá bản tạm theo đường dẫn tiện ích gửi (mở đường cho việc xoá file tuỳ ý).

## R13. Cửa sổ gửi chạy ở tiến trình nào

**Quyết định**: Một lớp `SendWindow` (WPF), tự gộp `Theme.xaml` vào `Resources` của nó, nên chạy được cả khi không có `App`:
- **Cửa sổ chính** (`MainWindow`): mở trực tiếp trên luồng UI.
- **Agent**: mở trên một luồng STA riêng `PhoneUi` có `Dispatcher.Run()`, dùng chung cho mọi phiên của agent (giống cách `FolderPick` đang mở hộp thoại). Cửa sổ `Topmost` khi mới mở để hiện đè lên trình duyệt.
- **Agent không tự thoát** (`IdleWatchAsync`) khi còn phiên gửi mở.
- **Dòng lệnh mới**: `DCDownload.exe --send <file>…` mở riêng cửa sổ gửi. Dùng để kiểm thử (`tools/phone-check.ps1`) và để kéo-thả hoặc chạy từ Explorer.

**Bản tạm của ứng dụng**:
- **Vị trí**: `%TEMP%\DCDownload\phone\<sessionId>\`, mỗi thư mục có file `.lock` mở `FileShare.None` suốt phiên.
- **Dọn khi khởi động** (FR-029): app và agent khi khởi động chỉ xoá những thư mục mà khoá được file `.lock`. Hai tiến trình cùng chạy không xoá nhầm phiên của nhau.
- **Giữ lại trên máy tính**: chuyển file sang thư mục tải (`Settings.Folder` hoặc `Folder` của tác vụ) bằng `DownloadPipeline.UniquePath`.

## R14. Kiểm thử

**Quyết định** (theo quy ước repo: không có test project .NET):
- **Node** (`npm test`): `extension/shared/phone.js` gồm hai hàm thuần:
  - `phoneLinkCheck(stream)`: trả `{ ok }` hoặc `{ ok: false, why }`, theo FR-031: chỉ MP4 đơn, không cặp tiếng, không inline, không quảng cáo, không googlevideo, URL http(s) ≤ 1800 ký tự;
  - `qrSvg(text)`: bọc thư viện vendor.

  Kèm test `loc` sẵn có, nên mọi khoá `t()` mới đều phải có trong từ điển.
- **Script PowerShell** `tools/phone-check.ps1`: chạy `DCDownload.exe --send <file mẫu> --print-url` (chỉ có trong bản Debug), rồi dùng `curl.exe` kiểm:
  - trang `200`;
  - `HEAD` → `Accept-Ranges`;
  - `Range: bytes=0-99` → `206` + `Content-Range`;
  - Range quá cỡ → `416`;
  - sai mã → `404`;
  - tải trọn file → SHA-256 khớp bản gốc (SC-004);
  - đóng phiên → `404` trong 2 s (SC-007).
- **Kiểm tay** theo [quickstart.md](quickstart.md) trên một máy Android và một iPhone (SC-005).

## Kết quả spike (T002, T003)

Chạy ngày 2026-12-17 trên máy phát triển: Windows 11 Pro 10.0.26300, card Realtek 8822CE (802.11ac), đang vào một mạng Wi-Fi nhà có Internet. Lệnh spike tạm (`--spike-hotspot`, `--spike-mtp`) đã xoá khỏi `Program.cs` sau khi ghi.

**R6 — Wi-Fi Direct legacy AP** (`Hotspot.StartAsync`):
- **Bật được**: `Started` sau ~1,8 s, không cần quyền quản trị.
- **SSID**: Windows giữ đúng SSID mình đặt (`DCDownload-xxxx`, 15 ký tự), không ép tiền tố `DIRECT-`. Mật khẩu 12 ký tự được nhận.
- **IP của card Wi-Fi Direct**: `192.168.137.1` (dải ICS mặc định). `LanPicker` xếp nó lên đầu (`WifiDirect`, không Công cộng); mạng Wi-Fi cũ xếp thứ hai.
- **Wi-Fi cũ**: vẫn kết nối và vẫn có Internet trong lúc phát và sau khi tắt.
- **Chưa kiểm**: Android / iPhone vào mạng tạm và mở trang. Máy phát triển không có điện thoại kèm theo, nên phần này phải kiểm tay theo quickstart D trước khi phát hành.

**R11 — MediaDevices 2.0.0 trên .NET 10**:
- Nạp và liệt kê thiết bị bình thường (0 thiết bị, 66 ms), không lỗi COM hay lỗi nạp thư viện.
- **Chưa kiểm**: ghi vào `Movies` trên điện thoại Android thật, vì không có máy cắm cáp. Phải kiểm tay theo quickstart E.

**T003 — kích thước** (`build-installer.ps1`, .NET SDK 10.0.405):

| | Trước T001 (HEAD sạch) | Sau T001 | Chênh lệch |
|---|---|---|---|
| `DCDownload.exe` (tự chứa, một file) | 59,2 MB | 65,5 MB | +6,3 MB |
| `DCDownload-Setup.exe` | 123 752 870 byte | 130 388 902 byte | **+6 636 032 byte (≈ 6,3 MB)** |

**Quyết định**: dưới ngưỡng 12 MB → giữ TFM `net10.0-windows10.0.19041.0` (WinRT chính thức). Không cần phương án dự phòng (interop COM tự khai báo).
