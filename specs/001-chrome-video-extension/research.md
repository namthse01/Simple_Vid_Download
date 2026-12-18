# Research: DCDownload cho Chrome

**Feature**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md) · **Date**: 2026-12-15

Mỗi mục: **Decision** / **Rationale** / **Alternatives considered**. Mục có ⚠ là rủi ro phải kiểm chứng sớm trong lúc làm (task "spike" đầu tiên), không phải điều chưa quyết.

---

## R1. Nền tảng tiện ích

- **Decision**: Manifest V3, JavaScript thuần (ES modules), **không bundler, không npm dependency**. Kiểu dữ liệu ghi bằng JSDoc. Thư mục `extension/` ở gốc repo được nạp thẳng vào trình duyệt.
- **Rationale**: Repo hiện chỉ có .NET, không có toolchain JS. Tiện ích tự phân phối dạng thư mục giải nén nên mã nguồn chính là bản phát hành — không có bước build là bớt một chỗ hỏng. MV3 là bắt buộc với Chrome hiện tại.
- **Alternatives**: TypeScript + esbuild (an toàn kiểu hơn nhưng thêm Node toolchain vào quy trình build/cài); framework UI (React/Svelte) — thừa cho popup vài màn hình.

## R2. Bắt luồng video trong trình duyệt thật

- **Decision**: `chrome.webRequest` ở chế độ chỉ quan sát (non-blocking, MV3 cho phép), `host_permissions: ["<all_urls>"]`:
  - `onBeforeRequest` → nhận diện theo dạng URL (`KindFromUrl`), đo khúc byte (`bytestart/byteend`).
  - `onSendHeaders` với `extraHeaders` → lấy `Referer`, `User-Agent`, và header chuẩn `Range: bytes=a-b` (mở rộng `RangeLength` của bản máy tính, vốn chỉ hiểu tham số kiểu Facebook).
  - `onHeadersReceived` → nhận diện theo `Content-Type` (`KindFromContentType`), lấy `Content-Length`.
  - Lọc `types: ["media", "xmlhttprequest", "other", "sub_frame"]`.
- Mỗi sự kiện có sẵn `tabId` và `frameId` — kể cả request trong iframe khác domain, nên không cần mẹo "bộ lọc 3 tham số" như WebView2. `frameId` được lưu cho từng luồng để nút tải nổi (R8) biết luồng nào thuộc khung nào.
- Toàn bộ quy tắc của `MediaSniffer.cs` (StripRange, ShouldSkip, KindFrom*, efg/Facebook, IdsInPageUrl, PickBest, ByDuration, PairedAudio, Sharpest, SafeFileName) **được chuyển nguyên logic sang `extension/background/sniffer.js`** và có test (R14). Danh sách host quảng cáo lấy từ hợp nhất `AdHosts` của MediaSniffer và `AdHost` của `AdBlock.cs`.
- **Rationale**: Đây là cơ chế quan sát mạng duy nhất trong MV3 thấy được mọi frame và header; khớp 1-1 với cơ chế WebView2 hiện có nên giữ được các quy tắc đã "trả giá" (Facebook story, link không đuôi...).
- **Alternatives**: `chrome.debugger` (thấy mọi thứ nhưng hiện thanh cảnh báo vàng trên mọi tab — không chấp nhận được); vá `fetch`/`XHR`/MSE trong trang (bỏ sót request do player tạo trong worker, dễ vỡ).

## R3. Service worker MV3 bị tắt khi rảnh

- **Decision**: Trạng thái theo tab (`TabState`) giữ trong bộ nhớ và sao vào `chrome.storage.session` (gộp ghi, tối đa 1 lần / 500 ms / tab). Worker khởi động lại thì đọc lại trước khi xử lý sự kiện. Khi còn tác vụ đang chạy qua ứng dụng đồng hành, cổng native messaging đang mở giữ worker sống (Chrome ≥ 105).
- **Rationale**: Worker MV3 bị dừng sau ~30 s không có sự kiện; mất danh sách luồng giữa chừng phát video là lỗi người dùng thấy ngay. `storage.session` nằm trong RAM, tự xoá khi tắt trình duyệt — đúng yêu cầu không lưu ngữ cảnh phiên lâu dài (FR-035).
- **Alternatives**: offscreen document để giữ trạng thái (lách luật vòng đời, dễ bị Chrome chặn sau này); `storage.local` (ghi xuống đĩa cookie/URL có token — vi phạm FR-035).

## R4. Video đang hiển thị, đang phát, DRM, livestream (thay cho DevTools `Runtime.evaluate`)

