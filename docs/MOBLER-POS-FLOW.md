# Luồng vận hành POS cho Mobler

> Tài liệu thiết kế luồng mục tiêu cho POS Mobler, dựa trên các màn hình/API đang có và kế hoạch `docs/POS-PLAN.md`. Đây là đặc tả triển khai, không khẳng định toàn bộ luồng đã có trong sản phẩm.

## Nguyên tắc thiết kế

1. **Một đơn hàng là nguồn dữ liệu chung** cho quầy, bếp, thanh toán, báo cáo và kết nối khách Mobler.
2. **Đặt bàn và POS liên kết được nhưng không phụ thuộc nhau.** Khách chỉ đặt bàn vẫn check-in và nhận quyền lợi Mobler; khách vãng lai vẫn mua hàng mà không cần tài khoản.
3. **Giá do máy chủ tính từ menu đã lưu.** Lưu bản chụp tên, giá, lựa chọn món, giảm giá, thuế/phí và tiền tệ trên từng đơn; sửa menu sau này không đổi đơn cũ.
4. **Không sửa/xoá giao dịch đã thanh toán để làm mất dấu tiền.** Huỷ món/đơn cần lý do và lịch sử; hoàn tiền là giao dịch đảo có liên kết giao dịch gốc.
5. **Tách giao nhận đơn khỏi thu tiền.** Đơn có thể gửi bếp trước, thanh toán sau; chỉ giao dịch đã xác nhận mới ghi nhận là doanh thu đã thu.
6. **Tích hợp ngoài qua adapter.** PSP, hoá đơn điện tử và máy in có thể thay nhà cung cấp mà không viết lại luồng đơn hàng.

## Luồng tổng quát

```mermaid
flowchart TD
  A[Nhân viên đăng nhập bằng PIN] --> B[Mở ca và nhập tiền đầu ca]
  B --> C{Loại phục vụ}
  C -->|Đặt bàn Mobler| D[Mở booking và gắn bàn / lượt phục vụ]
  C -->|Khách tại quán| E[Mở bàn hoặc tạo đơn tại quầy]
  C -->|Mang đi / xếp hàng| F[Tạo đơn mang đi hoặc phiếu chờ]
  D --> G[Thêm món, tuỳ chọn, ghi chú]
  E --> G
  F --> G
  G --> H[Máy chủ xác thực menu và tính tổng]
  H --> I{Gửi chế biến?}
  I -->|Có| J[Tạo phiếu KDS theo trạm và hàng đợi in]
  I -->|Chưa| K[Lưu nháp]
  J --> L[KDS: mới → nhận → sẵn sàng → đã giao]
  K --> M[Thanh toán]
  L --> M
  M --> N[Thu tiền: tiền mặt / PSP / chia phương thức]
  N --> O[Phát hành hoá đơn điện tử và biên nhận]
  O --> P[Đóng đơn, ghi sổ giao dịch và báo cáo]
  P --> Q{Đơn gắn khách/booking?}
  Q -->|Có| R[Cập nhật lịch sử CRM và quyền lợi Mobler]
  Q -->|Không| S[Giữ đơn walk-in ẩn danh]
  P --> T[Đóng ca, đếm tiền và đối soát]
```

## Luồng chi tiết

## Ba hành trình khách hàng

### A. Khách đặt bàn trước qua Mobler

**Mục tiêu:** booking là nguồn giữ chỗ; POS gắn đơn ăn uống vào booking khi khách tới. Đặt bàn không tự thu tiền cọc và không tự biến thành giao dịch đã thanh toán.

```mermaid
sequenceDiagram
  actor Khach as Khách hàng
  participant App as Mobler Customer
  participant API as Mobler API
  participant Quay as Nhân viên / POS
  participant Bep as KDS / Bếp
  Khach->>App: Chọn quán, ngày giờ, số khách, bàn (nếu có)
  App->>API: Gửi yêu cầu đặt bàn
  API->>API: Kiểm tra giờ mở cửa, bàn và trùng lịch
  API-->>App: pending hoặc confirmed + mã booking/QR
  Quay-->>API: Nhận booking realtime, xác nhận/từ chối
  Khach->>Quay: Đến quán, đưa mã booking/QR
  Quay->>API: Quét QR, xác nhận booking đúng quán/khách
  API-->>Quay: Booking arrived + thông tin bàn/khách
  Quay->>API: Mở table session, gắn booking và tạo order
  Quay->>Bep: Gửi món theo đợt / theo trạm
  Bep-->>Quay: Món sẵn sàng / đã giao
  Quay->>API: Thu tiền, ghi payment, yêu cầu hoá đơn
  API-->>App: Lịch sử giao dịch / trạng thái booking
  Quay->>API: Hoàn tất lượt ghé thăm
  API-->>App: Cập nhật quyền lợi Mobler theo chính sách
```

