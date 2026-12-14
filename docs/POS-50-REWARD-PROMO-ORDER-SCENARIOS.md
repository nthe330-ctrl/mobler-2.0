# 50 tình huống kiểm thử điểm, khuyến mãi và thao tác POS

Bộ tình huống này dành cho Claude Code để kiểm tra điểm thưởng, voucher/khuyến mãi, gọi món, đổi/gộp bàn và tách/gộp đơn. Mỗi ca phải chạy độc lập với dữ liệu giả lập; không dùng dữ liệu cửa hàng thật.

## Phân biệt các loại điểm trước khi test

Không gộp các hệ thống dưới đây thành một số dư chung:

1. **Điểm rank Mobler:** hiện ghi nhận visit check-in (`POINTS_PER_VISIT = 30`), review (`15`) và bonus ảnh (`10`), cùng thưởng mission. Đặt booking hoặc mua hàng không tự cộng thêm ngoài các sự kiện đó.
2. **Credit score đặt bàn:** đánh giá hành vi booking; không phải điểm tiêu dùng. Không cộng/trừ vì bill lớn, voucher hoặc thao tác tách/gộp đơn.
3. **Danh hiệu tại quán:** dựa trên lượt visit/review; chưa phải ví điểm quán để đổi tiền.
4. **Điểm loyalty riêng của quán:** chưa có luật earn/redeem được duyệt. Test phải xác nhận hệ thống không hiển thị hoặc tự tạo số dư/đổi điểm khi chương trình chưa bật. Không tự đặt tỷ lệ quy đổi.
5. **Voucher:** quyền giảm giá, khác điểm. Một voucher phải được kiểm tra ở server; giao diện gửi giá/discount không phải bằng chứng được hưởng ưu đãi.

## Fixture chuẩn

- Tiền tệ test: TWD; số tiền dưới đây là số nguyên TWD. Dùng ngày giả lập để kiểm tra hạn voucher.
- Menu: `Cà phê A = 100`, `Trà B = 80`, `Bánh C = 60`; `Cà phê đặc biệt = 450` để kiểm tra BOGO. `modifier +20` là phụ thu đã cấu hình.
- Bàn: `T2` sức chứa 2; `T4A`/`T4B` sức chứa 4 và ghép được; `T6` sức chứa 6.
- Điểm rank bắt đầu bằng 0, trừ khi ca ghi điểm ban đầu. Một booking check-in hợp lệ cộng 30 điểm; check-in lặp không cộng lại. Review hợp lệ cộng 15, thêm ảnh cộng 10. Mission chỉ thưởng một lần khi hoàn thành điều kiện.
- Voucher `P10`: giảm 10%, tối đa 50, đơn tối thiểu 200; `F80`: giảm 80, tối thiểu 300; `B1G1`: mua một Cà phê đặc biệt 450 tặng một cùng loại; `FREE-C`: tặng Bánh C; `EXPIRED`: đã hết hạn; `FUTURE`: chưa đến ngày bắt đầu. Mỗi mã có hạn dùng/khách và tổng hạn mức như ca chỉ định.
- Không cho phép cộng dồn voucher/điểm khi chính sách chưa được chủ quán chốt. Trong trường hợp chưa có rule, giao diện phải nói rõ ưu đãi nào đang áp dụng và tổng tiền cuối; không tự áp dụng hai ưu đãi.

## 50 tình huống

> **Phạm vi bắt buộc:** các tình huống dưới đây phải được kiểm tra qua giao diện ứng dụng và backend. API test riêng lẻ chỉ xác minh logic server, không đủ để kết luận toàn luồng PASS.

### A. Điểm Mobler, rank, mission và credit

