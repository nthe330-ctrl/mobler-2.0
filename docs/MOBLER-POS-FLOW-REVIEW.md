# Rà soát luồng vận hành Mobler POS

Ngày rà soát: 14-12-2026  
Phạm vi: tài liệu “Mobler POS — Luồng vận hành mục tiêu” người dùng gửi; đối chiếu repo hiện tại.  
Kết luận ngắn: **không nên dùng nguyên bản làm đặc tả triển khai**. Khung nghiệp vụ có hướng tốt, nhưng có mâu thuẫn ở trạng thái đơn, quy tắc hoàn tất booking/điểm, cọc và việc mở phiên bàn. Nếu triển khai nguyên trạng, một số đường đi sẽ kẹt hoặc ghi sai bàn/visit.

## Tóm tắt mức độ

| Mức | Vấn đề | Hậu quả thực tế |
|---|---|---|
| **P0 – chốt trước khi code** | `booking completed` bị buộc vào đơn đã trả, trái quy tắc Mobler đã chốt | Quán chỉ nhận đặt bàn có thể mất quyền hoàn tất visit/mission/loyalty; khách tới nhưng không mua bị treo hoặc bị ép tạo giao dịch giả |
| **P0 – sửa state model** | Trạng thái đơn trộn tiến trình bếp, thanh toán và bàn giao mang đi; các mũi tên trong tài liệu không khớp | Mang đi trả lúc nhận không có đường đi hợp lệ; order paid có thể bị hiểu nhầm là bếp xong |
| **P0 – kiểm tra bàn/booking** | QR check-in không xử lý bàn đang thuộc phiên khách khác; endpoint mở phiên có thể gắn booking sai trạng thái | Hai nhóm cùng nhận một bàn hoặc booking báo đã đến nhưng không có phiên đúng |
| **P1 – tiền và ca** | “Mọi khoản tiền thuộc ca đang mở” chưa giải thích hoàn tiền, thanh toán đến muộn, bàn giao và đơn còn mở | Gán payment sai ca, đóng ca trong khi còn nghĩa vụ thu/hoàn, báo cáo không đối soát được |
| **P1 – sai hiện trạng** | Tài liệu ghi thiếu một số chức năng đã có; QR được gọi là token ký/hết hạn nhưng code hiện chỉ mã booking | Ước lượng tiến độ sai và có thể triển khai lại chức năng đã tồn tại hoặc dựa vào bảo đảm bảo mật chưa có |
| **P1 – dữ liệu khách/điểm** | Chưa định nghĩa ghép khách ẩn danh sau checkout, điểm đổi/hoàn, và quyền lợi khi không mua | Gắn nhầm khách, cộng/trừ điểm lặp, kết quả mission/credit không nhất quán |
| **P2 – hàng chờ/takeaway** | `phone_hash` không dùng được để gọi/SMS; đơn mang đi thiếu trạng thái nhất quán giữa bếp và thanh toán | Không báo được khách; đơn trả trước/trả khi nhận bị tắc hoặc giao nhầm |

## Các điểm phải chỉnh trước khi triển khai

### 1. Không gắn `booking.completed` cứng với `order.paid`

Tài liệu đặt rule “booking chỉ completed khi order paid”. Điều này trái quyết định đã có trong [`POS-PLAN.md`](POS-PLAN.md) và ghi chú đối chiếu ở [`pos-gap-audit-and-design.md`](engineering/pos-gap-audit-and-design.md): booking-only vẫn phải hoàn tất qua check-in QR + nhân viên kết thúc lượt; POS order có thể liên kết nhưng không bắt buộc. Nếu đổi rule này, cần quyết định nghiệp vụ mới của chủ dự án trước khi sửa code.

Đề xuất: giữ hai sự kiện độc lập:

- `visit completed`: nhân viên kết thúc một lần ghé đã check-in; có thể không có order.
- `order paid`: tổng tiền order đã thu đủ qua payment ledger.

Nếu shop bật chính sách “chỉ tính visit có mua hàng”, đó phải là cấu hình/quy tắc loyalty riêng; không đổi nghĩa trạng thái booking và không biến đơn 0 đồng thành payment giả.

Tài liệu còn tự mâu thuẫn ở hành trình 1: đoạn tổng quan nói giao dịch POS là bằng chứng bắt buộc, nhưng câu hỏi cuối lại để việc này thành quyết định cần chủ chọn; trong khi POS-PLAN đã chọn **không bắt buộc**.

### 2. Tách vòng đời món, order, payment và giao món

State machine hiện gộp cả bếp và thu tiền vào `Order`:

- Dine-in: order `paid` không có nghĩa món đã làm/giao; khách có thể còn đang ăn.
- Mang đi trả trước: tiền có thể `paid` trước lúc bếp `ready`.
- Mang đi trả khi nhận: tài liệu yêu cầu `sent → ready → billing → paid → handed_over`, nhưng state machine không có `sent → ready` hay `ready → billing`; chỉ có `paid → ready`.
- Sơ đồ tổng quan nói bếp xong rồi mới thanh toán, còn nhánh trả trước nói thanh toán trước bếp.
- `paid → closed` cho tại chỗ và `handed_over → closed` cho mang đi tạo hai ý nghĩa `closed` khác nhau.

Đề xuất dùng các trục độc lập, không một state machine chung:

```text
Order: open → submitted → completed | cancelled
Kitchen ticket/item: queued → preparing → ready → served | voided
Payment balance: unpaid → partially_paid → paid → partially_refunded | refunded
Takeaway handoff: not_ready → ready → handed_over | uncollected
Session: open → closing → closed
```

`partially_paid` là số liệu dẫn xuất từ tổng payment thành công, không nên cho người dùng tự đặt. Đơn có thể gồm nhiều payment; không đóng session cho tới khi các order còn mở đã được xử lý theo rule. Nếu từng order trả riêng, phải định nghĩa “tính tiền theo order” và “tách bill” khác nhau thế nào.

### 3. Chặn trùng bàn khi check-in và mở session

Đây là rủi ro dữ liệu/vận hành cần ưu tiên kiểm tra trong code:

- QR check-in chuyển booking sang `arrived`, rồi `syncTableForStatus` cố mở session. Nếu bàn đang có session khác hoặc đang khóa, `syncSessionForBooking` không tạo được session nhưng vẫn trả về `false`; fallback tiếp tục cập nhật trạng thái bàn thành `occupied`. Booking đã arrived nhưng không sở hữu session của bàn.
- `POST /sessions` kiểm booking có thuộc quán, nhưng không buộc booking còn `confirmed`, chưa check-in hay chưa gắn session khác. Nhân viên có thể mở một session mới gắn một booking không hợp lệ.
- Hàm `freeTable` chặn bàn `locked` và bàn đang có session, nhưng không chặn trạng thái `reserved`. Walk-in có thể được xếp vào bàn đã đánh dấu dành cho booking.
- Quy trình trong tài liệu nói “đổi bàn nếu bàn giữ còn người”, nhưng không xác định thao tác nguyên tử: chuyển booking sang bàn khác, mở session, cập nhật reservation và thông báo cho khách phải thành công cùng nhau hoặc rollback cùng nhau.

Đề xuất: check-in phải xác thực và **giữ bàn + tạo/tìm session đúng booking như một thao tác nguyên tử**. Nếu bàn không thể cấp, server phải trả lỗi rõ để POS chọn bàn thay thế rồi mới hoàn tất check-in/session; không được báo arrived trước khi biết vị trí phục vụ. Ràng buộc tối thiểu: một bàn chỉ có tối đa một open session; một booking chỉ có tối đa một open session; booking chỉ attach session ở trạng thái được phép. Không cho walk-in lấy bàn reserved trừ manager override có hạn giờ và audit.

Ngoài ra, khi chuyển bàn, `booking.table_id`/reservation cần được cập nhật hoặc reservation phải đọc từ session hiện tại; nếu giữ reservation trên bàn cũ thì khách khác có thể bị chặn khỏi bàn cũ tới hết slot dù bàn đã được giải phóng.

### 4. Quyền lợi: ba hệ điểm chưa cùng một định nghĩa

Tài liệu gọi ba trục là điểm quán, điểm khám phá/rank và credit. Trong code hiện tại:

- Mission/rank points đến từ nhiệm vụ; progress hiện tính visit đã check-in (`arrived` hoặc `completed`), không chờ order thanh toán. Xem [`achievements.ts`](../shared/achievements.ts).
- Credit score là độ tin cậy booking, phát sinh từ check-in đúng/trễ, huỷ/no-show theo tier; **không nên đổi theo việc khách mua hay hoàn tiền**. Xem [`credit.ts`](../backend/server/credit.ts).
- “Danh hiệu tại quán” hiện là cấp theo lượt visit/review, không phải điểm cộng-trừ có thể tiêu. Loyalty point ledger trong tài liệu là tính năng mới, chưa tồn tại.

Do đó cần đổi “giao dịch POS là bằng chứng để credit score và mission ghi” thành: POS payment có thể là điều kiện cho **loyalty points của cửa hàng** nếu chủ quán bật; QR check-in tiếp tục là bằng chứng hiện diện cho credit/mission theo luật hiện hành. Không dùng refund để tự động trừ rank/credit. Với loyalty mới, quy định rõ: earn lúc paid, đổi điểm lúc nào, refund toàn phần/một phần thì đảo bao nhiêu, voucher đã đổi nhưng order bị refund xử lý ra sao, và idempotency để không cộng lặp.