**Bước của khách:**

1. Chọn quán Mobler, ngày/giờ, số người và bàn nếu cho phép chọn bàn; thêm ghi chú hoặc voucher đủ điều kiện.
2. Gửi yêu cầu. App hiển thị `pending` nếu quán cần duyệt hoặc `confirmed` nếu quán bật tự xác nhận; trả mã booking/QR và trạng thái rõ ràng.
3. Khi đến, mở booking trong app và đưa QR/mã cho nhân viên. Nếu đến trễ/đổi số khách, báo nhân viên cập nhật booking.
4. Xem lại đơn, thanh toán tại quán, nhận biên nhận/hoá đơn theo tích hợp được bật.

**Bước của nhân viên:**

1. Booking mới hiện trong màn đặt bàn realtime. Nhân viên xác nhận/từ chối; thao tác ghi lý do khi từ chối.
2. Khi khách tới, quét QR hoặc tìm booking; API xác nhận booking thuộc đúng quán và chưa bị huỷ/đã check-in. Chỉ sau bước này booking chuyển `arrived`.
3. Mở phiên bàn (`table_session`) gắn `booking_id`, số khách và nhân viên phụ trách. Nếu booking chưa có bàn cố định, chọn bàn còn trống; nếu đổi bàn, ghi lịch sử chuyển.
4. POS tạo order gắn `booking_id`, `table_session_id` và `customer_id` đã xác thực (nếu có). Nhân viên thêm món/tuỳ chọn/ghi chú rồi gửi bếp từng đợt.
5. Bếp nhận ticket, cập nhật trạng thái từng món; phục vụ đánh dấu đã giao. Thêm món sau đó tạo ticket mới, không gửi lại món cũ.
6. Thu tiền qua một hoặc nhiều phương thức. Booking hiện tại có thể chứa pre-order, nhưng trạng thái thanh toán của pre-order phải được đối soát riêng để tránh thu trùng; không coi lựa chọn `payment_method` trên booking là tiền đã nhận.
7. Khi khách rời đi, nhân viên hoàn tất booking theo trạng thái hiện có; order và payment vẫn giữ trạng thái riêng. Quyền lợi/review/Passport chỉ cấp theo rule hiện có và sự kiện check-in + hoàn tất, không lấy việc có POS order làm điều kiện bắt buộc.

**Ngoại lệ cần xử lý:** khách không đến → no-show/huỷ theo chính sách; khách đến nhưng không gọi món → vẫn ghi nhận visit nếu quy trình Mobler xác nhận hoàn tất; booking bị huỷ nhưng còn đơn chưa thanh toán → đóng/huỷ đơn có lý do; khách đổi bàn → chuyển phiên bàn, giữ nguyên booking/order history.

### B. Khách đến ăn tại chỗ, không đặt trước

**Mục tiêu:** phục vụ nhanh như walk-in; nếu khách muốn thì nối giao dịch với tài khoản Mobler, nếu không vẫn bán được dưới dạng khách ẩn danh.

```mermaid
flowchart TD
  A[Khách đến quán] --> B{Có bàn ngay?}
  B -->|Có| C[Nhân viên chọn bàn và mở table session]
  B -->|Không| D[Đưa vào hàng chờ, ghi số người và thông tin liên hệ tuỳ chọn]
  D --> E[Bàn sẵn sàng, gọi khách]
  E --> C
  C --> F{Khách có tài khoản Mobler?}
  F -->|Có / muốn nối tài khoản| G[Quét QR hoặc tìm khách, xác minh]
  F -->|Không| H[Tiếp tục walk-in ẩn danh]
  G --> I[Tạo order dine-in gắn phiên bàn]
  H --> I
  I --> J[Chọn món, modifier, ghi chú, gửi bếp]
  J --> K[Bếp làm và phục vụ giao món]
  K --> L{Gọi thêm?}
  L -->|Có| J
  L -->|Không| M[Thanh toán toàn phần / chia món / chia người]
  M --> N[Payment ledger + hoá đơn + đóng order]
  N --> O[Đóng table session, dọn bàn, bàn về trạng thái trống]
  N --> P[Nếu có khách Mobler: cập nhật CRM/quyền lợi theo rule]
```