- **Decision**: Content script `content/video-watch.js` chạy ở mọi frame (`all_frames: true`, `match_about_blank: true`). Mỗi giây — chỉ khi trang có `<video>` — báo về `{frameId, duration, paused, area, visible, currentSrc, drm, live}` của video to nhất đang trong khung nhìn (cùng công thức điểm `JsPlaying`: diện tích + 1e7 nếu đang phát). Báo khi có thay đổi, không báo khi tab ẩn.
  - `drm = video.mediaKeys !== null` (thuộc tính DOM, đọc được từ isolated world).
  - `live = duration === Infinity`; bổ sung ở agent: playlist HLS không có `#EXT-X-ENDLIST`.
- Background dùng `duration` cho `ByDuration`, giữ nguyên quy tắc ±1.5 s.
- **Rationale**: Content script là cách MV3-chuẩn để đọc DOM, không cần quyền `debugger`.
- **Alternatives**: `chrome.scripting.executeScript` mỗi giây từ background (đánh thức worker liên tục, tốn hơn).

## R5. Ứng dụng đồng hành: kênh nói chuyện

- **Decision**: **Native Messaging** (`chrome.runtime.connectNative("com.dcdownload.host")`). Chrome khởi chạy **host** = chính `DCDownload.exe` ở chế độ chuyển tiếp (nhận ra khi tham số đầu là `chrome-extension://...`). Host không làm gì nặng: nối với **agent** qua named pipe và chuyển tiếp thông điệp hai chiều. Agent = `DCDownload.exe --agent`, một tiến trình chạy nền duy nhất (mutex theo người dùng), sở hữu hàng đợi và mọi tiến trình yt-dlp/ffmpeg/Real-ESRGAN.
  - Pipe: `\\.\pipe\DCDownload.Agent.<SID người dùng>`, ACL chỉ cho người dùng hiện tại.
  - Định dạng: JSON, khung native messaging chuẩn (4 byte độ dài little-endian + UTF-8). Trên pipe dùng cùng định dạng khung để host chỉ việc chép byte.
  - Agent tự thoát sau 5 phút không có tác vụ và không có kết nối.
- **Rationale**: Native messaging chỉ cho đúng extension ID trong `allowed_origins` gọi tới — không mở cổng mạng nào, không lo trang web lạ gọi vào (khác với HTTP localhost cần token + chống CSRF). Tách host/agent vì Chrome **kết thúc tiến trình host khi cổng đóng** (đóng trình duyệt) — tác vụ phải sống trong agent để đạt FR-033c. Dùng chung một exe để bộ cài không phải mang thêm một bản .NET tự chứa (~70 MB).
- **Alternatives**: Một tiến trình host làm luôn việc tải (chết theo trình duyệt — trượt FR-033c); HTTP server localhost (lộ bề mặt tấn công cho mọi trang web); WebSocket (như trên); exe host riêng (thêm dung lượng bộ cài).

## R6. ⚠ Agent sống sót khi trình duyệt đóng

- **Decision**: Host khởi chạy agent bằng `CreateProcess` với `CREATE_BREAKAWAY_FROM_JOB | DETACHED_PROCESS` (P/Invoke, vì `Process.Start` không đặt được cờ). Nếu bị từ chối (job của trình duyệt không cho breakaway) thì khởi chạy qua WMI `Win32_Process.Create` — tiến trình con của WmiPrvSE, nằm ngoài job của trình duyệt.
- **Rationale**: Trên Windows, trình duyệt đặt tiến trình host vào job object; tiến trình con mặc định chết theo job. Hai đường trên là hai cách đã biết để ra khỏi job.
- **Kiểm chứng sớm**: tải video dài → đóng hẳn Chrome → agent vẫn chạy, file hoàn tất (Quickstart §5). Làm với cả Chrome và Edge.
- **Alternatives**: Agent tự đăng ký chạy cùng Windows (khóa Run) — luôn chạy, tốn tài nguyên khi không dùng; Task Scheduler — nặng thủ tục, cần quyền tạo task.
- **Kết quả spike T020 (phần không cần trình duyệt, 2026-12-15)**: dùng `tools/nm-ping.ps1` khởi chạy exe ở chế độ host như trình duyệt làm. Host khởi chạy được agent (`CreateProcess` + breakaway, không cần tới WMI), `hello` trả `ok`. Host thoát xong agent vẫn chạy: lần ping thứ hai dùng lại đúng agent cũ (chỉ một tiến trình `--agent`). Chưa thử phần trình duyệt: host do Chrome/Edge khởi chạy nằm trong job object của trình duyệt, cần thử đóng hẳn trình duyệt giữa lúc tải (Quickstart §5).

