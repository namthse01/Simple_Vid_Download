# Feature Specification: Chuyển video sang điện thoại (Android & iPhone) không cần Internet

**Feature Branch**: `feat/chorme-extension` (chưa tách nhánh riêng)

**Created**: 2026-12-16

**Status**: Draft

**Input**: User description: "khi tải xong rồi tao muốn có thêm bước chuyển video sang điện thoại hoặc androi mà không cần mạng, nghiên cứu các công nghệ đưa đề xuất và thực hiện cho tao"

## Bối cảnh

Tải xong, video nằm trên máy tính. Muốn xem trên điện thoại, người dùng hiện phải tự xoay xở: gửi qua Zalo/Messenger (bị nén, tốn dung lượng mạng di động, giới hạn kích thước), đưa lên Google Drive (cần Internet, chờ tải lên rồi tải xuống), hoặc cắm cáp rồi tự mò thư mục điện thoại trong Explorer.

Tính năng này thêm bước **Gửi sang điện thoại**, dùng được cho **cả Android lẫn iPhone (iOS)**. Video đi thẳng từ máy tính sang điện thoại, giữ nguyên chất lượng, không qua máy chủ nào và **không cần Internet**:

- **Quét mã QR qua Wi-Fi** (đường chính, Android + iPhone): máy tính hiện một mã QR; điện thoại quét bằng camera là tải được video, không phải cài ứng dụng gì. Nếu hai máy không chung mạng Wi-Fi nào, máy tính tự phát một mạng Wi-Fi riêng cho điện thoại vào.
- **Tải thẳng về điện thoại** (Android + iPhone): người dùng chọn đích là điện thoại ngay từ đầu. Máy tính tải video vào chỗ tạm, đưa sang điện thoại qua mã QR, gửi xong thì tự xoá — không có file nào nằm lại trong thư mục của người dùng.
- **Qua cáp USB** (đường phụ, chỉ Android): cắm cáp là chép thẳng vào thư viện video của điện thoại.

## Clarifications

### Session 2026-12-16

- Q: Có dùng được cho cả Android và iOS không? → A: Có. Các đường chính (mã QR, Tải thẳng về điện thoại, Wi-Fi do máy tính phát) chạy như nhau trên Android và iPhone. Cáp USB chỉ là đường phụ cho Android, vì iPhone không cho ghi file qua cáp theo cách thông thường.
- Q: Dùng mã QR thì tiện ích có cần tải video về máy tính nữa không — chỉ cần tạo mã cho điện thoại quét và tải? → A: Máy tính vẫn phải tải, vì phần lớn video bắt được chỉ tải được từ đúng trình duyệt/phiên đã mở trang, nhiều video phải ghép hình với tiếng hoặc ghép từ nhiều đoạn, và điện thoại tự tải từ nguồn thì cần Internet. Nhưng bản trên máy tính chỉ là **bản tạm**, tự xoá sau khi điện thoại nhận xong (User Story 2). Riêng video là một file đơn công khai, tiện ích cho thêm lựa chọn **mã QR chứa link gốc** để điện thoại tự tải bằng mạng của nó, không cần ứng dụng (User Story 7).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Quét mã QR để lấy video đã tải về điện thoại qua Wi-Fi (Priority: P1)

Tải xong, người dùng bấm **📱 Gửi sang điện thoại**. Một cửa sổ hiện mã QR lớn, tên video, dung lượng, kèm hướng dẫn ngắn "Mở camera điện thoại, quét mã". Người dùng quét mã bằng camera của Android hoặc iPhone, điện thoại mở một trang trên trình duyệt có tên video, ảnh thu nhỏ, dung lượng và nút **Tải về**. Bấm là video được lưu vào điện thoại. Cửa sổ trên máy tính hiện tiến độ của từng điện thoại đang nhận (phần trăm, tốc độ) và báo "Đã gửi xong" khi điện thoại nhận đủ.

**Why this priority**: Dùng được cho mọi điện thoại Android và iPhone, không cần cài gì, không cần cáp — chỉ cần hai máy chung một mạng Wi-Fi (kể cả mạng không có Internet). Một mình nó đã giải quyết được nhu cầu chính.

**Independent Test**: Ngắt Internet của router, máy tính và điện thoại cùng nối vào router đó. Tải một video, bấm Gửi sang điện thoại, quét QR bằng một máy Android và một iPhone; cả hai nhận được file trọn vẹn, phát được, dung lượng đúng bằng file trên máy tính.

**Acceptance Scenarios**:

1. **Given** vừa tải xong một video, **When** người dùng bấm Gửi sang điện thoại, **Then** cửa sổ gửi mở ra với mã QR quét được trong vòng 3 giây.
2. **Given** điện thoại (Android hoặc iPhone) và máy tính chung một mạng Wi-Fi không có Internet, **When** điện thoại quét mã và bấm Tải về, **Then** video được lưu vào điện thoại, giữ nguyên tên file và dung lượng.
3. **Given** đang gửi, **When** điện thoại tải, **Then** cửa sổ trên máy tính hiện tiến độ và tốc độ của điện thoại đó, và báo xong khi nhận đủ.
4. **Given** đang gửi một video, **When** điện thoại mất sóng Wi-Fi giữa chừng rồi có lại, **Then** người dùng tải tiếp được mà không phải bắt đầu lại từ đầu (nếu trình duyệt điện thoại hỗ trợ tải tiếp).
5. **Given** cửa sổ gửi đang mở, **When** người dùng đóng nó, **Then** việc chia sẻ dừng ngay: mở lại địa chỉ cũ trên điện thoại không còn lấy được file.
6. **Given** người dùng muốn xem thử trước, **When** bấm vào ảnh thu nhỏ trên trang điện thoại, **Then** video phát ngay trên điện thoại (phát trực tiếp, không cần tải hết).

---

### User Story 2 - Tải thẳng về điện thoại, không giữ file trên máy tính (Priority: P1)

Người dùng chỉ muốn video nằm trên điện thoại. Ở ứng dụng (dán link) hoặc ở tiện ích (luồng đã bắt được trên tab), thay vì **Tải xuống** người dùng bấm **📱 Tải về điện thoại**. Mã QR hiện ra **ngay lập tức**; điện thoại quét trước cũng được, trang trên điện thoại hiện "Máy tính đang tải video… 45%" rồi tự bật nút Tải về khi video sẵn sàng. Điện thoại nhận xong, bản tạm trên máy tính tự xoá.

**Why this priority**: Đúng điều người dùng muốn: tải từ máy tính nhưng đích đến là điện thoại, không làm đầy ổ đĩa máy tính, không phải dọn file sau. Chạy được với mọi loại video mà ứng dụng/tiện ích tải được (kể cả video cần đăng nhập, video tách hình/tiếng, video phát theo đoạn), và điện thoại không cần Internet.

**Independent Test**: Trên một trang video Facebook (hình và tiếng tách riêng), bấm Tải về điện thoại trong tiện ích, quét QR bằng iPhone đang tắt dữ liệu di động; iPhone nhận được video có cả hình lẫn tiếng. Đóng cửa sổ gửi; thư mục tải và thư mục tạm trên máy tính không còn file video đó.

**Acceptance Scenarios**:

1. **Given** người dùng chọn Tải về điện thoại, **When** bắt đầu, **Then** mã QR hiện ngay, không phải chờ tải xong.
2. **Given** điện thoại đã quét khi máy tính còn đang tải, **When** video sẵn sàng, **Then** trang trên điện thoại tự cập nhật sang nút Tải về mà người dùng không phải tải lại trang.
3. **Given** điện thoại đã nhận đủ video, **When** đóng cửa sổ gửi (hoặc phiên gửi tự dừng), **Then** bản tạm trên máy tính bị xoá.
4. **Given** người dùng đổi ý, **When** bấm **Giữ lại trên máy tính** trong cửa sổ gửi, **Then** video được chuyển vào thư mục tải bình thường thay vì bị xoá.
5. **Given** máy tính tải thất bại, **When** điện thoại đang chờ, **Then** trang trên điện thoại báo "Máy tính không tải được video này" và cửa sổ trên máy tính hiện lỗi như khi tải bình thường.
6. **Given** ứng dụng bị tắt đột ngột khi còn bản tạm, **When** ứng dụng mở lại, **Then** các bản tạm còn sót được dọn sạch.

---

### User Story 3 - Máy tính tự phát Wi-Fi khi không có mạng chung (Priority: P2)

Người dùng ở chỗ không có Wi-Fi (trên xe, ở quê, máy tính cắm dây mạng còn điện thoại dùng 4G). Khi mở cửa sổ gửi, DCDownload thấy không có mạng chung nào dùng được và đề nghị **"Phát Wi-Fi từ máy tính"**. Cửa sổ hiện mã QR thứ nhất để điện thoại vào mạng Wi-Fi đó (camera Android và iPhone đều quét là tự kết nối, không phải gõ mật khẩu), rồi mã QR thứ hai để tải video.

**Why this priority**: Là đúng nghĩa "không cần mạng" — không cần cả router. Đặt P2 vì phụ thuộc phần cứng Wi-Fi của máy tính (không phải máy nào cũng phát được) và vì phần lớn người dùng đã có Wi-Fi chung ở nhà.