**Bước của nhân viên:**

1. Chọn `Dine-in / Khách tại chỗ`. Nếu có bàn, mở session bằng bàn trên sơ đồ; nếu chưa có, đưa khách vào hàng chờ với số người, thời điểm đến và thông tin liên hệ tuỳ chọn.
2. Khi có bàn, gọi khách và chuyển từ hàng chờ sang session bàn. Hàng chờ có thứ tự và thời gian chờ dự kiến; không tạo booking giả.
3. Hỏi khách có muốn nối tài khoản Mobler không. Quét QR/mã khách để xác thực; nếu từ chối thì tiếp tục walk-in, không chặn việc gọi món.
4. Tạo order dine-in gắn `table_session_id`; thêm món, size, modifier, mức đường/đá, ghi chú và yêu cầu dị ứng. Hiển thị tổng tạm tính trước khi gửi.
5. Gửi ticket đến KDS theo trạm. Các món có thể được gửi đồng thời hoặc theo nhịp bếp; mỗi lần gọi thêm là ticket bổ sung.
6. Khi khách yêu cầu thanh toán, hỗ trợ thanh toán một lần hoặc chia theo món/người. Mỗi lần thanh toán ghi payment riêng; chỉ đóng order khi số tiền đã thu đủ hoặc có khoản còn nợ được chủ quán cho phép.
7. Gửi hoá đơn/biên nhận, đóng session bàn sau khi khách rời đi; bàn chuyển sang cần dọn rồi mới trống (nếu shop cấu hình trạng thái này).

**Ranh giới dữ liệu:** không có booking thì không chuyển trạng thái booking. Khách ẩn danh không được cộng điểm vào tài khoản chưa xác minh. Khi khách đăng nhập/quét mã sau khi đã tạo đơn, cần gắn khách bằng thao tác có audit, không ghép theo tên gần giống.

### C. Khách mua mang đi

**Mục tiêu:** không chiếm bàn; đơn có giờ nhận, số thứ tự, trạng thái chuẩn bị và quy trình bàn giao riêng.

```mermaid
flowchart TD
  A[Khách gọi tại quầy / tạo đơn online] --> B{Có tài khoản Mobler?}
  B -->|Có hoặc muốn nhận điểm| C[Xác minh QR / tài khoản]
  B -->|Không| D[Khách vãng lai]
  C --> E[Chọn Takeaway, tên gọi và giờ nhận]
  D --> E
  E --> F[Chọn món, modifier, ghi chú]
  F --> G[Kiểm menu, tồn khả dụng, giờ nhận và tính giá]
  G --> H{Thanh toán trước?}
  H -->|Có| I[Thu tiền / PSP xác nhận]
  H -->|Tại quầy nhận| J[Đơn chờ thanh toán]
  I --> K[Tạo ticket bếp/bar và mã nhận]
  J --> K
  K --> L[KDS chuẩn bị theo giờ nhận]
  L --> M[Đơn READY, báo khách]
  M --> N[Đối chiếu mã nhận, bàn giao]
  N --> O[Đã nhận, đóng order]
```

**Bước của khách:**

1. Chọn `Mang đi` trong app/website nếu cửa hàng bật nhận đơn online, hoặc đặt trực tiếp tại quầy. Chọn giờ nhận khả dụng; nếu app chưa có đặt món online thì nhân viên nhập đơn thay khách.
2. Chọn món, tuỳ chọn, ghi chú đóng gói/dị ứng; xác nhận tên gọi hoặc số đơn. Không yêu cầu bàn.
3. Chọn trả trước qua PSP (chỉ khi tích hợp hoạt động) hoặc trả tại quầy lúc nhận. App không hiển thị “đã thanh toán” khi chỉ mới chuyển hướng sang PSP.
4. Nhận mã đơn, theo dõi `đã nhận → đang chuẩn bị → sẵn sàng → đã giao`. Khi đến, đưa mã đơn/QR; nhân viên xác nhận trước khi bàn giao.

**Bước của nhân viên:**