### 5. Cọc và thanh toán booking chưa sẵn sàng

Tài liệu nhiều chỗ đưa cọc vào flow (cọc khi đặt, chuyển cọc thành payment, trừ cọc tại checkout), nhưng trong code hiện tại booking luôn là `free`; UI đặt bàn đặt `depositFee = 0`, chưa thu cọc qua PSP. `payment_method` của booking chưa chứng minh đã nhận tiền. Đây là cổng tương lai, không được đưa vào flow đang chạy như thể đã có.

Nếu triển khai cọc sau này, cần có `deposit_payment` độc lập, trạng thái provider đã xác thực, currency, refund/forfeit policy, idempotency và đối soát; checkout chỉ trừ **tiền cọc đã captured**, không trừ con số booking tự gửi lên. Không để cùng một khoản vừa là booking payment vừa bị tạo thêm order payment.

### 6. Ca và ledger

Công thức két là hướng đúng nhưng chưa bao quát:

- Payment của order tạo lúc ca trước nhưng thu ở ca sau thuộc ca nào? Đề xuất gán **theo thời điểm capture**, không theo `order.created_at`.
- Refund ngày hôm sau ghi vào ca/ngày refund thực tế và giữ liên kết payment gốc; báo cáo cũng cần thể hiện net sales theo ngày bán và cash movement theo ngày thực thu.
- Bàn giao ca “chuyển order đang mở” không được chuyển payment đã capture. Order còn mở nên gắn ca tạo hoặc ca chịu trách nhiệm, còn mọi khoản thu ghi vào ca thực thu.
- Đóng ca không nên chặn chỉ vì hoá đơn upload chưa xong nếu tiền đã được thu và invoice job có retry; phải cảnh báo/đưa vào danh sách theo dõi. Chặn đóng nếu giao dịch tiền chưa rõ trạng thái PSP, hoặc yêu cầu manager xác nhận ngoại lệ.
- E-invoice/API ngoài không thể nằm trong cùng transaction database. Ghi payment + invoice intent bền vững trước, gọi provider qua job có idempotency, giữ trạng thái `pending/failed`, retry mà không thu khách lần hai.
- Nếu một ca nhận nhiều currency, công thức tiền mặt phải theo từng loại tiền; không cộng TWD với VND như một tổng. Cần chốt một currency cho két/ca hoặc ledger riêng từng currency.

### 7. QR và cửa sổ check-in mô tả quá mức hiện trạng

Code đang mã hoá `MOBLER-BOOKING:<bookingId>`; parser cũng chấp nhận mã booking gõ tay. Server kiểm tra quyền truy cập quán và trạng thái `confirmed`, check-in lặp bị từ chối. Code hiện chưa phải token ký, không thấy TTL G−30 đến G+grace trong QR payload; đây là mã tham chiếu booking, không phải token hết hạn như tài liệu ghi. Cửa sổ check-in 30 phút trước/ grace cần được kiểm tra server-side nếu muốn áp dụng. Đừng ghi “signed/one-time token” vào acceptance criteria đến khi có triển khai thực.

Mốc `Tôi đang tới +15 phút` cũng cần nối với logic gia hạn đang có và giới hạn một lần, không cộng dồn mỗi lần nhấn hoặc cho dùng sau khi booking đã `no_show`.

### 8. Khách ẩn danh và gắn tài khoản

“Gắn khách sau checkout trong cùng ngày bằng quyền quản lý” tạo cửa sổ gian lận và tranh chấp (người khác nhận điểm/hoá đơn). Đề xuất ưu tiên xác minh mã thành viên trước thanh toán; cho phép gắn sau chỉ khi khách chứng minh order code/biên nhận và xác thực tài khoản, chưa có claim khác, còn trong thời hạn; append audit và một loyalty adjustment idempotent. Không đổi chủ booking sau check-in.

`phone_hash` chỉ dùng so khớp, không thể gọi hoặc nhắn khách hàng chờ. Nếu cần liên hệ, lưu số mã hoá với quyền truy cập hạn chế hoặc token nhà cung cấp, có thời gian xoá; hash riêng để chống trùng. Việc giữ/sử dụng số điện thoại phải có thông báo và mục đích rõ.

## Những phần trong tài liệu cần sửa vì sai hiện trạng repo