**Independent Test**: Trên một laptop có Wi-Fi, tắt router, bấm Gửi sang điện thoại → Phát Wi-Fi từ máy tính; một điện thoại Android và một iPhone quét QR mạng, vào được mạng, quét QR thứ hai và nhận được video.

**Acceptance Scenarios**:

1. **Given** máy tính có Wi-Fi phát được và không chung mạng với điện thoại, **When** người dùng chọn Phát Wi-Fi từ máy tính, **Then** cửa sổ hiện tên mạng, mật khẩu và mã QR để vào mạng.
2. **Given** điện thoại đã quét QR mạng, **When** điện thoại vào mạng xong, **Then** cửa sổ tự chuyển sang mã QR tải video (hoặc hiện cả hai mã cùng lúc, có đánh số bước 1, 2).
3. **Given** máy tính không phát được Wi-Fi, **When** người dùng mở cửa sổ gửi, **Then** tuỳ chọn này ẩn hoặc mờ kèm lý do, và cửa sổ gợi ý cách khác: bật điểm phát sóng (hotspot) trên điện thoại rồi cho máy tính vào mạng đó.
4. **Given** đang phát Wi-Fi, **When** người dùng đóng cửa sổ gửi, **Then** mạng Wi-Fi tạm tắt theo, kết nối mạng cũ của máy tính vẫn như trước.
5. **Given** mạng Wi-Fi tạm do máy tính phát, **When** một thiết bị lạ không có mật khẩu thử vào, **Then** không vào được; mỗi lần phát dùng một mật khẩu ngẫu nhiên mới.

---

### User Story 4 - Gửi từ tiện ích trình duyệt (Priority: P2)

Video tải bằng tiện ích trình duyệt cũng gửi được. Trên trang danh sách việc tải của tiện ích, mỗi video đã xong có nút **📱 Gửi sang điện thoại**; trong bảng điều khiển, cạnh nút Tải xuống có **📱 Tải về điện thoại** (User Story 2). Bấm vào thì ứng dụng DCDownload trên máy mở cửa sổ gửi với đúng video đó. Nếu máy chưa cài ứng dụng, tiện ích hiện nút tải ứng dụng như với YouTube, và — khi video là một file đơn công khai — đưa ra lựa chọn mã QR chứa link gốc (User Story 7).

**Why this priority**: Tiện ích là cách người dùng bắt video nhiều nhất, nên phải gửi được từ đó. Nhưng trình duyệt không tự phát mạng hay cho điện thoại kết nối vào được, nên phần gửi phải nhờ ứng dụng.

**Independent Test**: Tải một video bằng tiện ích, bấm Gửi sang điện thoại trên trang danh sách; cửa sổ gửi của ứng dụng mở ra với đúng video, điện thoại quét QR nhận được file.

**Acceptance Scenarios**:

1. **Given** ứng dụng đã cài, **When** bấm Gửi sang điện thoại trên một video tải xong bằng tiện ích, **Then** cửa sổ gửi của ứng dụng mở ra với đúng file đó.
2. **Given** ứng dụng đã cài, **When** bấm Tải về điện thoại trên một luồng đã bắt, **Then** mã QR hiện ngay và video không còn nằm trong thư mục Tải xuống sau khi điện thoại nhận xong (trừ khi người dùng chọn giữ lại).
3. **Given** ứng dụng chưa cài, **When** bấm một trong hai nút, **Then** tiện ích báo cần ứng dụng, hiện nút tải ứng dụng, và hiện lựa chọn mã QR link gốc nếu video đủ điều kiện.
4. **Given** file đã bị xoá hoặc di chuyển sau khi tải, **When** bấm Gửi sang điện thoại, **Then** báo "Không tìm thấy file" thay vì mở cửa sổ trống.

---

### User Story 5 - Gửi nhiều video một lần (Priority: P3)

Người dùng tải cả playlist hoặc nhiều video liền nhau và muốn chuyển hết sang điện thoại. Từ danh sách đã tải, chọn nhiều video rồi bấm Gửi sang điện thoại; trang trên điện thoại liệt kê tất cả, có nút **Tải tất cả** và nút tải từng video. Tải về điện thoại cả playlist cũng được: video nào xong trước thì sẵn sàng trên trang trước.

**Why this priority**: Tiện cho người tải playlist, nhưng gửi từng video vẫn dùng được, nên không chặn bản đầu.

**Independent Test**: Tải một playlist 5 video, chọn cả 5, gửi qua QR; điện thoại tải về đủ 5 file.

**Acceptance Scenarios**:

1. **Given** người dùng chọn nhiều video, **When** gửi qua QR, **Then** trang trên điện thoại liệt kê đủ các video với tên, dung lượng, và tổng dung lượng.
2. **Given** trang có nhiều video, **When** người dùng bấm Tải tất cả, **Then** điện thoại lần lượt nhận đủ các file.
3. **Given** cửa sổ gửi đang mở, **When** người dùng kéo thêm một file video từ Explorer vào, **Then** video đó được thêm vào danh sách gửi.

---

### User Story 6 - Cắm cáp USB, chép thẳng vào điện thoại Android (Priority: P3)

Đường phụ cho Android. Người dùng cắm điện thoại Android vào máy tính bằng cáp. Trong cửa sổ gửi, mục **Qua cáp USB** hiện tên điện thoại (ví dụ "Galaxy A54"). Bấm **Chép vào điện thoại**, video được chép vào thư mục video của điện thoại với thanh tiến độ; xong là mở thư viện ảnh/video trên điện thoại thấy ngay.

**Why this priority**: Nhanh và ổn định nhất cho file lớn, nhưng chỉ cho Android và cần cáp; đường QR đã phủ cả Android và iPhone, nên đây là phần thêm.

**Independent Test**: Cắm một máy Android ở chế độ "Truyền tệp", chọn video 1 GB, chép; video xuất hiện trong ứng dụng Thư viện / Google Photos của điện thoại và phát được.

**Acceptance Scenarios**:

1. **Given** điện thoại Android đã cắm cáp và đã cho phép truyền tệp, **When** người dùng mở cửa sổ gửi, **Then** điện thoại hiện trong danh sách thiết bị trong vòng 5 giây.
2. **Given** điện thoại cắm cáp nhưng đang ở chế độ "Chỉ sạc", **When** người dùng mở cửa sổ gửi, **Then** cửa sổ hướng dẫn kéo thanh thông báo trên điện thoại và chọn "Truyền tệp", rồi tự phát hiện lại khi người dùng làm xong.
3. **Given** điện thoại đang khoá màn hình, **When** chép, **Then** cửa sổ báo cần mở khoá điện thoại thay vì báo lỗi khó hiểu.
4. **Given** đã chép xong, **When** người dùng mở thư viện ảnh/video trên điện thoại, **Then** video có ở đó (trong một album/thư mục tên DCDownload).
5. **Given** điện thoại đã có file trùng tên, **When** chép, **Then** không ghi đè file cũ mà đặt tên mới (thêm số thứ tự).
6. **Given** cắm iPhone, **When** người dùng mở cửa sổ gửi, **Then** cửa sổ nói rõ iPhone dùng đường mã QR và đưa người dùng sang đó.

---

### User Story 7 - Mã QR chứa link gốc, điện thoại tự tải bằng mạng của nó (Priority: P3)

Dành cho người chỉ cài tiện ích, không cài ứng dụng. Khi luồng đã bắt là **một file video đơn mở được công khai** (không cần đăng nhập, không bị khoá vào trang, có cả hình lẫn tiếng trong một file), bảng điều khiển của tiện ích có thêm **📱 Mở trên điện thoại**: hiện một mã QR chứa link gốc của video. Điện thoại (Android hoặc iPhone) quét mã và tự tải từ trang nguồn bằng Wi-Fi/4G của nó — máy tính không tải gì cả.

**Why this priority**: Rất tiện khi dùng được và không cần ứng dụng, nhưng **cần điện thoại có Internet** và chỉ hợp với một phần nhỏ video, nên chỉ là đường phụ.

**Independent Test**: Trên một trang có video MP4 công khai, mở bảng điều khiển của tiện ích (không cài ứng dụng), bấm Mở trên điện thoại, quét bằng iPhone có 4G; video mở và tải được trên iPhone. Trên một trang Facebook, nút này không hiện (hoặc mờ kèm lý do).

**Acceptance Scenarios**:

1. **Given** luồng là file đơn công khai, **When** người dùng bấm Mở trên điện thoại, **Then** mã QR chứa link video hiện ngay trong tiện ích, kèm lưu ý "Điện thoại cần có Internet".
2. **Given** luồng cần đăng nhập/bị khoá vào trang, phát theo đoạn, hoặc tách hình và tiếng, **When** người dùng mở bảng điều khiển, **Then** nút này không dùng được, kèm lý do ngắn và gợi ý Tải về điện thoại (cần ứng dụng).
3. **Given** link gốc hết hạn trước khi điện thoại quét, **When** điện thoại mở link, **Then** người dùng thấy lỗi từ trang nguồn; tiện ích đã cảnh báo trước rằng link có thể hết hạn sau ít phút.

---

### Edge Cases