1. Chọn `Takeaway`, nhập giờ nhận dự kiến, tên gọi và thông tin liên hệ theo mức tối thiểu cần thiết. Không gắn bàn/session dine-in.
2. Chọn hoặc xác minh khách Mobler nếu khách muốn nhận điểm/voucher; khách ẩn danh vẫn đặt bình thường.
3. Tạo order với `source=takeaway`, tính giá và voucher; xác nhận thời gian chuẩn bị trước khi gửi bếp.
4. Gửi ticket có nhãn mang đi/giờ hẹn. KDS xếp theo thời điểm cần hoàn thành, hỗ trợ in tem tên món, modifier, mã đơn và thông tin cần thiết.
5. Khi sẵn sàng, đánh dấu `ready` và báo khách qua kênh đã xác nhận. Khi giao, đối chiếu mã, thu tiền còn thiếu, phát hành hoá đơn/biên nhận và chuyển `picked_up/closed`.
6. Nếu quá giờ chưa nhận, giữ đơn trong trạng thái chờ xử lý; nhân viên liên hệ khách nếu có thông tin, sau đó huỷ/hoàn theo chính sách và ghi lý do. Không tự đánh dấu đã giao.

**Ngoại lệ:** hết món sau khi khách trả trước → liên hệ khách để thay món/hoàn phần tương ứng, lưu điều chỉnh và cập nhật hoá đơn; khách đến trễ → giữ đơn theo thời hạn cấu hình; khách không đến → xử lý theo chính sách cửa hàng, không sửa giao dịch gốc.

### Dữ liệu và trạng thái dùng chung cho ba luồng

Mỗi đơn nên có các trường phân loại và liên kết: `source`, `booking_id?`, `customer_id?`, `table_session_id?`, `table_id?`, `pickup_at?`, `pickup_code?`, `created_by`, `currency_code`, `subtotal`, `discount`, `service_charge`, `tax`, `total`. Trường không liên quan để trống; không suy diễn `booking_id` từ bàn hoặc tên khách.

| Sự kiện | Đặt bàn trước | Ăn tại chỗ walk-in | Mang đi |
|---|---|---|---|
| Giữ chỗ/bàn | Booking giữ slot; session mở khi khách tới | Mở session khi nhận bàn | Không dùng bàn |
| Định danh khách | Có từ booking đã xác thực | Tuỳ chọn QR/tài khoản | Tuỳ chọn QR/tài khoản |
| Điểm vào POS | Booking → check-in → session/order | Chọn bàn/hàng chờ → session/order | Tạo đơn takeaway |
| Gửi bếp | Theo từng lần gọi món | Theo từng lần gọi món | Theo giờ nhận và mã lấy hàng |
| Thanh toán | Tại quán; đối soát riêng pre-order nếu có | Trước khi đóng đơn | Trả trước hoặc lúc nhận |
| Kết thúc | Hoàn tất booking và đóng session riêng | Đóng order/session, dọn bàn | Xác nhận bàn giao rồi đóng order |

**Yêu cầu triển khai:** API phải kiểm tra quyền, giá, voucher, tình trạng món/bàn và chuyển trạng thái ở máy chủ; thao tác lặp do mạng yếu phải dùng idempotency key. Realtime chỉ thông báo thay đổi, dữ liệu chuẩn luôn đọc/ghi qua API và database.

### 1. Vào ca

- Chủ quán đăng nhập thiết bị; nhân viên chọn tên và nhập PIN. Mobler đã có nhân viên theo quán, vai trò cơ bản, PIN và nhật ký thao tác.
- Mục tiêu: mở **cash session** gắn với quán, nhân viên, thiết bị và ca; nhập tiền lẻ đầu ca. Không cho thu tiền khi ca chưa mở (cấu hình chủ quán có thể cho phép owner override, nhưng phải ghi audit).
- Vai trò đề xuất: `manager` quản lý ca/huỷ/giảm giá; `cashier` tạo đơn và thu tiền; `server` gọi món/gửi bếp; `kitchen` chỉ xử lý ticket. Kiểm quyền ở API, không chỉ ẩn nút trên giao diện.

### 2. Mở lượt phục vụ và tạo đơn

- **Khách đặt bàn:** mở booking từ bảng đặt bàn, xác nhận/check-in theo quy trình Mobler, rồi gắn booking vào table session. Không tự đánh dấu khách đã đến chỉ vì có đơn POS.
- **Khách tại bàn:** chọn bàn trên sơ đồ hiện có hoặc tạo bàn/phiên mới. Một phiên có thể chứa nhiều lần gọi món và một hay nhiều đơn thanh toán.
- **Khách quầy/mang đi:** tạo đơn walk-in; tên/số điện thoại là tuỳ chọn. Nếu khách đồng ý đăng nhập/đưa mã Mobler thì gắn `customer_id` sau khi xác minh.
- Trên đơn lưu `source` (booking, dine-in, takeaway, walk-in, online), `table_session_id`, `booking_id`/`customer_id` nếu có, số khách, người tạo và thời điểm.
- Thêm món theo menu, size, modifier (bắt buộc/tối đa/tối thiểu), ghi chú dị ứng/yêu cầu, số lượng và thứ tự món. Lưu snapshot giá từng lựa chọn.