| # | Tên | Setup và thao tác | Kết quả mong đợi |
|---:|---|---|---|
| 01 | Chỉ tạo booking | Khách tạo booking, quán xác nhận nhưng chưa check-in. | Điểm rank không đổi; credit chỉ đổi theo luật booking nếu có sự kiện phù hợp; không có điểm mua hàng. |
| 02 | Một visit hợp lệ | Khách check-in QR một booking đã xác nhận. | Cộng đúng 30 điểm visit theo fixture; booking và session khớp. |
| 03 | Quét lại QR | Quét lại cùng QR sau ca 02. | Không mở session/visit thứ hai; không cộng thêm điểm hoặc credit. |
| 04 | Hoàn tất sau check-in | Kết thúc lượt ghé sau ca 02. | Booking completed; điểm visit vẫn chỉ cộng một lần. |
| 05 | Check-in nhưng không mua | Khách check-in, không tạo order, kết thúc visit. | Khách vẫn được phục vụ; điểm visit theo luật check-in; không tạo giao dịch giả và không yêu cầu mua hàng. |
| 06 | Order giá trị cao | Khách walk-in không booking mua bill 10.000. | Không tự cộng điểm visit/rank chỉ vì bill lớn; credit không đổi. |
| 07 | Booking check-in thất bại | Bàn đang có session; QR bị từ chối và booking giữ confirmed. | Không cộng điểm, không đổi credit, không phát sự kiện visit. |
| 08 | Booking bị huỷ trước check-in | Khách hoặc quán huỷ booking hợp lệ trước khi đến. | Không có điểm visit; không mở session. Credit chỉ theo quy tắc huỷ hiện có, không theo bill. |
| 09 | Sweeper ghi no-show | Booking hết grace nhưng chưa được quán xác nhận no-show. | Không cộng điểm visit; không trừ credit chỉ vì sweeper tự chạy. |
| 10 | Review sau visit | Khách đã check-in gửi một review hợp lệ. | Cộng đúng 15 điểm review; review gắn đúng shop/visit. |
| 11 | Review có ảnh | Khách gửi review hợp lệ kèm một hoặc nhiều ảnh. | Cộng 15 điểm review + 10 bonus ảnh theo rule; nhiều ảnh trong cùng review không nhân bonus ngoài quy định. |
| 12 | Gửi lại cùng review | Client retry cùng request do timeout. | Không tạo review/điểm trùng; kết quả trả lại hoặc báo đã xử lý. |
| 13 | Mission hoàn tất một lần | Khách hoàn thành một mission đủ điều kiện. | Thưởng đúng số điểm/voucher đã định nghĩa; unlock một lần. |
| 14 | Recompute mission | Tải lại app, gọi đồng bộ mission nhiều lần sau ca 13. | Không cộng lại thưởng; progress và rank hiển thị ổn định. |
| 15 | Chạm mốc rank | Khách có 70 điểm, check-in hợp lệ thêm 30. | Tổng thành 100 và rank cập nhật đúng mốc; không cộng 30 hai lần do realtime + reload. |
| 16 | Cộng nhiều loại điểm | Khách hoàn thành visit, review ảnh và mission. | Tổng điểm là tổng các sự kiện hợp lệ; mỗi sự kiện có nguồn/ID để truy vết và không tính trùng. |
| 17 | Hoàn tiền sau mua | Khách được hoàn một bill; không có điểm loyalty riêng của quán đang bật. | Không sửa credit hoặc rank visit/review đã earned; không tự tạo/trừ số dư loyalty chưa được duyệt. |

### B. Voucher và khuyến mãi

