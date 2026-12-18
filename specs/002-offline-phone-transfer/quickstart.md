# Quickstart: kiểm chứng "Gửi sang điện thoại"

Kịch bản kiểm chứng end-to-end. Chi tiết giao tiếp nằm ở [contracts/](contracts/), thực thể và trạng thái ở [data-model.md](data-model.md).

## Chuẩn bị

- **Máy tính**: Windows 10/11 x64, có card Wi-Fi (cần cho kịch bản D). Đã chạy `setup.ps1` nên `bin\` có `ffmpeg.exe` / `ffprobe.exe`.
- **Điện thoại**: một máy **Android 10+** (kèm cáp USB cho kịch bản F) và một **iPhone iOS 15+**.
- **Router**: một router Wi-Fi **rút dây Internet**, để kiểm "không cần Internet".
- **File mẫu**: `tests/phone/fixtures/`, tạo bằng ffmpeg ở task tương ứng:
  - `h264-aac.mp4`: phát được ở mọi máy;
  - `vp9-opus.webm`: iPhone không phát được;
  - `Tên có dấu – thử.mp4`: kiểm giữ tên tiếng Việt;
  - một file khoảng 1 GB tự tạo: `ffmpeg -f lavfi -i testsrc2=size=1920x1080:rate=30 -f lavfi -i sine -t 1500 -c:v libx264 -b:v 5M -c:a aac big.mp4`.

**Build**:

```powershell
dotnet build src/SimpleVidDownload            # kiểm biên dịch
dotnet publish src/SimpleVidDownload -c Release -o app
npm test                                       # phoneLinkCheck, qrSvg, loc keys
```

## A. Kiểm máy chủ bằng script (không cần điện thoại)

```powershell
powershell -ExecutionPolicy Bypass -File tools/phone-check.ps1 -File "tests/phone/fixtures/Tên có dấu – thử.mp4"
```

Kỳ vọng: mọi dòng `PASS`.
- trang `200`;
- `HEAD` có `Accept-Ranges: bytes`;
- `Range: bytes=0-99` → `206` + `Content-Range: bytes 0-99/<size>`;
- Range ngoài file → `416`;
- sai mã → `404`;
- tải trọn file → SHA-256 khớp (SC-004);
- `Content-Disposition` có `filename*=UTF-8''T%C3%AAn…`;
- sau khi script đóng cửa sổ, URL cũ trả lỗi trong vòng 2 s (SC-007).

## B. Mã QR qua Wi-Fi chung không có Internet (US1, P1)

1. Máy tính, Android và iPhone cùng vào router đã rút Internet.
2. `app\DCDownload.exe` → tải một video bất kỳ (hoặc `DCDownload.exe --send big.mp4`). Bấm **📱 Gửi sang điện thoại**.
3. Kỳ vọng: cửa sổ gửi có mã QR trong vòng 3 s, tên mạng của router, video và dung lượng.
4. Lần đầu có dải "Windows có thể chặn điện thoại" → bấm **Cho phép trong tường lửa** → UAC → dải biến mất.
5. Android quét bằng camera → trang mở ra → chạm ảnh thu nhỏ để xem thử, tua được → bấm **Tải về**.
6. Kỳ vọng: cửa sổ máy tính hiện "Android", phần trăm và tốc độ, cuối cùng là "Đã nhận đủ". File trong Tải xuống của Android cùng dung lượng.
7. Lặp lại với iPhone.
   Kỳ vọng: có hộp hướng dẫn lưu vào Ảnh. File nằm trong Tệp → Tải về, đúng tên tiếng Việt.
8. Đang tải 1 GB thì tắt Wi-Fi điện thoại 10 s rồi bật lại → bấm tải tiếp trong trình quản lý tải.
   Kỳ vọng: tải tiếp, không bắt đầu lại từ đầu.
9. Đo thời gian 1 GB (SC-002: < 3 phút).
10. Đóng cửa sổ gửi → làm mới trang trên điện thoại.
    Kỳ vọng: "Phiên gửi đã kết thúc".

## C. Tải thẳng về điện thoại (US2, P1)

1. Máy tính có Internet. Điện thoại tắt dữ liệu di động, chung Wi-Fi với máy tính.
2. Ứng dụng: dán link một video YouTube 1080p → bấm **📱 Tải về điện thoại**.
3. Kỳ vọng: mã QR hiện ngay. iPhone quét khi máy tính mới tải 10 % → trang hiện "Máy tính đang chuẩn bị video… x %", rồi tự hiện nút Tải về khi xong (FR-027).
4. iPhone tải về, video là H.264/AAC (`iosOk`), phát được.
5. Đóng cửa sổ.
   Kỳ vọng: `%TEMP%\DCDownload\phone\` không còn thư mục của phiên, và thư mục tải của ứng dụng không có file đó.
6. Lặp lại, nhưng bấm **Giữ lại trên máy tính** trước khi đóng.
   Kỳ vọng: file nằm trong thư mục tải.
7. Lặp lại, giữa chừng `taskkill /f /im DCDownload.exe` rồi mở lại ứng dụng.
   Kỳ vọng: thư mục tạm của phiên cũ bị dọn (FR-029).

## D. Máy tính tự phát Wi-Fi (US3, P2)

1. Tắt router. Máy tính chỉ cắm dây mạng hoặc không có mạng nào.
2. Mở cửa sổ gửi → bấm **Phát Wi-Fi từ máy tính**.
3. Kỳ vọng: hiện tên mạng `DCDownload-XXXX`, mật khẩu và mã QR bước 1.
4. Android và iPhone quét QR bước 1 → tự vào mạng. Nếu Android hỏi "Mạng không có Internet", chọn **Giữ kết nối**.
5. Quét QR bước 2 → tải được video.
6. Đóng cửa sổ.
   Kỳ vọng: mạng `DCDownload-XXXX` biến mất khỏi danh sách Wi-Fi của điện thoại trong 30 s (SC-007). Nếu máy tính đang nối Wi-Fi cũ thì vẫn còn nối.
7. Trên máy bàn không có Wi-Fi.
   Kỳ vọng: nút bị mờ, lý do "Máy này không có Wi-Fi", kèm hướng dẫn dùng hotspot của điện thoại.

## E. Từ tiện ích trình duyệt (US4, US7)

Nạp `extension\` (Load unpacked). Ứng dụng đã cài hoặc đã `--register-host`.

1. Trang Facebook có video (hình và tiếng tách riêng) → phát → popup → **📱 Tải về điện thoại**.
   Kỳ vọng: cửa sổ gửi của ứng dụng bật lên trên trình duyệt, mã QR có ngay, mục "đang chuẩn bị" chạy theo tiến độ tải của tiện ích. iPhone nhận được video có tiếng.
2. Đóng cửa sổ gửi.
   Kỳ vọng: file biến mất khỏi Tải xuống và khỏi danh sách tải của Chrome. Lịch sử tiện ích ghi "Đã gửi, bản trên máy đã xoá".
3. Trang tác vụ → một video đã tải xong bình thường → **📱 Gửi sang điện thoại**.
   Kỳ vọng: cửa sổ gửi mở với đúng file. Đóng cửa sổ thì file **vẫn còn** (không phải bản tạm).
4. Gỡ đăng ký host (`app\DCDownload.exe --unregister-host`) → bấm **📱 Tải về điện thoại**.
   Kỳ vọng: hộp "Cần ứng dụng" + nút **Tải ứng dụng**.
5. Ở trên một trang có MP4 công khai: popup → **Mở trên điện thoại (cần Internet)** → mã QR → iPhone (có 4G) quét → video mở được. Trên trang Facebook, nút này mờ với lý do "hình và tiếng tách riêng".
6. Kiểm riêng tư: `chrome.storage.local`, nhật ký tác vụ, `logs\agent.log`, `logs\phone.log` không chứa mã bí mật, SSID/mật khẩu, cookie hay header (FR-025).

## F. Cáp USB (US6, P3)

1. Cắm Android ở chế độ "Chỉ sạc" → mở cửa sổ gửi.
   Kỳ vọng: dòng gợi ý "Kéo thanh thông báo → chọn Truyền tệp". Chuyển sang Truyền tệp thì tên máy hiện trong ≤ 5 s.
2. Khoá màn hình điện thoại → **Chép vào điện thoại**.
   Kỳ vọng: báo "Mở khoá điện thoại".
3. Mở khoá → chép `big.mp4`.
   Kỳ vọng: thanh tiến độ, < 2 phút (SC-003). Video có trong Thư viện → album DCDownload.
4. Chép lại lần nữa.
   Kỳ vọng: file mới tên `big (1).mp4`.
5. Rút cáp giữa chừng.
   Kỳ vọng: báo lỗi rõ ràng. Cắm lại thì không còn file dở.
6. Cắm iPhone.
   Kỳ vọng: "iPhone dùng mã QR" + chuyển sang đường QR.

## G. Định dạng không phát được (FR-022)

1. `DCDownload.exe --send tests/phone/fixtures/vp9-opus.webm`.
   Kỳ vọng: cửa sổ đánh dấu "có thể không phát được trên iPhone", nút **Chuyển sang định dạng phổ thông**.
2. Bấm nút.
   Kỳ vọng: mục "đang chuyển x %", rồi xuất hiện `vp9-opus (điện thoại).mp4` (H.264/AAC). File gốc còn nguyên. iPhone phát được bản mới.

## Tiêu chí xong

A, B, C pass trên cả Android và iPhone; D, E, F, G pass. `npm test` và `dotnet build` sạch.
