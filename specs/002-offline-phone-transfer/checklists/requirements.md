# Specification Quality Checklist: Chuyển video sang điện thoại không cần Internet

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-12-16
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- Lần kiểm 1: đạt hết. Các từ Wi-Fi, mã QR, cáp USB, trình duyệt, tường lửa Windows là thứ người dùng nhìn thấy và thao tác, không phải chi tiết cài đặt. Phần chọn công nghệ (máy chủ HTTP cục bộ, Wi-Fi Direct soft-AP, MTP/WPD...) để dành cho `research.md` ở bước `/speckit-plan`.
- Không có [NEEDS CLARIFICATION]. Các mặc định đã chọn nằm trong mục Assumptions: "không cần mạng" = không cần Internet; chỉ chiều máy tính → điện thoại; tiện ích chuyển việc gửi sang ứng dụng.
- Lần kiểm 2 (sau Clarifications 2026-12-16): ghi rõ Android + iOS (FR-005a, SC-005); thêm "Tải thẳng về điện thoại" (US2, P1, FR-026–030) và "Mã QR link gốc" chỉ cho tiện ích (US7, P3, FR-031–032); USB hạ xuống P3; tiện ích lên P2. Vẫn đạt hết.
- Kết quả triển khai (T064, 2026-12-17):
  - `npm test`: 96/96 đạt (có `tests/extension/phone.test.mjs`: `phoneLinkCheck` đủ các lý do, `qrSvg` vuông, một `<path>`, ổn định). `dotnet build src/SimpleVidDownload`: 0 cảnh báo, 0 lỗi.
  - Quickstart A (`tools/phone-check.ps1`): 26/26 PASS với `h264-aac.mp4` và `Tên có dấu – thử.mp4` (Range 206/416, mã sai 404, POST 405, SHA-256 khớp, URL chết 1,1 s sau khi đóng, file gốc còn nguyên).
  - `build-installer.ps1`: `DCDownload-Setup.exe` 2.3.0, 130 419 110 byte (trước tính năng 123 752 870, +6,3 MB < 12 MB); `extension.zip` có `shared/phone.js` và `vendor/qrcode.js`.
  - Riêng tư (T063): grep mã mới không thấy ghi token, URL có token, SSID, mật khẩu Wi-Fi, cookie hay header vào log / `jobs.json` / `outputs.json` / `settings.json` / `chrome.storage.local`; `logs\phone.log` chỉ có mã phiên (khác token), số mục, dung lượng, cổng, loại mạng. Link gốc của "Mở trên điện thoại" chỉ trả về popup, không lưu.
  - Quickstart B, C (một phần): một iPhone thật quét mã QR trên Wi-Fi chung, tải trọn video do "Tải về điện thoại" của ứng dụng tải (H.264/AAC, "✓ Đã nhận đủ"); thư mục tạm bị xoá khi đóng cửa sổ, link cũ hết hiệu lực. Wi-Fi lúc đó **vẫn có Internet** — chưa thử khi rút Internet.
  - Quickstart D (một phần): spike trên máy này bật được Wi-Fi tạm trong 1,8 s (SSID `DCDownload-xxxx`, 192.168.137.1), Wi-Fi thường vẫn nối Internet; **chưa** cho điện thoại vào Wi-Fi tạm để tải.
  - **Chưa chạy**: quickstart B/C trên Android; D với điện thoại; E (tiện ích → ứng dụng) vì agent bản phát hành của người dùng đang chạy nên không thử được route `phone.*` của bản Debug (mỗi người dùng chỉ một agent), và popup "Mở trên điện thoại" chưa thử trong trình duyệt / chưa quét mã QR SVG bằng điện thoại; F (USB/MTP) vì không có máy Android cắm cáp (spike: MediaDevices chạy, 0 thiết bị); G mới kiểm cảnh báo + nút Chuyển trên ảnh chụp cửa sổ gửi, chưa xem file chuyển trên iPhone. Chế độ playlist của "Tải về điện thoại" (T048) chưa chạy thử.
