# Feature Specification: DCDownload cho Chrome (tiện ích mở rộng trình duyệt)

**Feature Branch**: `feat/chorme-extension`

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "dựa vào code có sẵn ở project này, làm thành 1 extension cho chorme với đầy đủ các tính năng hoặc tối ưu và thuận tiện hơn"

## Bối cảnh

DCDownload hiện là ứng dụng máy tính: dán link để tải, hoặc mở **chế độ Bắt video** — một trình duyệt nhúng riêng — để bắt link video ngay trong luồng mạng rồi tải bằng đúng phiên duyệt đó. Điểm bất tiện lớn nhất: người dùng phải rời trình duyệt quen thuộc, đăng nhập lại các trang trong trình duyệt nhúng, và chép link qua lại.

Tiện ích này đưa toàn bộ khả năng đó vào thẳng trình duyệt người dùng đang dùng: video đang xem ở tab nào thì tải được ngay từ tab đó, với phiên đăng nhập sẵn có, không cần mở cửa sổ khác.

## Clarifications

### Session 2026-12-15

- Q: Ai thực sự tải và ghép video? → A: Mô hình kết hợp — tiện ích điều khiển, ứng dụng DCDownload trên máy (ứng dụng đồng hành) tải và xử lý; luồng file đơn vẫn tải được khi chưa cài ứng dụng.
- Q: Phát hành tiện ích bằng cách nào? → A: Tự phân phối — cài kèm bộ cài DCDownload hoặc nạp thủ công, không qua Chrome Web Store.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Tải video đang phát trên tab hiện tại (Priority: P1)

Người dùng đang xem một video trên một trang bất kỳ (kể cả trang không hỗ trợ tải bằng link, video nằm trong khung nhúng của trang khác, hoặc trang cần đăng nhập). Biểu tượng tiện ích trên thanh công cụ hiện số luồng video đã phát hiện. Người dùng mở bảng điều khiển của tiện ích, thấy danh sách các luồng (loại, chất lượng, dung lượng, nguồn), luồng đang phát được đánh dấu ▶ và đã được chọn sẵn. Bấm **Tải xuống** là file hoàn chỉnh được lưu vào thư mục đã chọn.

**Why this priority**: Đây là giá trị cốt lõi của chế độ Bắt video trong bản máy tính và là lý do chính để làm tiện ích — dùng phiên duyệt thật của người dùng thay vì trình duyệt nhúng phải đăng nhập lại.

**Independent Test**: Mở một trang có video phát qua luồng phân đoạn (HLS) và một trang có video tách hình/tiếng (kiểu Facebook), phát video, tải bằng tiện ích; file thu được phát trọn vẹn từ đầu đến cuối, có cả hình lẫn tiếng.

**Acceptance Scenarios**:

1. **Given** người dùng đang phát video trên một trang, **When** mở bảng điều khiển của tiện ích, **Then** danh sách hiện các luồng video của tab đó, luồng đang phát được đánh dấu ▶ và chọn sẵn.
2. **Given** trang phát hình và tiếng thành hai luồng riêng, **When** người dùng tải luồng hình, **Then** tiện ích tự tải kèm luồng tiếng tương ứng và ghép thành một file duy nhất.
3. **Given** trang chỉ xin từng khúc byte của file video, **When** người dùng tải, **Then** file thu được là toàn bộ video, không phải một khúc giữa.
4. **Given** video chỉ xem được khi đã đăng nhập, **When** người dùng tải từ tab đang đăng nhập, **Then** tải thành công mà không phải đăng nhập lại ở đâu khác.
5. **Given** trang có nhiều video, **When** người dùng bấm phát một video khác, **Then** dấu ▶ và lựa chọn chuyển sang luồng của video vừa phát (trừ khi người dùng đã tự chọn một dòng, và video đang phát vẫn là video đó).
6. **Given** người dùng chuyển tab đang xem sang một trang mới, **When** mở bảng điều khiển, **Then** danh sách chỉ còn các luồng của trang mới.

---

### User Story 2 - Tải bằng link trang với lựa chọn chất lượng (Priority: P1)

Với các trang được hỗ trợ trực tiếp (YouTube và các trang chia sẻ video phổ biến), người dùng bấm **Tải trang này** trong bảng điều khiển, hoặc nhấp chuột phải vào một liên kết video và chọn **Tải bằng DCDownload**. Người dùng chọn chất lượng: Tốt nhất (4K nếu có), tối đa 1440p / 1080p / 720p / 480p, hoặc chỉ lấy âm thanh (MP3); có thể chọn tải cả playlist.