- **Tường lửa Windows chặn**: lần đầu chia sẻ, Windows có thể hỏi cho phép kết nối. Nếu điện thoại quét mã mà không vào được trang trong ~20 giây, cửa sổ hiện hướng dẫn cụ thể (cho phép DCDownload trên mạng Riêng tư / đổi mạng sang Riêng tư) và nút thử lại.
- **Mạng chặn các máy nói chuyện với nhau** (Wi-Fi khách, Wi-Fi quán cà phê có "cách ly thiết bị"): điện thoại không vào được dù chung mạng → cửa sổ gợi ý Phát Wi-Fi từ máy tính, hotspot điện thoại, hoặc cáp USB (Android).
- **Máy tính có nhiều mạng** (Wi-Fi + dây + VPN + máy ảo): mã QR phải trỏ tới địa chỉ mà điện thoại tới được; nếu không chắc, cửa sổ cho đổi sang mạng khác bằng một lựa chọn đơn giản (theo tên mạng, không phải địa chỉ số).
- **Mạng đang là "Công cộng"** trên Windows: cảnh báo rằng người khác cùng mạng có thể thấy trang nếu biết địa chỉ (có mã bí mật), khuyên dùng Phát Wi-Fi từ máy tính.
- **Video điện thoại không phát được** (ví dụ định dạng mà iPhone không đọc): trang trên điện thoại và cửa sổ gửi cảnh báo trước, đề nghị **"Chuyển sang định dạng phổ thông rồi gửi"**; video chuyển đổi là một file mới, file gốc giữ nguyên. Với Tải về điện thoại, ứng dụng ưu tiên chọn ngay từ đầu định dạng phát được trên cả Android và iPhone.
- **File rất lớn** (nhiều GB): hiện thời gian ước tính; với Tải về điện thoại, kiểm tra chỗ trống trên máy tính cho bản tạm; với USB, kiểm tra dung lượng trống của điện thoại trước khi chép.
- **iPhone**: Safari lưu file vào ứng dụng Tệp chứ không vào Ảnh → trang trên iPhone hướng dẫn ngắn "Mở Tệp → giữ video → Lưu video" (hoặc dùng nút chia sẻ có sẵn của trình duyệt).
- **Nhiều điện thoại cùng lúc**: nhiều điện thoại quét cùng một mã vẫn tải được song song; cửa sổ hiện từng điện thoại riêng. Với Tải về điện thoại, bản tạm chỉ bị xoá khi phiên gửi kết thúc, không phải ngay khi điện thoại đầu tiên nhận xong.
- **Video đang phát trực tiếp (live)**: Tải về điện thoại chỉ gửi được sau khi người dùng bấm Dừng ghi.
- **Rút cáp giữa chừng**: dừng ngay, báo lỗi rõ ràng, không để lại file dở trên điện thoại (hoặc xoá file dở khi cắm lại).
- **Máy tính ngủ / màn hình khoá trong khi gửi**: không cho máy ngủ khi đang có điện thoại tải dở.
- **Không còn ai tải**: chia sẻ tự dừng sau 15 phút không có điện thoại nào kết nối, để file không bị bỏ ngỏ trên mạng.
- **Tên file tiếng Việt có dấu / ký tự đặc biệt**: tên lưu trên điện thoại vẫn giữ đúng dấu.

## Requirements *(mandatory)*

### Functional Requirements

**Chung**

- **FR-001**: Sau khi tải xong, màn hình kết quả của ứng dụng MUST có nút **Gửi sang điện thoại** cạnh nút Mở video, mở cửa sổ gửi với video vừa tải.
- **FR-002**: Các đường gửi qua mạng cục bộ (mã QR, Tải về điện thoại, Wi-Fi do máy tính phát) và qua cáp MUST hoạt động khi máy tính và điện thoại không có Internet (riêng Tải về điện thoại thì máy tính cần Internet để tải video từ nguồn); video MUST đi trực tiếp giữa hai máy, không qua bất kỳ máy chủ bên ngoài nào.
- **FR-003**: Video MUST đến điện thoại nguyên vẹn: cùng dung lượng, cùng nội dung với file trên máy tính, không nén lại (trừ khi người dùng chủ động chọn chuyển định dạng, FR-022).
- **FR-004**: Mọi chữ trên cửa sổ gửi và trên trang điện thoại MUST có đủ tiếng Việt và tiếng Anh, theo ngôn ngữ đang chọn trong ứng dụng.
- **FR-005**: Người dùng MUST thêm được video khác vào danh sách gửi: chọn từ các video đã tải, hoặc kéo file từ Explorer vào cửa sổ.
- **FR-005a**: Mọi tính năng ở mức P1 và P2 MUST dùng được như nhau trên Android (10 trở lên) và iPhone (iOS 15 trở lên), chỉ bằng camera và trình duyệt có sẵn của điện thoại.