| # | Tên | Setup và thao tác | Kết quả mong đợi |
|---:|---|---|---|
| 18 | Voucher phần trăm dưới mức trần | Đơn 300, dùng `P10`. | Giảm 30; tổng 270; server tự tính. |
| 19 | Voucher chạm mức trần | Đơn 1.000, dùng `P10`, trần 50. | Giảm 50; tổng 950. |
| 20 | Mã cố định lớn hơn subtotal | Đơn 60, dùng `F80` nhưng không đủ minimum. | Từ chối mã vì minimum; không tổng âm và không ghi lượt dùng. |
| 21 | Mã cố định hợp lệ | Đơn 400, dùng `F80`. | Giảm 80; tổng 320. |
| 22 | Đúng ngưỡng minimum | Đơn đúng 200, dùng `P10`. | Được áp dụng đúng 10%; không bị từ chối do so sánh biên sai. |
| 23 | Dưới minimum một đơn vị | Đơn 199, dùng `P10`. | Bị từ chối; tổng giữ 199; không tiêu lượt voucher. |
| 24 | Voucher chưa bắt đầu | Dùng `FUTURE` trước ngày hiệu lực. | Bị từ chối rõ lý do; không ghi voucher vào booking/order và không tăng used count. |
| 25 | Voucher hết hạn | Dùng `EXPIRED`. | Bị từ chối; không giảm giá dù client gửi discount tự tính. |
| 26 | Hết tổng hạn mức | Voucher còn hiệu lực nhưng `usedCount` đã đạt usage limit. | Không áp dụng; không để hai thiết bị cùng dùng vượt hạn mức. |
| 27 | Giới hạn mỗi khách | Khách đã dùng mã ở một booking/order còn hiệu lực; thử dùng lại khi limit=1. | Lần hai bị từ chối server-side; UI giải thích; không huỷ booking mới đã xác nhận. |
| 28 | Hai thiết bị tranh lượt voucher cuối | Hai khách cùng dùng mã còn đúng một lượt. | Tối đa một lượt được ghi; khách còn lại nhận thông báo rõ trước khi xác nhận giảm giá; không ghi hai đơn cùng discount. |
| 29 | Chỉ validate, chưa đặt/checkout | Khách kiểm tra mã hợp lệ nhưng rời màn hình. | Validation không tiêu quota; lượt chỉ được giữ/tiêu theo thời điểm redemption mà hệ thống quy định. |
| 30 | Voucher nhắm nhóm khách | Mã nhắm một segment được khách ngoài segment nhập đúng code. | Danh sách gợi ý phân nhóm đúng; validation thực hiện đúng chính sách hiện hành. Vì hiện `target_audiences` là gợi ý, test không tự biến nó thành điều kiện từ chối nếu chưa có quyết định mới. |
| 31 | Voucher cá nhân | Khách A dùng voucher thưởng trong wallet của A; khách B thử cùng mã. | A dùng được; B không thể lấy voucher cá nhân của A. |
| 32 | Voucher BOGO đúng món | Đơn có hai Cà phê đặc biệt giá 450, dùng `B1G1`. | Một món được miễn đúng giá trị; tổng discount và line item phản ánh rõ món tặng. |
| 33 | BOGO khác giá | Khách chọn món đủ điều kiện nhưng giá món tặng không phải 450. | Discount dựa trên món tặng thực tế hoặc hệ thống từ chối minh bạch; không hard-code sai giá gây thu thiếu/thừa. |
| 34 | Voucher tặng món | Dùng `FREE-C` với Bánh C có trong menu và còn bán. | Bánh tặng hiện thành dòng 0 đồng/discount tương đương, không bị báo áp dụng nhưng tổng không giảm. |
| 35 | Món tặng không còn bán | Dùng `FREE-C` khi Bánh C hết hàng/ẩn. | Từ chối ưu đãi hoặc cho chọn món thay thế có xác nhận; không trừ quota trước khi chốt. |
| 36 | Huỷ booking dùng voucher | Khách huỷ booking đã gắn voucher trước khi visit. | Không có điểm visit; voucher quota xử lý theo rule đã cấu hình; lịch sử cho biết reservation/release, không âm thầm tăng/giảm. |
| 37 | Sửa order làm rớt minimum | Booking/order đang đủ minimum, nhân viên bỏ món khiến subtotal thấp hơn minimum. | Discount bị tính lại hoặc gỡ; khách thấy tổng mới trước khi xác nhận; không giữ discount cũ sai điều kiện. |
| 38 | Chỉnh giá do modifier | Thêm modifier +20 vào món rồi áp voucher phần trăm. | Server tính trên subtotal đúng theo cấu hình; client không thể gửi tổng thấp hơn để tăng giảm giá. |

### C. Gọi món, đổi/gộp bàn, tách/gộp đơn và ưu đãi