**Why this priority**: Là luồng tải chính của bản máy tính ("dán link là xong"); trong tiện ích còn bớt được bước chép–dán.

**Independent Test**: Trên một trang video YouTube, chọn "Tối đa 1080p" và tải; file thu được có độ phân giải ≤ 1080p, phát được trên trình phát mặc định của máy. Lặp lại với "Chỉ lấy âm thanh" ra file MP3.

**Acceptance Scenarios**:

1. **Given** người dùng đang ở trang video được hỗ trợ, **When** bấm Tải trang này với chất lượng "Tốt nhất", **Then** tải bản cao nhất nguồn có, ưu tiên định dạng phát được trên hầu hết máy.
2. **Given** nguồn không có chất lượng đã chọn, **When** tải, **Then** tự lùi xuống mức cao nhất sẵn có và báo cho người dùng.
3. **Given** link là playlist và người dùng bật "Tải cả playlist", **When** tải, **Then** mọi video trong playlist được đưa vào hàng đợi.
4. **Given** link là một trang trung gian chỉ chứa player nhúng, **When** tải, **Then** tiện ích tự tìm ra link video thật rồi tải, không bắt người dùng làm thêm gì.
5. **Given** trang không tải được bằng link, **When** việc tải thất bại, **Then** tiện ích gợi ý ngay: "Phát video trên trang này rồi chọn luồng đã bắt được" (thay cho bảng "cứu cánh" của bản máy tính).

---

### User Story 3 - Hàng đợi, tiến trình và lịch sử tải (Priority: P2)

Người dùng có thể đưa nhiều video vào tải cùng lúc, theo dõi tiến trình (phần trăm, tốc độ, thời gian còn lại) của từng cái, hủy hoặc thử lại từng cái, và nhận thông báo khi xong. Sau khi xong có thể mở file hoặc mở thư mục chứa file. Lịch sử các lần tải được giữ lại để tìm lại hoặc tải lại.

**Why this priority**: Bản máy tính chỉ tải một video mỗi lần; đây là cải tiến "thuận tiện hơn" rõ nhất nhưng không bắt buộc để tiện ích có ích.

**Independent Test**: Đưa 3 video vào hàng đợi, hủy 1 cái giữa chừng; 2 cái còn lại xong, có thông báo, mở file được từ lịch sử.

**Acceptance Scenarios**:

1. **Given** đang có một video tải dở, **When** người dùng thêm video khác, **Then** video mới vào hàng đợi, không phải chờ hay hủy cái cũ.
2. **Given** một tác vụ đang tải, **When** người dùng bấm Hủy, **Then** tác vụ dừng và không để lại file tạm dở dang.
3. **Given** một tác vụ thất bại, **When** người dùng bấm Thử lại, **Then** tác vụ chạy lại với cùng thiết lập và cùng phiên duyệt (nếu phiên còn hiệu lực).
4. **Given** đóng bảng điều khiển hoặc chuyển tab, **When** quay lại, **Then** tiến trình vẫn đúng — việc tải không bị gián đoạn vì đóng bảng điều khiển.
5. **Given** tải xong, **When** người dùng bấm Mở video / Mở thư mục, **Then** file / thư mục được mở; nếu file đã bị xoá hay di chuyển thì báo rõ.

---

### User Story 4 - Tải nhanh ngay trên trang (Priority: P3)

Khi rê chuột lên một video đang hiển thị trên trang, một nút tải nhỏ hiện ở góc video; bấm vào là tải luồng của chính video đó với chất lượng mặc định. Ngoài ra có phím tắt để tải video đang phát của tab hiện tại, và mục chuột phải trên video.

**Why this priority**: Rút ngắn còn đúng một cú bấm, nhưng các luồng P1 đã đủ dùng mà không cần nó.

**Independent Test**: Trên trang có hai video, rê chuột lên video thứ hai và bấm nút tải; file thu được là video thứ hai.

**Acceptance Scenarios**:

1. **Given** trang có nhiều video, **When** bấm nút tải trên một video, **Then** tải đúng luồng của video đó (khớp theo video đang hiển thị, không theo luồng mới nhất).
2. **Given** người dùng tắt nút nổi trong cài đặt, **When** rê chuột lên video, **Then** không có nút nào hiện ra.
3. **Given** tab đang phát video, **When** người dùng bấm phím tắt, **Then** luồng đang phát được đưa vào hàng đợi tải.

---