## R7. Tách luồng tải ra khỏi `MainWindow`

- **Decision**: Tách logic hiện nằm trong `BtnDownload_Click` / `DownloadSplitAsync` / `RunAsync` thành dịch vụ không phụ thuộc giao diện `Services/Jobs/DownloadPipeline.cs`, nhận một `JobRequest` và phát sự kiện tiến trình/giai đoạn/dòng log. Gồm: dò nguồn cho AI (`ProbeMaxHeightAsync`), tải tách hình–tiếng + `Ffmpeg.MergeAsync`, kiểm tra mảnh rời (`MediaFile.IsBareFragment`), nâng cấp AI (`Upscaler`), đặt tên trùng thì đánh số (`UniquePath`). Agent dùng `JobQueue` (giới hạn song song, mặc định 3) bọc quanh pipeline. `MainWindow` chuyển sang gọi cùng pipeline — một nguồn sự thật duy nhất.
- **Rationale**: Hai bản sao logic tải sẽ lệch nhau ngay lần sửa lỗi kế tiếp (lịch sử commit cho thấy logic chọn/tải được sửa liên tục).
- **Alternatives**: Agent tự viết lại luồng tải (trùng lặp); agent điều khiển `MainWindow` ẩn (dính chặt UI, không chạy song song được).
- **Lưu ý**: `YtDlpRunner` hiện ghi log vào tên theo giây (`out_yyyyMMdd_HHmmss.log`) — tác vụ song song sẽ đè nhau. Đổi thành tên theo `jobId`.

## R8. Nút tải nổi và mục chuột phải trên video

- **Decision**: Content script vẽ một nút nhỏ (Shadow DOM, tránh CSS của trang đè) ở góc video khi rê chuột. Bấm → gửi `{frameId, duration, currentSrc}`. Background chọn luồng theo thứ tự: (1) `currentSrc` là http(s) → dùng thẳng; (2) `ByDuration` trong các luồng **cùng frameId**; (3) luồng đang hoạt động gần nhất của frame đó; (4) không có → báo "Bấm ▶ phát video này trước". Mục chuột phải dùng `contextMenus` với `contexts: ["video", "link"]`; phím tắt qua `commands` (mặc định `Alt+Shift+D`).
- **Rationale**: Video dùng MSE có `currentSrc` là `blob:` — phải khớp bằng thời lượng như bản máy tính; giới hạn theo frame loại được nhầm lẫn khi trang có nhiều player nhúng.

## R9. Tải trực tiếp khi không có ứng dụng đồng hành (FR-033a)

- **Decision**: `chrome.downloads.download({url, filename: "DCDownload/<tên>.<đuôi>", conflictAction: "uniquify"})`. Cookie trình duyệt tự gửi. Referer gắn bằng một quy tắc `declarativeNetRequest` phiên (`updateSessionRules`, `modifyHeaders`) khớp đúng URL đó, gỡ khi tải xong. Trước khi tải, `fetch` 8 byte đầu (Range) để chặn mảnh rời — cùng quy tắc `IsBareFragment` (`moof`/`styp`/`sidx`).
- Chỉ áp dụng cho luồng `MP4` một file (không phải HLS/DASH/AUDIO-ghép). Thư mục lưu bị giới hạn trong thư mục Tải xuống của trình duyệt (API không cho chọn ngoài) — giao diện nói rõ điều này.
- ⚠ **Kiểm chứng sớm**: quy tắc DNR có áp vào request của `downloads` không (resourceType `other`). Nếu không → bỏ Referer, và với máy chủ đòi Referer thì hướng dẫn cài ứng dụng đồng hành.
- **Alternatives**: `fetch` toàn bộ vào bộ nhớ rồi lưu blob (vỡ RAM với file lớn); ghép HLS trong trình duyệt (chậm, tốn RAM — đã loại ở bước làm rõ).
- **Kết quả spike T039** (Edge 159 headless, tiện ích nạp qua CDP `Extensions.loadUnpacked`, máy chủ thử trả 403 khi thiếu Referer): quy tắc DNR **không** áp vào request của `chrome.downloads` — request tới máy chủ không có Referer → 403. Request `fetch` của service worker / offscreen document thì có áp. `chrome.downloads.download({headers})` cũng không đặt được Referer (header không an toàn). → Bỏ quy tắc DNR khỏi `direct-download.js`; dò 16 byte **không** Referer trước, máy chủ trả 401/403 thì tác vụ chuyển sang bộ máy tải (R16, kiểu `file`: fetch có Referer trong offscreen rồi lưu Blob).

## R10. Cookie cho ứng dụng đồng hành