| # | Tên | Setup và thao tác | Kết quả mong đợi |
|---:|---|---|---|
| 39 | Gọi thêm sau khi áp voucher | Order dine-in đang có voucher `P10`; thêm món 100. | Tổng/discount được tính lại theo rule và trần; voucher chỉ ghi một lần, không nhân discount trên toàn order cũ. |
| 40 | Chuyển bàn còn giữ khách | Khách Mobler đang ở `T4A`, có order/voucher; chuyển sang `T4B`. | Session, order, khách và voucher vẫn cùng liên kết; bàn cũ được nhả; không cộng điểm mới do chuyển bàn. |
| 41 | Chuyển vào bàn booking đang giữ | Session muốn chuyển tới bàn có booking khác cùng slot. | Chặn hoặc yêu cầu manager + lý do theo rule; booking kia không mất chỗ; khách hiện tại không bị âm thầm chuyển. |
| 42 | Gộp hai bàn cùng một nhóm | Nhóm 6 khách ở `T4A`, ghép thêm `T4B`; trong session có hai thành viên Mobler. | Một session sở hữu hai bàn; giữ nguyên order, từng customer_id và ưu đãi của từng order; mỗi khách nhận điểm visit đúng một lần theo check-in của mình. |
| 43 | Gộp hai phiên có booking | Hai booking được ngồi hai bàn ghép, sau đó gộp session. | Cả hai booking và khách còn truy vết được; kết thúc visit hoàn tất cả hai; không nhập nhầm điểm/voucher giữa hai khách. |
| 44 | Tách order không discount | Order 2 Cà phê A + 1 Trà B không có voucher; tách 1 món sang bill riêng. | Tổng tiền và số lượng dòng trước/sau bằng nhau; hai bill cùng session; không phát sinh điểm/voucher mới do tách. |
| 45 | Tách order có voucher | Order có voucher `P10`, khách muốn chia bill theo người. | Tách bill hoặc chia payment theo phương án không nhân đôi voucher; discount được phân bổ/giữ một lần và tổng hai bill bằng tổng ban đầu. Nếu chưa hỗ trợ, từ chối trước khi thay đổi order và nêu cách thanh toán khác; không làm khách mất ưu đãi sau khi đã nhận. |
| 46 | Gộp hai order cùng session, cùng voucher | Hai order chưa thanh toán cùng session, cùng currency và cùng code `P10`. | Chỉ gộp nếu server tính lại discount trên subtotal gộp đúng một lần; tổng không cộng hai lần discount sai. |
| 47 | Gộp hai order khác voucher | Hai order cùng session nhưng mỗi order có voucher khác. | Không làm mất code/điều kiện hoặc cộng discount mù; từ chối gộp hoặc tính lại minh bạch trước khi lưu. |
| 48 | Gộp order khác session/khách | Hai order có customer hoặc session khác nhau. | Từ chối gộp; không chuyển voucher/điểm/khách của đơn này sang đơn kia. |
| 49 | Tách/gộp sau khi đã trả | Khách yêu cầu tách một order đã paid hoặc gộp với order đã paid. | Không sửa giao dịch gốc; nếu cần điều chỉnh thì dùng quy trình refund/adjustment có audit; rank/credit không bị cộng/trừ sai. |
| 50 | Retry checkout và thưởng | Hai thiết bị gửi thanh toán/checkout cùng order có voucher và khách Mobler trong cùng thời điểm. | Chỉ một checkout và một lần dùng voucher thành công; không thu hai lần, không cộng điểm loyalty/rank trùng, không tạo hai hoá đơn/biên nhận. |

## Bất biến Claude Code phải kiểm tra

1. Rank Mobler, credit score, shop titles, shop loyalty points và voucher là các loại dữ liệu riêng; không ghi nhầm ledger.
2. Mọi điểm/voucher được cấp hoặc dùng phải có nguyên nhân, mã giao dịch/visit và tính idempotent.
3. Một visit được ghi nhận tối đa một lần; giá trị bill không làm đổi credit score.
4. Discount do server tính từ menu, trạng thái voucher và subtotal hiện tại; tổng sau giảm không âm.
5. Gộp/tách đơn bảo toàn số lượng món và tổng tiền; không nhân đôi hoặc làm biến mất discount.
6. Chuyển/gộp bàn không làm đổi danh tính khách, booking, voucher hay số điểm; không tạo session chồng nhau.
7. Một bàn tối đa một session mở; booking check-in thành công phải gắn đúng session/table.
8. Checkout retry không tạo payment/hoá đơn/điểm/voucher redemption lặp.
9. Nếu tính năng chưa tồn tại (đặc biệt loyalty point của quán, voucher tại POS, voucher free item hoặc split order có discount), ghi `KHÔNG + ERROR` khi khách bị ảnh hưởng; không giả lập kết quả thành PASS.
10. Không tự suy ra chính sách chưa được duyệt về cộng dồn khuyến mãi, hoàn quota sau huỷ, đổi điểm loyalty hoặc chia discount. Nêu rõ ca nào bị chặn bởi quyết định nghiệp vụ.

## Kiểm thử giao diện ứng dụng bắt buộc

Claude Code phải dùng trình duyệt/kiểm thử UI để thực hiện các ca có giao diện người dùng, không chỉ gọi endpoint. Mỗi ca UI phải lưu được bằng chứng (assertion, log hoặc ảnh chụp màn hình nếu harness hỗ trợ) về nội dung người dùng nhìn thấy và thao tác được.

### App khách hàng

- **Danh sách khuyến mãi:** mở mục Khuyến mãi, kiểm tra voucher còn hiệu lực được hiển thị đúng; voucher hết hạn/chưa bắt đầu/hết quota không được trình bày như đang dùng được.
- **Chi tiết quán:** mở trang quán, xem ưu đãi được gợi ý theo segment; voucher cá nhân của khách hiện đúng người; khách không đăng nhập không thấy ưu đãi riêng tư của tài khoản khác.
- **Đặt bàn:** chọn món/voucher trong `BookingView`; kiểm tra minimum, discount, tổng tiền và mã voucher sau khi thêm/bỏ món. Tải lại trang không nhân đôi discount hoặc lượt dùng.
- **Ví voucher:** mở wallet, kiểm tra active/expired/used và voucher thưởng mission; không hiện voucher cá nhân của người khác.
- **Điểm/rank/mission:** mở Passport/achievement sau check-in, review ảnh và mission; điểm, rank, progress và thưởng hiển thị đúng, không tăng khi refresh hoặc quét QR lại.
- **Lỗi có thể hiểu được:** thử mã sai/hết hạn/không đủ minimum; app phải hiện lý do rõ, giữ đơn/booking còn hiệu lực và không làm mất dữ liệu đang nhập.