**Qua Wi-Fi bằng mã QR**

- **FR-006**: Cửa sổ gửi MUST hiện mã QR chứa địa chỉ trang tải trên mạng cục bộ, kèm địa chỉ dạng chữ để gõ tay khi không quét được.
- **FR-007**: Trang trên điện thoại MUST mở được bằng trình duyệt có sẵn của Android và iPhone, không cần cài ứng dụng; trang MUST hiện tên, dung lượng, ảnh thu nhỏ (nếu có) và nút tải cho từng video.
- **FR-008**: Trang MUST cho xem thử video ngay trên điện thoại, tua được, không cần tải hết trước.
- **FR-009**: Việc tải MUST tải tiếp được sau khi bị ngắt, với trình duyệt hỗ trợ tải tiếp.
- **FR-010**: Địa chỉ chia sẻ MUST chứa một mã bí mật ngẫu nhiên mới cho mỗi phiên gửi; yêu cầu không có mã đúng MUST bị từ chối. Chỉ những video trong danh sách gửi mới lấy được — không duyệt được thư mục hay file nào khác trên máy.
- **FR-011**: Việc chia sẻ MUST dừng khi đóng cửa sổ gửi, và tự dừng sau 15 phút không có điện thoại nào kết nối (không tính thời gian máy tính còn đang tải ở chế độ Tải về điện thoại).
- **FR-012**: Cửa sổ gửi MUST hiện từng điện thoại đang nhận (tên trình duyệt/loại máy nếu biết), tiến độ, tốc độ và trạng thái xong.
- **FR-013**: Khi máy tính có nhiều mạng, ứng dụng MUST tự chọn mạng mà điện thoại có khả năng tới được nhất (ưu tiên Wi-Fi/dây trong nhà, bỏ qua VPN và mạng ảo) và cho người dùng đổi mạng theo tên.
- **FR-014**: Nếu điện thoại chưa vào được trang sau một khoảng thời gian, cửa sổ MUST đưa hướng dẫn xử lý (tường lửa, mạng Công cộng, cách ly thiết bị) và gợi ý đường khác.
- **FR-015**: Máy tính MUST không ngủ khi đang có điện thoại tải dở.

**Tải thẳng về điện thoại**

- **FR-026**: Ứng dụng (khi dán link) và tiện ích (với luồng đã bắt) MUST có lựa chọn **Tải về điện thoại** bên cạnh Tải xuống, dùng cùng tuỳ chọn chất lượng như tải thường.
- **FR-027**: Mã QR MUST hiện ngay khi bắt đầu; trang trên điện thoại MUST hiện tiến độ máy tính đang tải và tự chuyển sang nút Tải về khi video sẵn sàng, hoặc hiện lỗi nếu máy tính tải thất bại.
- **FR-028**: Video tải ở chế độ này MUST được giữ ở chỗ tạm, không nằm trong thư mục tải của người dùng; MUST bị xoá khi phiên gửi kết thúc, trừ khi người dùng bấm **Giữ lại trên máy tính** (khi đó video được chuyển vào thư mục tải).
- **FR-029**: Bản tạm còn sót do ứng dụng bị tắt đột ngột MUST được dọn khi ứng dụng mở lại.
- **FR-030**: Ở chế độ này, ứng dụng MUST ưu tiên chọn định dạng phát được trên cả Android và iPhone.

**Phát Wi-Fi từ máy tính**

- **FR-016**: Khi máy tính phát được Wi-Fi, cửa sổ gửi MUST có tuỳ chọn tạo một mạng Wi-Fi tạm, mật khẩu ngẫu nhiên mới mỗi lần, hiện mã QR để điện thoại (Android và iPhone) vào mạng bằng camera, không cần gõ mật khẩu, cùng tên mạng/mật khẩu dạng chữ.
- **FR-017**: Mạng tạm MUST tắt khi đóng cửa sổ gửi hoặc khi việc chia sẻ tự dừng, và kết nối mạng cũ của máy tính MUST không bị mất vì tính năng này.
- **FR-018**: Khi máy tính không phát được Wi-Fi, tuỳ chọn này MUST ẩn/mờ kèm lý do, và cửa sổ MUST hướng dẫn cách dùng hotspot của điện thoại thay thế.

**Qua cáp USB (chỉ Android)**