### User Story 5 - Cài đặt, ngôn ngữ và lọc rác (Priority: P3)

Người dùng chọn thư mục lưu, chất lượng mặc định, ngôn ngữ (Tiếng Việt / English), bật–tắt nút nổi, bật–tắt lọc quảng cáo khỏi danh sách luồng. Thiết lập được nhớ giữa các lần mở trình duyệt.

**Why this priority**: Cần cho trải nghiệm hoàn chỉnh nhưng đã có giá trị mặc định hợp lý.

**Independent Test**: Đổi ngôn ngữ sang English và thư mục lưu; đóng mở lại trình duyệt; mọi chữ hiển thị bằng tiếng Anh và file tải mới vào thư mục mới.

**Acceptance Scenarios**:

1. **Given** người dùng đổi ngôn ngữ, **When** mở lại bảng điều khiển, **Then** mọi chữ hiển thị theo ngôn ngữ mới.
2. **Given** lọc quảng cáo đang bật, **When** trang phát quảng cáo video, **Then** luồng quảng cáo không xuất hiện trong danh sách và không bị chọn.

---

### User Story 6 - Nâng độ phân giải bằng AI (Priority: P3)

Như bản máy tính: người dùng bật "Nâng độ phân giải bằng AI" và chọn đích (1080p / 1440p / 4K). Nếu nguồn đã có sẵn chất lượng đó thì tải thẳng bản gốc; nếu không thì tải rồi nâng cấp, hiện tiến trình và thời gian còn lại, giữ nguyên file gốc.

**Why this priority**: Tính năng nặng, chậm, chỉ ít người cần; tiện ích vẫn đầy đủ giá trị khi chưa có nó.

**Independent Test**: Tải một video 480p với đích 1080p; được file 1080p mới bên cạnh file gốc.

**Acceptance Scenarios**:

1. **Given** máy không đủ điều kiện chạy AI, **When** mở cài đặt, **Then** tuỳ chọn bị vô hiệu kèm lý do.
2. **Given** nguồn đã có sẵn chất lượng đích, **When** tải, **Then** tải thẳng bản đó và báo "không cần AI".

---

### Edge Cases

- **Không phát hiện được luồng nào**: bảng điều khiển hướng dẫn "Bấm ▶ phát video rồi chờ vài giây", không để danh sách trống mà không giải thích.
- **Nội dung có bảo vệ bản quyền kỹ thuật (DRM)** như các dịch vụ phim trả phí: tiện ích báo rõ là không tải được, không tạo ra file hỏng.
- **Link chỉ là một khúc giữa video** (thiếu phần đầu file): phát hiện sau khi tải, xoá file và hướng dẫn chọn lại luồng — không bao giờ giao cho người dùng một file không phát được mà không báo.
- **Phát trực tiếp (livestream)**: tiện ích cho biết đây là luồng trực tiếp và cho phép dừng ghi bất kỳ lúc nào, giữ lại phần đã ghi.
- **Phiên duyệt hết hạn** (đăng xuất, link có hạn dùng) trước khi tải xong hoặc khi thử lại: báo lỗi rõ ràng và gợi ý tải lại trang.
- **Nhiều tab cùng phát video**: mỗi tab có danh sách luồng riêng, không lẫn sang nhau.
- **Tab ẩn danh**: chỉ hoạt động khi người dùng cho phép tiện ích chạy ở chế độ ẩn danh; lịch sử của tab ẩn danh không được lưu.
- **Tên file có dấu tiếng Việt, ký tự đặc biệt hoặc trùng tên file đã có**: tên giữ nguyên dấu; trùng tên thì tự thêm số thứ tự, không ghi đè.
- **Video phát qua script** (đường dẫn kết thúc bằng .php, .aspx...): file lưu ra vẫn là định dạng video đúng (ví dụ .mp4).
- **Hết dung lượng ổ đĩa / không có quyền ghi thư mục**: dừng tác vụ, báo lỗi, xoá file tạm.
- **Đóng trình duyệt khi đang tải**: tác vụ do ứng dụng đồng hành chạy vẫn tiếp tục; tác vụ tải trực tiếp trong trình duyệt (khi không có ứng dụng đồng hành) được đánh dấu "bị gián đoạn" trong lịch sử và có thể thử lại.
- **Ứng dụng đồng hành bị tắt hoặc gỡ giữa chừng**: các tác vụ đang chạy chuyển sang "lỗi" kèm lý do; tiện ích không treo ở trạng thái "đang tải".
- **Bộ máy tải đã cũ** (trang đổi cách phát, tải đột nhiên lỗi): có nút "Cập nhật bộ máy tải" như bản máy tính.