### 3. Gửi món và xử lý tại bếp

- Nhân viên có thể lưu nháp hoặc gửi một phần/toàn bộ món. Mỗi lần gửi tạo ticket có mã duy nhất, phiên bản và thời điểm; lần gọi thêm không in lại món cũ.
- Tự chia món đến quầy/trạm (bếp nóng, lạnh, bar) theo cấu hình danh mục. KDS nhận ticket theo thứ tự; nhân viên bếp nhận, đánh dấu đang làm/sẵn sàng; phục vụ đánh dấu đã giao.
- Sửa món trước khi gửi cập nhật nháp. Sau khi gửi, huỷ/đổi tạo sự kiện điều chỉnh có lý do và ticket báo bếp; không ghi đè lịch sử.
- Nếu KDS hoặc máy in mất kết nối, lưu ticket trong hàng đợi, báo rõ trạng thái gửi; cho phép in lại có nhãn “bản in lại”. Không báo thành công trước khi thiết bị xác nhận.

### 4. Voucher, phí và tính tiền

- Máy chủ tính `subtotal → discount → service charge/tax → total` theo cấu hình quán và thứ tự đã chốt. Lưu từng thành phần để hoá đơn/báo cáo tái dựng được phép tính.
- Áp voucher Mobler tại đơn POS bằng cùng quy tắc hiệu lực, hạn mức và giới hạn mỗi khách. Không cho cộng dồn nếu chính sách voucher không cho phép; lưu voucher đã dùng trên đơn để chống dùng lặp.
- Cho phép giảm giá toàn đơn/món theo quyền. Bắt buộc lý do và audit trước/sau; giảm giá không được thay đổi snapshot menu.
- Đơn hàng có thể thanh toán một lần hoặc chia theo món/người và nhiều phương thức. Mỗi lần thu là một `payment` riêng; tổng thanh toán không vượt số dư.
- Tiền mặt: nhập số nhận, trả lại tiền thừa; thẻ/ví: bắt đầu PSP, chờ callback đã xác thực mới ghi `paid`. Timeout để `pending/unknown` và truy vấn PSP trước khi thử thu lần nữa.

### 5. Hoá đơn, đóng đơn và kết nối Mobler

- Sau khi thu đủ tiền: ghi payment ledger, yêu cầu nhà cung cấp hoá đơn điện tử phát hành; lưu số hoá đơn, trạng thái, mã phản hồi và liên kết giao dịch. Nếu phát hành lỗi, đơn có trạng thái “đã thu, chờ hoá đơn xử lý”, không thu khách lần nữa.
- Chỉ khi quy tắc pháp lý/nhà cung cấp cho phép mới hoàn tất quy trình. Huỷ hoá đơn dùng thao tác void/allowance tương ứng, có quyền và lý do.
- In/gửi biên nhận sau khi có kết quả thích hợp; có thể tra cứu/in lại mà không phát hành bản giao dịch mới.
- Khi đơn thanh toán hoàn tất gắn với booking/khách, cập nhật lịch sử mua hàng và CRM. Điểm/Passport/review chỉ được cấp theo quy tắc Mobler hiện hành; **booking-only vẫn được check-in và hoàn thành như hiện nay**.

### 6. Đổi bàn, huỷ và hoàn tiền

- Chuyển/gộp bàn cập nhật phiên phục vụ và audit; không đổi mã đơn, booking hay lịch sử ticket.
- Huỷ đơn chưa thanh toán cần quyền và lý do. Đơn đã thanh toán không chuyển ngược thành huỷ: tạo refund/void riêng, liên kết payment ban đầu và cập nhật hoá đơn theo adapter.
- Hoàn một phần theo món cần ghi rõ dòng món/số tiền; tồn tại số dư hoàn tối đa bằng tiền đã thu. Gửi lại cùng yêu cầu phải idempotent để tránh hoàn hai lần.

### 7. Đóng ca và báo cáo