- **FR-019**: Cửa sổ gửi MUST liệt kê các điện thoại Android đang cắm cáp ở chế độ truyền tệp, tự cập nhật khi cắm/rút, và hướng dẫn bật chế độ truyền tệp khi điện thoại đang ở chế độ chỉ sạc. Khi cắm iPhone, cửa sổ MUST chỉ sang đường mã QR.
- **FR-020**: Chép qua USB MUST đặt video vào thư mục video của điện thoại, trong thư mục con DCDownload, sao cho video hiện trong thư viện ảnh/video; MUST không ghi đè file trùng tên; MUST kiểm tra dung lượng trống trước khi chép.
- **FR-021**: Chép qua USB MUST có thanh tiến độ, huỷ được, và không để lại file dở trên điện thoại khi bị huỷ hoặc rút cáp (nếu điện thoại còn kết nối để xoá).

**Định dạng phát được trên điện thoại**

- **FR-022**: Trước khi gửi, ứng dụng MUST nhận ra video có định dạng mà điện thoại phổ biến (đặc biệt iPhone) có thể không phát được, cảnh báo và cho chọn "Chuyển sang định dạng phổ thông rồi gửi"; bản chuyển đổi là file mới cạnh file gốc.

**Tiện ích trình duyệt**

- **FR-023**: Trang danh sách việc tải của tiện ích MUST có nút Gửi sang điện thoại cho mỗi video đã xong, và bảng điều khiển MUST có nút Tải về điện thoại (FR-026); cả hai nhờ ứng dụng DCDownload làm phần gửi. Không có ứng dụng → báo cần ứng dụng, hiện nút tải ứng dụng như với YouTube, và hiện lựa chọn mã QR link gốc nếu đủ điều kiện (FR-031).
- **FR-024**: Ứng dụng MUST chỉ nhận lời mời gửi cho những file thực sự là kết quả tải (của ứng dụng hoặc của tiện ích) — một trang web không thể nhờ tiện ích chia sẻ một file tuỳ ý trên máy.
- **FR-031**: Tiện ích MUST cho tạo mã QR chứa link gốc (**Mở trên điện thoại**) chỉ khi luồng là một file video đơn có cả hình và tiếng, mở được mà không cần phiên đăng nhập hay trang gốc của người dùng; các trường hợp khác MUST hiện lý do không dùng được. Màn hình mã QR MUST ghi rõ điện thoại cần Internet và link có thể hết hạn.
- **FR-032**: Mã QR link gốc MUST chỉ chứa link video, không chứa thông tin đăng nhập, cookie hay thông tin trang người dùng đang xem.

**Riêng tư**

- **FR-025**: Mã bí mật, tên mạng, mật khẩu Wi-Fi tạm MUST không được ghi vào nhật ký, lịch sử hay bất kỳ file cài đặt nào; nhật ký chỉ ghi số lượng, dung lượng, thời gian và lỗi.

### Key Entities

- **Phiên gửi**: một lần mở cửa sổ gửi. Có danh sách video, mã bí mật, đường đang dùng (mạng chung / Wi-Fi tạm / USB), chế độ (gửi file đã tải / tải về điện thoại), thời điểm hoạt động gần nhất, trạng thái (đang chuẩn bị / đang chia sẻ / đã dừng). Kết thúc khi đóng cửa sổ hoặc hết thời gian chờ.
- **Video gửi**: một file trong phiên gửi. Có tên hiển thị, dung lượng, ảnh thu nhỏ (nếu có), cờ "có thể không phát được trên điện thoại", cờ "bản tạm" (xoá khi phiên kết thúc trừ khi được giữ lại), trạng thái sẵn sàng (đang tải về máy tính x% / sẵn sàng / lỗi).
- **Điện thoại nhận**: một thiết bị đang tải qua Wi-Fi hoặc đang cắm cáp. Có tên/loại máy (nếu biết), video đang nhận, số byte đã nhận, tốc độ, trạng thái.
- **Mạng Wi-Fi tạm**: mạng do máy tính phát trong một phiên gửi. Có tên mạng, mật khẩu ngẫu nhiên, số thiết bị đang vào; sống không lâu hơn phiên gửi.
- **Mã QR link gốc**: chỉ có trong tiện ích; chứa link video gốc và lý do đủ/không đủ điều kiện; không lưu lại sau khi đóng bảng điều khiển.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Từ lúc bấm Gửi sang điện thoại đến lúc điện thoại bắt đầu nhận video, người dùng mất dưới 30 giây và không quá 3 thao tác trên điện thoại (quét mã, bấm tải, xác nhận lưu nếu trình duyệt hỏi) khi đã chung mạng.
- **SC-002**: Qua Wi-Fi chung trong nhà (Wi-Fi 5 trở lên, hai máy cách router dưới 10 m), một video 1 GB sang tới điện thoại trong dưới 3 phút.
- **SC-003**: Qua cáp USB, một video 1 GB chép xong vào điện thoại Android trong dưới 2 phút.
- **SC-004**: 100% lần gửi thành công cho file giống hệt bản gốc trên máy tính (cùng dung lượng, cùng nội dung).
- **SC-005**: Đường mã QR và Tải về điện thoại hoạt động với trình duyệt mặc định trên Android 10 trở lên và iPhone iOS 15 trở lên, mà không cần cài ứng dụng nào; mọi kịch bản kiểm thử P1 đều được chạy trên ít nhất một máy Android và một iPhone.
- **SC-006**: Các kịch bản P1 và P2 chạy được khi điện thoại không có Internet (máy tính chỉ cần Internet trong lúc tải video từ nguồn ở chế độ Tải về điện thoại).
- **SC-007**: Sau khi đóng cửa sổ gửi, mọi địa chỉ chia sẻ cũ trả về lỗi trong vòng 2 giây, mạng Wi-Fi tạm (nếu có) biến mất khỏi danh sách Wi-Fi của điện thoại trong vòng 30 giây, và không còn bản tạm nào trên máy tính (trừ video người dùng chọn giữ lại).
- **SC-008**: Ít nhất 9/10 người dùng thử lần đầu tự chuyển được video sang điện thoại mà không cần hướng dẫn ngoài những gì hiện trên màn hình.