## Requirements *(mandatory)*

### Functional Requirements

**Phát hiện luồng video**

- **FR-001**: Tiện ích MUST tự phát hiện các luồng video và âm thanh mà trang đang tải — kể cả từ khung nhúng thuộc trang khác — và nhận diện theo cả dạng đường dẫn lẫn loại nội dung trả về (vì nhiều luồng không có đuôi file).
- **FR-002**: Tiện ích MUST phân loại mỗi luồng (luồng phân đoạn HLS / DASH, file MP4, âm thanh riêng, trang nhúng) và hiện kèm chất lượng (nếu biết), dung lượng đã thấy, tên miền nguồn.
- **FR-003**: Tiện ích MUST gộp các yêu cầu khúc byte của cùng một file thành một luồng trỏ tới toàn bộ file, và loại bỏ các mảnh lẻ khỏi danh sách.
- **FR-004**: Tiện ích MUST hiện số luồng đã phát hiện của tab hiện tại trên biểu tượng thanh công cụ.
- **FR-005**: Tiện ích MUST tự chọn luồng phù hợp nhất: luồng có hoạt động phát đáng kể gần nhất, hoặc luồng có thời lượng khớp với video lớn nhất đang hiển thị; lựa chọn thủ công của người dùng được giữ cho đến khi việc phát chuyển sang luồng khác.
- **FR-006**: Tiện ích MUST giữ danh sách luồng riêng cho từng tab và xoá danh sách khi tab chuyển sang trang mới.
- **FR-007**: Tiện ích MUST lọc luồng của các máy chủ quảng cáo khỏi danh sách khi tuỳ chọn lọc quảng cáo bật (mặc định bật).
- **FR-008**: Tiện ích MUST tự giải trang trung gian chỉ chứa player nhúng (ví dụ trang video nhúng của Blogger) ra link video thật mà không bắt người dùng thao tác.

**Tải xuống**

- **FR-009**: Tiện ích MUST tải luồng đã chọn bằng chính ngữ cảnh phiên của tab (trang giới thiệu, cookie đăng nhập, nhận dạng trình duyệt) để máy chủ không chặn.
- **FR-010**: Tiện ích MUST tải và ghép các luồng phân đoạn (HLS / DASH) thành một file video phát được.
- **FR-011**: Khi hình và tiếng là hai luồng riêng, tiện ích MUST tự tìm luồng tiếng tương ứng, tải cả hai và ghép thành một file.
- **FR-012**: Người dùng MUST tải được bằng link trang (nút "Tải trang này", mục chuột phải trên liên kết) cho các trang được hỗ trợ trực tiếp, với các mức chất lượng: Tốt nhất (4K nếu có), tối đa 1440p, 1080p, 720p, 480p, và Chỉ âm thanh (MP3).
- **FR-013**: Khi chọn chất lượng, tiện ích MUST ưu tiên định dạng phát được trên hầu hết máy (ở ≤1080p ưu tiên mã hoá phổ biến nhất; trên 1080p ưu tiên mã hoá được hỗ trợ rộng hơn trong số các mã hoá sẵn có), và lùi về mức cao nhất sẵn có khi nguồn không đủ.
- **FR-014**: Người dùng MUST tải được cả playlist bằng một thao tác.
- **FR-015**: File lưu ra MUST có tên lấy theo tiêu đề video, giữ nguyên dấu tiếng Việt, và luôn có đuôi định dạng media đúng — kể cả khi luồng phát qua script (.php, .aspx...).
- **FR-016**: Tiện ích MUST phát hiện file tải về chỉ là một khúc giữa video (không phát được), xoá nó và hướng dẫn người dùng chọn lại luồng.
- **FR-017**: Khi tải bằng link thất bại vì trang không được hỗ trợ, tiện ích MUST gợi ý chuyển sang tải từ luồng đã phát hiện trên chính trang đó.
- **FR-018**: Tiện ích MUST từ chối rõ ràng nội dung có DRM thay vì tạo ra file hỏng.

**Hàng đợi, tiến trình, lịch sử**