| Tài liệu nói | Hiện trạng xác minh trong repo | Cập nhật mô tả |
|---|---|---|
| “Thiếu phiên phục vụ” | Đã có `ServiceSession`, mở session từ booking check-in hoặc POS bàn; có route chuyển/gộp/tách/đóng một phần | Chuyển thành “đã có nền/API; cần audit luồng booking/table race và hoàn thiện UI/kiểm thử vận hành” |
| “QR check-in thiếu, token ký có hạn, dùng một lần” | Đã có endpoint QR check-in; payload là booking ID, chấp nhận nhập code; status làm idempotency một lần | Ghi chính xác là đã có QR/code check-in; token TTL/ký và check-in window là phần cần xây nếu muốn |
| “Chuyển/gộp bàn thiếu” | Session API có move/merge; order API có merge/split có điều kiện | Ghi là đã có một phần; test reservation, booking, lịch sử món/payment và UI |
| “Điểm quán đã có” | Có mission points/rank, credit và shop titles; chưa có điểm loyalty riêng để cộng/trừ/đổi | Đổi thành “các hệ hiện tại khác loyalty wallet; ledger cửa hàng là tính năng mới” |
| “Quán bắt đầu rỗng” | Đúng với shop mới ở một số dữ liệu nhưng repo cũng có demo/legacy seed và migration sàn | Phân biệt dữ liệu demo/legacy với shop production mới; không mô tả toàn hệ thống không có bàn |
| “booking check-in mở bàn nhưng đóng tại checkout” | `syncTableForStatus` có nhánh giữ bàn nếu open order chưa thanh toán; session đóng theo route riêng | Quy định rõ checkout hoàn tất không tự dọn bàn; nhân viên xác nhận đã rời/dọn mới đóng session |

## Hàng chờ và mang đi: quy tắc cần bổ sung

- Hàng chờ không phải booking và không chạm credit score như tài liệu nói; cần state riêng (`waiting → called → seated / skipped / cancelled / expired`) cùng `called_at`, lần gọi, hạn giữ lượt và cách xử lý khách phản hồi trễ.
- Không tự “gọi nhóm đầu” chỉ theo thứ tự nếu nhóm không vừa bàn. Xếp theo thời điểm + số khách/loại bàn; manager override có audit. Thời gian chờ là ước lượng, không cam kết cứng.
- Thiết kế repo hiện `ServiceSession.kind='dine_in'`; mang đi nên là order fulfillment riêng, không ép thành table session. Nếu dùng cùng `orders`, `type/source` phải phân biệt dine-in/takeaway, counter/web và pickup.
- Dùng `order_status` cho chấp nhận/huỷ và `fulfillment_status` riêng (`queued/preparing/ready/handed_over/uncollected`). Thanh toán trả trước không được làm ticket biến mất; trả tại nhận phải có thể chuyển ready→payment due→handed over.
- Mã đơn tuần tự theo ngày dễ đoán và có thể trùng khi nhiều thiết bị/chi nhánh; mã hiển thị không phải bằng chứng sở hữu. Server phải xác nhận shop + order + trạng thái, hỗ trợ QR/token ngẫu nhiên hoặc đối chiếu thông tin đơn trước khi bàn giao.
- Khung công suất mang đi cần tính năng lực theo từng trạm/món và số đơn đang xử lý, không chỉ số lượng order. Ước lượng “món lâu nhất + hàng chờ ở trạm bận nhất” có thể cộng sai nếu nhiều món chạy song song; cần mô hình công suất và thời gian thực nghiệm.

## Kết luận và việc nên chốt tiếp

Luồng khách và các đối tượng có thể vận hành không chồng lấn nếu lấy `ServiceSession` làm chủ sở hữu bàn dine-in, `Booking` làm quyền giữ slot/visit, `Order` làm yêu cầu bán, `Payment` làm chứng từ thu tiền và `Kitchen ticket` làm tiến độ chế biến. Tài liệu hiện chưa giữ ranh giới này nhất quán.

Trước khi biến tài liệu thành task triển khai, sửa theo thứ tự:

1. Giữ quyết định đã có: visit booking không bắt buộc order; chốt case check-in nhưng không mua.
2. Viết lại state model tách order/payment/kitchen/handoff/session.
3. Chặn cạnh tranh bàn và booking bằng invariant/server transaction; xác định đổi bàn cập nhật reservation thế nào.
4. Chốt ca: payment thuộc ca capture; rule bàn giao, refund muộn, đơn mở, đa tiền tệ.
5. Chốt danh tính và ba hệ điểm; loyalty mới không thay credit/rank hiện có.
6. Sửa bảng hiện trạng dựa trên repo mới, phân biệt “API nền có” với “luồng UI end-to-end đã sẵn sàng”.

Đây là rà soát thiết kế/code tĩnh, chưa chạy các kịch bản đồng thời hay e2e. Trước pilot thật cần kiểm thử hai thiết bị check-in/cấp bàn cùng lúc, hai checkout cùng order, chuyển bàn đang có booking, refund ca sau và PSP timeout.