### App cửa hàng

- **Quản lý voucher:** mở `PromotionsVoucherView`, tạo/sửa/tạm dừng voucher, nhập mức giảm, ngày hiệu lực, minimum, quota và đối tượng; lưu rồi tải lại phải giữ cấu hình đúng.
- **Mô phỏng khuyến mãi:** dùng màn mô phỏng của quán để so giá trị discount với kết quả server cho fixed/percent/BOGO/free item; không cho xem mô phỏng sai như kết quả checkout.
- **POS gọi món:** chọn món/modifier, áp voucher nếu tính năng POS đã được bật, thấy subtotal/discount/total trước khi chốt; thử bỏ món/chọn thêm món để xác nhận tính lại.
- **Tách/gộp bill và đổi bàn:** dùng giao diện POS/table board cho ca 39–49; trạng thái bàn, khách, voucher và order phải cập nhật ngay sau thao tác, không cần reload để che lỗi dữ liệu.
- **Quyền:** đăng nhập vai trò phù hợp/không phù hợp; quản lý voucher, override, discount và thao tác đơn phải hiện/ẩn đúng quyền, server cũng phải từ chối request trái quyền.

### Yêu cầu chứng minh phạm vi UI

Trong báo cáo cuối, Claude Code phải ghi cho từng ca:

1. App/màn hình đã mở (customer/shop/POS) và thao tác UI đã thực hiện.
2. Kết quả nhìn thấy trên màn hình: điểm, voucher, discount, tổng tiền, trạng thái booking/order/session.
3. Kết quả backend tương ứng (ID booking/order/voucher hoặc giá trị ledger) để chứng minh UI không chỉ hiển thị số giả.

Các ca 01–17 phải có kiểm tra UI app khách về điểm/rank/mission; 18–38 phải có kiểm tra UI khuyến mãi/đặt bàn/ví voucher; 39–50 phải có kiểm tra UI POS/bảng bàn và đối chiếu backend. Nếu một ca chỉ chạy API, ghi `UI CHƯA KIỂM THỬ`; ca đó không được tính là PASS.

## Định dạng báo cáo bắt buộc sau khi chạy

Claude Code phải trả đủ 50 dòng, mỗi tình huống một dòng, theo bảng:

| # | Tên | Giải quyết được? | Kết quả | Hệ thống đã xử lý thế nào | Khách bị ảnh hưởng / bị hủy | Bất biến vi phạm |
| - | --- | ---------------- | ------- | ------------------------- | --------------------------- | ---------------- |
| RWD-01 | Chỉ tạo booking | CÓ | PASS | Booking được xác nhận; không cộng điểm trước check-in | Không | Không |

- **CÓ + PASS:** mọi khách được phục vụ; hoặc yêu cầu không hợp lệ bị từ chối đúng luật trước khi booking/order được xác nhận. Không ai mất ưu đãi đã được xác nhận.
- **KHÔNG + ERROR:** nêu rõ khách/mã nhóm và ảnh hưởng cụ thể: bị tính điểm sai, mất voucher, bị thu thừa, bị chờ, tách/gộp bill sai, bị xếp chồng bàn hoặc bị huỷ.
- Nếu UI chưa được mở/kiểm thử, cột kết quả phải ghi `UI CHƯA KIỂM THỬ`; không tính là PASS.
- Không ghi `CÓ` nếu khách bị ảnh hưởng dù API không báo lỗi.
- Nếu thiếu quyết định nghiệp vụ, ghi `KHÔNG + ERROR` khi khách chịu ảnh hưởng; ghi rõ quyết định còn thiếu. Không tự đặt rule rồi báo PASS.

Cuối báo cáo ghi:

```text
Tình huống giải quyết được (CÓ + PASS): __ / 50
Tình huống không giải quyết được (KHÔNG + ERROR): __ / 50
Tổng số khách bị ảnh hưởng: __
Các mã ERROR: __
Các rule nghiệp vụ cần chủ dự án quyết: __
```

Chạy test trên data directory cô lập. Báo cả test tự động đã chạy và ca nào mới được đánh giá qua code nhưng chưa có automation; không coi ca chưa chạy là PASS.