- **FR-019**: Người dùng MUST đưa được nhiều tác vụ vào hàng đợi; tiện ích tải song song tối đa một số lượng giới hạn (mặc định 3, chỉnh được) và xếp phần còn lại chờ.
- **FR-020**: Mỗi tác vụ MUST hiện trạng thái (chờ / đang tải / đang ghép / xong / lỗi / đã hủy), phần trăm, tốc độ, thời gian còn lại.
- **FR-021**: Người dùng MUST hủy hoặc thử lại được từng tác vụ; hủy thì không để lại file tạm.
- **FR-022**: Việc tải MUST tiếp tục khi người dùng đóng bảng điều khiển hoặc chuyển tab.
- **FR-023**: Tiện ích MUST thông báo khi một tác vụ xong hoặc lỗi (có thể tắt trong cài đặt).
- **FR-024**: Người dùng MUST mở được file đã tải và thư mục chứa nó từ tiện ích; nếu file không còn thì báo rõ.
- **FR-025**: Tiện ích MUST lưu lịch sử tải (tiêu đề, trang nguồn, thời điểm, chất lượng, vị trí file, kết quả), cho phép tìm, tải lại và xoá lịch sử.
- **FR-026**: Mỗi tác vụ MUST có nhật ký chi tiết xem được, sao chép được và lưu ra file được — để chẩn đoán lỗi như bản máy tính.

**Thao tác nhanh**

- **FR-027**: Tiện ích MUST hiện nút tải nổi trên video đang hiển thị khi rê chuột (bật mặc định, tắt được), tải đúng luồng của chính video đó.
- **FR-028**: Tiện ích MUST có mục chuột phải trên video và trên liên kết, và một phím tắt để tải video đang phát của tab hiện tại.

**Cài đặt & bản địa hoá**

- **FR-029**: Người dùng MUST đặt được: thư mục lưu, chất lượng mặc định, ngôn ngữ (Tiếng Việt mặc định / English), bật–tắt nút nổi, lọc quảng cáo, thông báo, số tác vụ song song. Thiết lập được nhớ lâu dài.
- **FR-030**: Mọi chữ hiển thị MUST có đủ hai thứ tiếng Việt và Anh, đổi ngôn ngữ có hiệu lực ngay.
- **FR-031**: Tiện ích MUST cho phép cập nhật bộ máy tải lên bản mới nhất bằng một thao tác, và báo khi bộ máy tải thiếu hoặc không chạy được kèm hướng dẫn khắc phục.
- **FR-032**: Tiện ích MUST hỗ trợ nâng độ phân giải bằng AI như bản máy tính (đích 1080p / 1440p / 4K; dò nguồn trước, chỉ dùng AI khi nguồn không có sẵn; giữ file gốc; vô hiệu kèm lý do khi máy không đủ điều kiện).

**Kiến trúc tổng thể & phát hành**

- **FR-033**: Tiện ích MUST hoạt động theo mô hình kết hợp: tiện ích phát hiện luồng, hiện giao diện và điều khiển; việc tải, ghép, chuyển đổi và nâng cấp AI do ứng dụng DCDownload cài trên máy (ứng dụng đồng hành) thực hiện, dùng ngữ cảnh phiên tiện ích chuyển sang.
- **FR-033a**: Khi chưa có ứng dụng đồng hành, tiện ích MUST vẫn phát hiện và liệt kê luồng, và tải được trực tiếp các luồng là một file trọn vẹn (ví dụ MP4 đơn); các việc còn lại (tải bằng link trang, luồng phân đoạn, ghép hình–tiếng, MP3, playlist, AI) MUST hiện rõ là cần ứng dụng đồng hành kèm hướng dẫn cài.
- **FR-033b**: Tiện ích MUST phát hiện ứng dụng đồng hành thiếu, không chạy được, hoặc khác phiên bản không tương thích, và hướng dẫn cài hoặc cập nhật.
- **FR-033c**: Các tác vụ đã giao cho ứng dụng đồng hành MUST tiếp tục chạy khi người dùng đóng trình duyệt; mở lại trình duyệt thì tiện ích hiện đúng trạng thái của chúng.
- **FR-034**: Tiện ích MUST được tự phân phối, không qua Chrome Web Store: bộ cài DCDownload đặt sẵn tiện ích và đăng ký ứng dụng đồng hành với các trình duyệt; người dùng nạp tiện ích vào trình duyệt **một lần** theo hướng dẫn từng bước do bộ cài mở ra (trình duyệt trên Windows không cho cài tự động tiện ích ngoài Store). Bản portable có nút trong ứng dụng làm việc đăng ký tương tự. Phiên bản tiện ích đi cùng phiên bản ứng dụng đồng hành trong bộ cài.
- **FR-035**: Tiện ích MUST không gửi lịch sử, link, cookie hay bất kỳ dữ liệu duyệt web nào ra ngoài máy người dùng; ngữ cảnh phiên chỉ dùng cho đúng tác vụ tải của nó và không lưu lại sau khi tác vụ kết thúc.