- **Decision**: Với mỗi tác vụ, tiện ích lấy cookie cho URL nguồn và URL trang bằng `chrome.cookies.getAll` (có cả HttpOnly; tab ẩn danh dùng `storeId` của tab), gửi kèm yêu cầu. Agent ghi ra file định dạng Netscape trong `%TEMP%\DCDownload\<jobId>.cookies.txt` (ACL chỉ người dùng hiện tại), truyền `--cookies <file>` cho yt-dlp, **xoá file khi tác vụ kết thúc** (kể cả lỗi/hủy) và khi agent khởi động (dọn sót). Bỏ `--add-header Cookie:` trên dòng lệnh.
- **Rationale**: Chrome ≥ 127 mã hoá cookie theo App-Bound Encryption nên `--cookies-from-browser chrome` của bản máy tính không còn đọc được cookie Chrome — tiện ích lấy thẳng từ trình duyệt là cách chắc chắn, và là lý do lớn để làm tiện ích. File tạm thay cho tham số dòng lệnh vì dòng lệnh tiến trình khác đọc được.
- **Alternatives**: Header `Cookie` trên dòng lệnh (lộ qua danh sách tiến trình); `--cookies-from-browser` (hỏng với Chrome mới).

## R11. Bản địa hoá có đổi tức thì

- **Decision**: `extension/shared/loc.js` — từ điển `{key: [vi, en]}` y như `Loc.cs`, hàm `t(key, ...args)`; ngôn ngữ đọc từ cài đặt, mọi màn hình nghe `storage.onChanged` để vẽ lại. `_locales/{vi,en}/messages.json` chỉ dùng cho tên/mô tả trong manifest và mục chuột phải lúc khởi tạo. Thông điệp lỗi do agent gửi là **mã** (`errorCode`) chứ không phải chữ — tiện ích tự dịch.
- **Rationale**: `chrome.i18n` theo ngôn ngữ trình duyệt, không đổi được lúc chạy — không đạt FR-030.

## R12. Đăng ký host và phát hành tiện ích (FR-034)