## Assumptions

- "Không cần mạng" được hiểu là **điện thoại không cần Internet** và việc chuyển giữa hai máy không đi qua Internet. Hai máy vẫn cần nối với nhau theo một trong ba cách: chung một mạng Wi-Fi/LAN (có hay không có Internet đều được), mạng Wi-Fi tạm do máy tính phát, hoặc cáp USB (Android). Ở chế độ Tải về điện thoại, máy tính tất nhiên cần Internet để lấy video từ nguồn.
- Mã QR chứa link gốc (User Story 7) là ngoại lệ có chủ đích: cần điện thoại có Internet, chỉ là đường phụ cho người không cài ứng dụng.
- Phần lớn video mà tiện ích bắt được không tải được từ điện thoại bằng link gốc: link chỉ dùng được trong đúng trình duyệt/phiên đã mở trang, hoặc video phải ghép hình với tiếng hay ghép từ nhiều đoạn. Vì vậy đường chính vẫn là máy tính tải rồi chuyển qua mạng cục bộ.
- Chỉ chiều **máy tính → điện thoại**. Gửi video từ điện thoại về máy tính nằm ngoài phạm vi.
- Đường mã QR không yêu cầu cài ứng dụng trên điện thoại. Các ứng dụng chuyển file chuyên dụng (LocalSend, Quick Share/Nearby Share) không phải là đường chính của bản này; Bluetooth bị loại vì quá chậm cho video (1 GB mất hàng chục phút) và iPhone không nhận file qua Bluetooth.
- Chép qua cáp chỉ hỗ trợ Android ở chế độ "Truyền tệp"; không yêu cầu bật chế độ nhà phát triển hay gỡ lỗi USB. iPhone không nhận ghi file qua cáp theo cách thông thường, nên iPhone dùng đường mã QR.
- Phát Wi-Fi từ máy tính phụ thuộc vào card Wi-Fi và Windows; máy bàn không có Wi-Fi sẽ không có tuỳ chọn này. Khi máy tính đang nối Wi-Fi, việc phát mạng tạm có thể làm chậm kết nối cũ trong lúc gửi — chấp nhận được, nhưng không được làm mất kết nối cũ.
- Trên iPhone, video tải bằng trình duyệt vào ứng dụng Tệp; người dùng tự lưu sang Ảnh nếu muốn (trang hướng dẫn cách làm). Trên Android, video tải về nằm trong thư mục Tải xuống và hiện trong thư viện.
- Phần gửi qua mạng cục bộ nằm trong ứng dụng máy tính. Tiện ích chỉ chuyển lời mời sang ứng dụng qua kênh đã có (như với YouTube), vì trình duyệt không tự phát Wi-Fi hay cho điện thoại kết nối vào được. Không có ứng dụng, tiện ích chỉ có đường mã QR link gốc.
- Ở chế độ Tải về điện thoại, điện thoại nhận video sau khi máy tính tải xong toàn bộ (không truyền dở dang trong lúc đang tải), để file nhận được luôn trọn vẹn và tải tiếp được.
- Ngưỡng tự dừng 15 phút không có kết nối là mặc định hợp lý, chưa cần cho người dùng chỉnh.
- Chuyển sang "định dạng phổ thông" dùng bộ xử lý video đã có sẵn trong ứng dụng; không thêm thành phần cài đặt mới cho người dùng.