- Nhân viên chốt tiền mặt thực đếm; hệ thống tính tiền dự kiến từ tiền đầu ca + thu tiền mặt + thu/chi đã ghi − hoàn tiền mặt.
- Chênh lệch yêu cầu nhập lý do; quản lý xác nhận. Sau khi đóng, ca chỉ đọc; điều chỉnh về sau là bút toán mới.
- Báo cáo đọc từ payment/refund ledger, không cộng trực tiếp đơn nháp: doanh thu theo giờ/món/nhân viên/kênh, phương thức thanh toán, giảm giá, huỷ/hoàn, thuế/phí, chênh lệch ca.
- Đối soát tổng thanh toán theo PSP và tổng hoá đơn theo nhà cung cấp; xuất file có mã giao dịch để kế toán kiểm tra.

## Trạng thái dữ liệu mục tiêu

```text
Order: draft → open → in_progress → served → partially_paid → paid
                 ↘ cancelled        ↘ cancelled (chỉ trước thanh toán)
Payment: pending → succeeded → partially_refunded → refunded
                   ↘ failed / unknown
Kitchen ticket: new → acknowledged → preparing → ready → served
Shift: open → closing → closed
Invoice: not_requested → pending → issued → voided / allowance
```

Trạng thái hiện tại của Mobler (`pending → preparing/served → paid` hoặc `cancelled`) nên được giữ tương thích khi triển khai từng lát; không đổi enum một lần làm hỏng đơn cũ. `paid` và `cancelled` là cuối đối với order; sửa sai bằng refund/adjustment có dấu vết.

## Lộ trình triển khai phù hợp

| Giai đoạn | Xây dựng | Điều kiện hoàn tất |
|---|---|---|
| **0. Nền tảng** | Giữ API/repository `db`, snapshot giá, mã đơn duy nhất, audit và chuyển trạng thái an toàn; hiện đã có một phần | Đơn cũ đọc được; mọi thao tác nhạy cảm có người/lý do; không ghi đè đơn đã thu |
| **1. Bán hàng thử nghiệm** | Vai trò nhân viên, mở/đóng ca, ledger tiền mặt, modifier và void dòng món | Chạy được quán cà phê/nhà hàng trong môi trường thử; không dùng tiền thật/hoá đơn pháp lý trên JSON |
| **2. Dữ liệu chính thức** | Chuyển JSON sang PostgreSQL qua migration/importer có đối soát | Import lặp an toàn; tổng dòng và tổng tiền khớp; có backup/rollback |
| **3. Vận hành bàn/bếp** | Table session, chuyển/gộp bàn, KDS theo trạm và hàng đợi in | Đơn không mất/trùng; xử lý được mất mạng/máy in; audit sửa/huỷ món |
| **4. Thu tiền** | Payment/refund ledger, chia thanh toán, adapter PSP | Callback xác thực, idempotency, đối soát và hoàn tiền thử nghiệm đạt |
| **5. Thay POS tại cửa hàng** | Adapter hoá đơn điện tử, máy in/quầy, báo cáo đóng ca; pilot song song với hệ cũ | Nhà cung cấp cấp chứng thực môi trường thử; cửa hàng pilot xác nhận số liệu và hoá đơn |
| **6. Mở rộng** | Tồn kho/công thức, đặt món online và tích hợp giao hàng nếu cửa hàng pilot cần | Mỗi tính năng có chủ sở hữu dữ liệu, quy trình hỗ trợ và đối soát riêng |

## Điều kiện cần trước khi thay iCHEF

- Có PostgreSQL hoặc cơ sở dữ liệu giao dịch tương đương cho đơn, payment, refund, shift và invoice; JSON chỉ dùng thử nghiệm.
- Chọn nhà cung cấp PSP và máy thanh toán; chọn trung tâm hoá đơn điện tử được cấp phép tại Đài Loan; chọn máy in biên nhận/bếp.
- Chạy song song tại cửa hàng pilot; so sánh từng ngày doanh thu, phương thức thanh toán, tiền mặt, huỷ/hoàn và hoá đơn trước khi bỏ hệ cũ.
- Có quy trình khi mạng, PSP, nhà cung cấp hoá đơn hoặc máy in ngừng hoạt động; giao diện phải thể hiện rõ đơn đã thu hay chưa.

## Liên hệ với kế hoạch hiện tại

Các lát cắt kỹ thuật và cổng phụ thuộc chi tiết tiếp tục được theo dõi trong [`POS-PLAN.md`](POS-PLAN.md). Repo hiện đã có POS walk-in, bảng menu, chọn size, chọn phương thức thanh toán, nhân viên/PIN, sơ đồ mặt bằng và báo cáo cơ bản; các hạng mục trên mô tả luồng đích và phần còn cần xây dựng/tích hợp.