### Key Entities

- **Luồng phát hiện (Detected Stream)**: một luồng video/âm thanh bắt được trên một tab. Thuộc tính: loại, địa chỉ (đã bỏ tham số khúc byte), chất lượng nếu biết, tổng dung lượng đã thấy, thời điểm hoạt động đáng kể gần nhất, cờ "đang phát", cờ "do người dùng chọn". Thuộc về đúng một tab và một trang.
- **Ngữ cảnh phiên (Session Context)**: trang giới thiệu, cookie, nhận dạng trình duyệt của tab tại lúc bắt luồng. Gắn với một Luồng phát hiện hoặc một Tác vụ tải; không lưu lâu dài.
- **Tác vụ tải (Download Job)**: một lần tải. Thuộc tính: nguồn (link trang hoặc Luồng phát hiện, kèm luồng tiếng nếu có), chất lượng, tuỳ chọn AI, trạng thái, tiến trình, đường dẫn file kết quả, nhật ký.
- **Mục lịch sử (History Entry)**: bản ghi lâu dài của một Tác vụ tải đã kết thúc: tiêu đề, trang nguồn, thời điểm, chất lượng, đường dẫn file, kết quả.
- **Cài đặt (Settings)**: các lựa chọn ở FR-029, dùng chung cho mọi tab.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Từ lúc video đang phát đến lúc bắt đầu tải mất tối đa 2 thao tác (mở bảng điều khiển → Tải xuống) và dưới 5 giây.
- **SC-002**: Trên bộ trang thử gồm ít nhất 20 trang mà chế độ Bắt video của bản máy tính tải được, tiện ích tải thành công ít nhất 95% — không cần đăng nhập lại ở bất kỳ trang nào.
- **SC-003**: Trên các trang có nhiều video, luồng được chọn sẵn đúng là video người dùng đang xem trong ít nhất 90% lần thử.
- **SC-004**: 0% file giao cho người dùng mà không phát được trọn vẹn (khúc giữa, thiếu tiếng, sai đuôi) mà không có cảnh báo.
- **SC-005**: 100% tên file có dấu tiếng Việt giữ đúng dấu.
- **SC-006**: Bảng điều khiển mở và hiển thị danh sách luồng trong dưới 1 giây.
- **SC-007**: Người dùng tải được ít nhất 3 video cùng lúc, mỗi video có tiến trình riêng, hủy một cái không ảnh hưởng các cái khác.
- **SC-008**: Khi lọc quảng cáo bật, không luồng quảng cáo nào trong bộ trang thử xuất hiện ở vị trí được chọn sẵn.
- **SC-009**: Người mới lần đầu dùng tải được video đầu tiên mà không cần đọc hướng dẫn trong ít nhất 9/10 lần thử nghiệm với người dùng.

## Assumptions

- Hỗ trợ các trình duyệt nhân Chromium (Chrome, Edge, Cốc Cốc, Brave) trên Windows — cùng nền tảng với bản máy tính hiện có.
- Bản máy tính DCDownload vẫn được duy trì; tiện ích không thay thế nó.
- Chặn quảng cáo hiển thị trên trang và chặn cửa sổ bật ngầm **không** thuộc phạm vi (bản máy tính cần vì trình duyệt nhúng không có trình chặn quảng cáo; trong trình duyệt thật người dùng đã có lựa chọn riêng). Tiện ích chỉ lọc luồng quảng cáo khỏi danh sách tải.
- Nội dung có DRM nằm ngoài phạm vi; người dùng tự chịu trách nhiệm về bản quyền nội dung họ tải.
- Giới hạn song song mặc định là 3 tác vụ; lịch sử giữ 500 mục gần nhất, xoá được bất kỳ lúc nào.
- Giao diện mặc định tiếng Việt, như bản máy tính.
- Đầy đủ tính năng (US2 với YouTube, FR-010/011 ghép luồng, US6 nâng cấp AI) yêu cầu ứng dụng đồng hành DCDownload; không có nó chỉ còn phát hiện luồng và tải file trọn vẹn (FR-033a).
- Vì tự phân phối, không áp dụng chính sách nội dung của Chrome Web Store; tự cập nhật tiện ích đi theo việc cập nhật bộ cài DCDownload.
