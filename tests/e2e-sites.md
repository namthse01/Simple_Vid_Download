# Bảng thử tay — tiện ích DCDownload trên trang thật

Dùng cho SC-002 (≥ 95% trang "phát được là tải được") và SC-003 (≥ 90% tải theo link trang).
Thử bằng bản cài `dist\DCDownload-Setup.exe` trên máy sạch, Chrome và Edge bản mới nhất, theo [quickstart.md](../specs/001-chrome-video-extension/quickstart.md) §4.

Cách điền:

- **Cách tải**: `popup` (chọn dòng ▶ rồi Tải xuống), `trang` (Tải trang này / chuột phải link), `nút nổi`, `menu video`, `phím tắt`.
- **Kết quả**: ✅ file phát trọn vẹn, có tiếng · ⚠️ tải được nhưng có lỗi nhỏ (ghi rõ) · ❌ không tải được (ghi mã lỗi / dòng log) · — không áp dụng.
- **Ngày thử**: `yyyy-mm-dd`. Thử lại sau mỗi lần sửa logic bắt / chọn luồng (`sniffer.js`, `selection.js`, `MediaSniffer.cs`).
- Không dán URL có token / cookie thật vào bảng này — chỉ ghi tên miền và loại trang.

| # | Trang / loại | Luồng mong đợi | Cách tải | Chrome | Edge | Ngày thử | Ghi chú |
|---|---|---|---|---|---|---|---|
| 1 | YouTube — video thường | trang (yt-dlp) | trang, q2 1080p | | | | file ≤1080p avc1 |
| 2 | YouTube — chỉ âm thanh | trang | trang, q5 MP3 | | | | ra `.mp3` |
| 3 | YouTube — playlist | trang | trang + playlist | | | | đủ số video trong hàng đợi |
| 4 | YouTube — livestream đang phát | HLS live | popup (Ghi trực tiếp) → Dừng ghi | | | | ra `.mp4` phát được |
| 5 | Facebook — video bài viết | DASH tách hình/tiếng | popup | | | | có tiếng (ghép) |
| 6 | Facebook — story nhiều thẻ | DASH / trọn bộ | popup, chuyển thẻ rồi tải | | | | đúng thẻ đang xem |
| 7 | Facebook — reel | DASH | nút nổi | | | | |
| 8 | Facebook — video trong nhóm kín (cần đăng nhập) | DASH | popup | | | | dùng cookie phiên |
| 9 | Instagram — reel | DASH tách hình/tiếng | popup | | | | |
| 10 | Instagram — story | MP4 | popup | | | | |
| 11 | TikTok — video | MP4 / trang | trang và popup | | | | |
| 12 | Vimeo — video công khai | HLS / trang | trang | | | | |
| 13 | Dailymotion | HLS | popup | | | | |
| 14 | Trang phim nhúng player khác tên miền (iframe) | HLS trong iframe | popup | | | | Referer của iframe |
| 15 | Trang `.php?file=…` / `.aspx` phát MP4 qua script | MP4 (theo Content-Type) | popup | | | | đuôi file `.mp4` |
| 16 | Blogger nhúng (`blogger.com/video.g`) | EMBED → MP4 | menu link / trang | | | | tự giải trong ≤ 20 s |
| 17 | Trang HLS thuần (`.m3u8` công khai) | HLS | popup | | | | |
| 18 | Trang DASH thuần (`.mpd` công khai) | DASH | popup | | | | |
| 19 | Trang có hai video — bấm nút nổi ở video thứ hai | MP4 ×2 | nút nổi | | | | tải đúng video thứ hai |
| 20 | Trang có quảng cáo video trước nội dung | HLS / MP4 | popup | | | | không chọn nhầm luồng quảng cáo |
| 21 | Trang DRM (Netflix / Spotify / phim trả phí) | — | popup | | | | badge đỏ, báo `errDrm`, không tạo tác vụ |
| 22 | Video MP4 đơn khi CHƯA cài DCDownload | MP4 | popup (tải trực tiếp) | | | | vào `Downloads\DCDownload` |
| 23 | Tab ẩn danh — Facebook đăng nhập riêng | DASH | popup | | | | không có mục lịch sử |
| 24 | Trang không hỗ trợ tải theo link | — | trang → gợi ý | | | | hiện hướng dẫn bấm ▶ rồi chọn dòng |

## Tổng hợp

| Lần thử | Ngày | Trình duyệt | Đạt / tổng (popup, nút nổi) | Đạt / tổng (trang) | SC-002 | SC-003 |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