- **Decision**:
  - Tiện ích có `key` cố định trong `manifest.json` → extension ID cố định, dùng trong `allowed_origins` của host manifest.
  - Bộ cài: nhúng thư mục `extension/` (dạng zip resource) và bung ra `<thư mục cài>\extension\`; ghi `<thư mục cài>\dcdownload-host.json`; đăng ký khoá `HKCU\Software\<trình duyệt>\NativeMessagingHosts\com.dcdownload.host` cho Google Chrome, Microsoft Edge, Chromium, BraveSoftware\Brave-Browser, CocCoc\Browser, Vivaldi. Gỡ cài đặt xoá các khoá này.
  - Bản portable: ứng dụng máy tính có nút **"Cài tiện ích trình duyệt"** làm đúng việc đăng ký trên (`DCDownload.exe --register-host`) và mở hướng dẫn.
  - Sau khi cài: mở trang hướng dẫn nạp tiện ích (bật Developer mode → Load unpacked → chọn thư mục `extension`) và chép sẵn đường dẫn vào clipboard.
- **Phát hiện ảnh hưởng tới spec**: Chrome trên Windows **không cho cài tiện ích ngoài Store** bằng file .crx hay policy (trừ máy trong domain), và Chrome có thương hiệu đã bỏ cờ `--load-extension`. Vì vậy "người dùng chỉ cần bật nó" trong FR-034 là quá lạc quan: cần **nạp thư mục giải nén một lần** theo hướng dẫn. Đã sửa FR-034 cho đúng thực tế.
- Cập nhật: bộ cài mới ghi đè thư mục `extension\`; trình duyệt đọc lại thư mục khi khởi động lại (hoặc người dùng bấm "Tải lại" ở trang tiện ích). Tiện ích và agent bắt tay bằng `protocol` (số nguyên) — lệch thì hiện hướng dẫn cập nhật (FR-033b).
- **Alternatives**: Chrome Web Store (bị loại ở bước làm rõ); policy `ExtensionInstallForcelist` (bị Chrome bỏ qua trên máy không thuộc domain).

## R13. Livestream

- **Decision**: Luồng `live` được ghi bằng yt-dlp với `--hls-use-mpegts` (phần đã ghi luôn phát được). "Dừng ghi" = agent kết thúc yt-dlp, đổi `.part` thành `.ts` rồi `ffmpeg -c copy` sang `.mp4`. Trạng thái tác vụ hiện "Đang ghi trực tiếp — HH:MM:SS" thay cho phần trăm.
- **Rationale**: Kết thúc yt-dlp đột ngột với fragment MP4 sẽ để lại file hỏng; MPEG-TS chịu được cắt ngang.

## R14. Kiểm thử

- **Decision**:
  - **Logic tiện ích**: `node --test` (Node 24 có sẵn trên máy, không cần package) cho các module thuần: `sniffer.js`, `selection.js`, `loc.js` (mọi khoá đủ 2 thứ tiếng), `protocol.js` (kiểm tra hình dạng thông điệp). Test đặt ở `tests/extension/` (ngoài thư mục tiện ích để không bị phát hành). Có bộ "URL mẫu" lấy từ log bắt link thật (`logs\capture_*.log`) — đã ẩn token.
  - **Ứng dụng đồng hành**: giữ quy ước repo (không thêm test project). Kiểm bằng `dotnet build` + script `tools/nm-ping.ps1` gửi khung native messaging vào `DCDownload.exe` và in phản hồi (Quickstart §2).
  - **Đầu-cuối**: kịch bản tay trong [quickstart.md](quickstart.md), gồm bộ ≥ 20 trang thử cho SC-002.
- **Rationale**: Logic chọn luồng là chỗ hồi quy nhiều nhất (5/5 commit gần nhất); port sang JS phải có test khoá hành vi. Không thêm dependency nào.

## R15. Giới hạn kích thước thông điệp native messaging

- **Decision**: Agent → tiện ích tối đa 1 MB/thông điệp theo giới hạn Chrome: tiến trình gửi tối đa 4 lần/giây/tác vụ; log **không** đẩy liên tục mà lấy theo yêu cầu (`job.log` trả 500 dòng cuối, có phân trang). Danh sách tác vụ khi bắt tay chỉ gồm tác vụ chưa được tiện ích xác nhận.

## R16. Tiện ích độc lập — bộ máy tải trong trình duyệt (bản 2.0.0)

- **Decision**: Người dùng không muốn phụ thuộc ứng dụng nữa → tiện ích bỏ native messaging, tự tải hết trong trình duyệt:
  - MP4 trọn file → `chrome.downloads` (R9);
  - HLS → offscreen document (`offscreen/engine.js`, lý do `BLOBS`): đọc playlist (`shared/hls.js`), chọn bản theo chất lượng, tải mảnh song song 6 (đưa ra đúng thứ tự), giải mã AES-128 bằng WebCrypto (IV mặc định = số thứ tự mảnh), MPEG-TS → fMP4 bằng mux.js 6.3.0 (Apache-2.0, `vendor/`), fMP4 nối thẳng, tiếng ở rendition riêng thì ghép bằng `shared/mp4merge.js`; livestream ghi tới khi bấm Dừng ghi;
  - Facebook / Instagram hình + tiếng tách → tải cả hai rồi ghép bằng `shared/mp4merge.js` (fragmented: một moov hai trak + mvex, moof/mdat xen kẽ theo tfdt; progressive: dời stco/co64; quy đổi `tkhd`/`elst` sang timescale của movie);
  - Referer / Origin của trang: quy tắc DNR phiên cho từng tác vụ, chỉ khớp request do tiện ích gửi (`initiatorDomains: [mã tiện ích]`, `tabIds: [-1]`) tới các host tác vụ dùng — đã kiểm: mọi mảnh / khoá tới máy chủ thử đều mang Referer + Origin của trang;
  - File dựng xong trong RAM (Blob), `URL.createObjectURL` trong offscreen, service worker lưu bằng `chrome.downloads` rồi thu hồi blob URL.
- **Không làm được trong trình duyệt**: YouTube (link khoá theo phiên phát), DRM, DASH `.mpd` (chưa viết bộ đọc MPD), AI upscale, chọn thư mục ngoài Downloads (chỉ có "Hỏi nơi lưu mỗi lần tải" = `saveAs`).
- **Giới hạn**: cả file nằm trong RAM / blob storage trước khi lưu (RAM ≈ dung lượng video); tác vụ đang chạy mất khi đóng trình duyệt (thành `interrupted`); request của offscreen dùng cookie của hồ sơ thường kể cả khi tab ẩn danh.
- **Đã kiểm** (Edge 159 headless, CDP): HLS TS nhiều chất lượng, AES-128 (có / không IV), fMP4, fMP4 tiếng riêng → file phát được, ffprobe đủ hình + tiếng 12 s; server đòi Referer.
- **Alternatives**: giữ ứng dụng đồng hành (người dùng không muốn); ffmpeg.wasm (≈ 30 MB, chậm, cần SharedArrayBuffer/COOP) — mux.js nhỏ (110 KB) và đủ cho TS → MP4.
