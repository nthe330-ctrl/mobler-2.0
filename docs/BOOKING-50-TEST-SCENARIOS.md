# 50 tình huống kiểm thử đặt bàn và vận hành bàn

Tài liệu giao cho Claude Code để viết/chạy kiểm thử cho luồng booking, check-in, bàn, phiên khách và hàng chờ của Mobler. Đây là **bộ tình huống kiểm thử**, chưa phải xác nhận các tính năng đều đã được triển khai.

## Mục tiêu kiểm thử

Mỗi ca phải chứng minh Mobler xử lý được tất cả khách trong tình huống mà không xếp hai nhóm vào cùng bàn, không làm mất booking và không tự huỷ khách để né xung đột.

- **PASS:** tất cả nhóm khách trong ca được phục vụ; nếu phải đợi thì được giữ trong hàng chờ với trạng thái/vị trí rõ ràng; không có hai phiên mở cùng giữ một bàn trong cùng khoảng thời gian; booking, bàn, session và thông báo khớp nhau.
- **FAIL:** có bàn bị cấp cho hai nhóm; booking báo `arrived` mà không có session đúng; bàn cũ bị giữ giả hoặc bàn mới không được giữ; đổi bàn làm mất booking; hệ thống âm thầm bỏ khách; hoặc bắt khách huỷ/nhân viên huỷ booking để giải quyết một xung đột đáng lẽ có thể tránh.
- Nếu dữ liệu đầu vào thực sự không thể xếp ngay, hệ thống phải giữ booking, báo nguyên nhân và đưa ra cách xử lý (bàn khác, giờ khác khách tự chọn, hoặc hàng chờ). **Không tự huỷ booking.** Các ca dưới đây đều có cách phục vụ tất cả nhóm trong ngày kiểm thử.

## Fixture chuẩn

Mỗi ca chạy với dữ liệu mới, đồng hồ giả lập theo giờ quán và không dùng dữ liệu thật.

| Bàn | Sức chứa | Đặc tính |
|---|---:|---|
| `T2` | 2 | Bàn riêng, không ghép |
| `T4A` | 4 | Có thể ghép với `T4B` |
| `T4B` | 4 | Có thể ghép với `T4A` |
| `T6` | 6 | Bàn riêng |
| `TA` | 2 | Bàn tiếp cận xe lăn, chỉ dùng nếu khách cần hoặc chấp thuận |

- Thời lượng giữ chỗ mặc định: 120 phút. No-show grace mặc định: 20 phút. Cấu hình cụ thể của ca sẽ ghi nếu khác.
- Các khoảng giờ có dạng `[bắt đầu, kết thúc)`. Nhóm đã rời bàn và session đã đóng thì bàn mới được tính là trống.
- `TA` là bàn dành cho khách yêu cầu tiếp cận; không dùng nó làm bàn thay thế mặc định cho khách không cần tiếp cận nếu việc đó làm mất khả năng phục vụ khách cần bàn.
- Với các ca có bàn ghép, chỉ ghép `T4A + T4B`; không tự ghép bàn không liền kề.
- Dùng khách và booking riêng cho từng nhóm, trừ khi ca kiểm tra đặt lặp hoặc một khách có nhiều booking.

## 50 tình huống

### A. Đặt chỗ, sức chứa và chọn bàn

| # | Tình huống và thao tác | Kết quả bắt buộc |
|---:|---|---|
| 01 | Hai booking, mỗi booking 2 khách, cùng 18:00; chọn bàn tự động. | Hai booking được xác nhận ở hai bàn khác nhau; mỗi bàn đủ chỗ; không trùng reservation. |
| 02 | Hai booking cùng 18:00: nhóm 4 khách và nhóm 2 khách; bàn `T4A`, `T4B`, `T2` còn trống. | Nhóm 4 được xếp bàn 4; nhóm 2 được xếp bàn 2; không để nhóm 4 chiếm bàn 2. |
| 03 | Nhóm 5 khách đặt 18:00; `T6` trống, các bàn khác nhỏ hơn. | Chọn `T6`; không tách nhóm hoặc báo bàn 4 đủ chỗ. |
| 04 | Nhóm 3 khách đặt; `T2` và `T4A` trống. | Chọn bàn đủ chỗ (`T4A`); không xếp vào `T2`. |
| 05 | Nhóm 2 khách cần xe lăn; `TA` và `T4A` trống. | Ưu tiên `TA`; thuộc tính tiếp cận còn nguyên trên booking/session. |
| 06 | Nhóm 2 khách không cần bàn tiếp cận; `TA` và `T2` trống, sau đó nhóm có nhu cầu tiếp cận đặt cùng giờ. | Nhóm đầu không chiếm `TA` nếu có bàn phù hợp khác; nhóm sau được xếp `TA`. |
| 07 | Nhóm 7 khách đặt cùng giờ; `T4A + T4B` ghép được, `T6` cũng trống. | Xếp vào `T4A + T4B` nếu chính sách cho phép ghép; ghi một session sở hữu cả hai bàn. |
| 08 | Nhóm 7 khách; `T6` trống nhưng không đủ chỗ, `T4A + T4B` trống và ghép được. | Hệ thống chọn cặp bàn ghép; không từ chối chỉ vì không có bàn đơn đủ 7 chỗ và không tách nhóm. |
| 09 | Bàn `T4A` đã có booking 18:00; booking mới 18:30, thời lượng giữ chồng nhau; `T4B` trống. | Booking mới được xếp `T4B`; hệ thống không coi khác giờ bắt đầu là không xung đột. |
| 10 | Bàn `T4A` có booking 18:00–20:00; booking mới bắt đầu đúng 20:00, cùng duration 120 phút. | Cho phép dùng lại từ 20:00 theo quy tắc khoảng nửa mở; không báo trùng nếu slot thực sự không overlap. |
| 11 | Booking `T2` lúc 18:00 bị từ chối; nhân viên thử tạo booking khác cho cùng bàn/slot. | Reservation của booking bị từ chối không giữ bàn; booking mới được phép dùng `T2`. |
| 12 | Booking 18:00 đang `pending`, booking khác xin đúng bàn/slot. | Chính sách giữ bàn cho pending được áp dụng nhất quán; không xác nhận cả hai cùng một bàn. |
| 13 | Hai thiết bị đồng thời gửi booking cho bàn cuối cùng `T2`, cùng giờ. | Chỉ một booking nhận bàn; booking còn lại được báo xung đột và giữ lựa chọn, không ghi hai reservation. |
| 14 | Khách gửi lại cùng request do mạng timeout (cùng idempotency/request identity). | Không tạo booking trùng; khách nhận lại kết quả booking ban đầu. |
| 15 | Khách thay đổi số người từ 2 lên 5 sau khi đã giữ `T2`; `T6` trống. | Hệ thống chuyển sang `T6` sau khi xác nhận; booking chỉ giữ bàn mới, không giữ cả hai. |

### B. Đến sớm, trễ, no-show và check-in

| # | Tình huống và thao tác | Kết quả bắt buộc |
|---:|---|---|
| 16 | Booking `T4A` 18:00; khách đến 17:30, `T4A` trống và ca không có booking chồng trước đó. | Check-in và mở đúng một session; booking thành `arrived`; bàn thành `occupied`. |
| 17 | Cùng ca 16 nhưng `T4A` đang có walk-in chưa rời; `T4B` trống. Nhân viên chọn bàn thay thế. | Server xác thực `T4B` đủ chỗ và không bị giữ; cập nhật booking sang `T4B`, audit lý do/thay đổi, mở session trên `T4B`; booking vẫn giữ trạng thái confirmed nếu kiểm tra thất bại. |
| 18 | Như ca 17 nhưng bàn thay thế `T4B` đang có session mở. | Trả lỗi xung đột; không đổi `booking.table_id`, không ghi `arrived`, không tạo session thứ hai. |
| 19 | Như ca 17 nhưng bàn thay thế đang `locked`. | Từ chối bàn thay thế; booking vẫn confirmed và còn giữ bàn cũ. |
| 20 | Như ca 17 nhưng bàn thay thế chỉ chứa tối đa 2 khách trong khi booking có 4 khách. | Từ chối bàn thay thế vì thiếu chỗ; không check-in một phần nhóm. |
| 21 | Như ca 17 nhưng bàn thay thế đang giữ cho booking khác có giờ trùng. | Không dùng bàn đó; booking khác vẫn giữ nguyên; booking cần chuyển vẫn chưa bị đánh dấu arrived. |
| 22 | Bàn thay thế có booking khác nhưng khung giờ không overlap với lượt hiện tại; cả hai nhóm đều đến đúng giờ của mình. | Cho phép sắp lịch nếu không overlap theo duration; booking sau vẫn giữ bàn cho slot của họ. |
| 23 | Quét QR của booking cùng lúc trên hai máy POS. | Tối đa một session được mở; một lần check-in thành công; lần còn lại nhận kết quả đã check-in/xung đột mà không cộng điểm lần hai. |
| 24 | Quét lại QR sau khi booking đã arrived. | Không tạo session mới, không đổi bàn, không cộng credit/mission lần nữa. |
| 25 | Quét QR chưa xác nhận (`pending`). | Từ chối; booking không đổi trạng thái, không chiếm bàn và không mở session. |
| 26 | Quét QR đã cancelled/rejected/no_show/expired. | Từ chối theo trạng thái; không mở session hay chiếm bàn. Nếu no-show được khôi phục hợp lệ, phải xác nhận lại trước khi check-in. |
| 27 | Booking đã đến đúng giờ trong cửa sổ check-in; bàn được giữ đúng cho booking. | Check-in thành công; credit theo đúng quy tắc hiện hành; không liên quan tới việc đã gọi món hay chưa. |
| 28 | Booking đến sớm hơn cửa sổ cho phép; bàn đang được booking trước sử dụng. | Không nhận vào bàn đang có khách; giữ booking confirmed và đề xuất chờ/bàn thay thế khi phù hợp. |
| 29 | Booking đến trễ nhưng còn trong grace; bàn giữ ban đầu bị chiếm do lỗi vận hành, bàn khác đủ chỗ. | Nhân viên chuyển sang bàn thay thế hợp lệ; booking không bị tính no-show hoặc huỷ vì lỗi bàn của quán. |
| 30 | Khách đến ngay sau thời điểm hết grace, hệ thống vừa tự đánh dấu no-show nhưng quán chưa xác nhận. | Không tự động trừ điểm chỉ do sweeper; cho luồng khôi phục theo rule hiện tại rồi check-in bằng QR; không tạo hai visit. |
| 31 | Khách đến sau khi no-show đã được quán xác nhận; có bàn khác trống và quán đồng ý nhận lại. | Thực hiện khôi phục no-show theo quy trình có audit, sau đó check-in; đảo đúng sự kiện no-show, không cộng/trừ lặp. |
| 32 | Booking không có `table_id` do dữ liệu cũ; khách đến, còn `T4A` trống. | Nhân viên chọn bàn; server mở session không trùng và gắn booking vào session; không báo check-in hoàn tất nếu chưa có cách xử lý vị trí theo rule. |

### C. Bàn đang sử dụng, chuyển bàn và gộp bàn

| # | Tình huống và thao tác | Kết quả bắt buộc |
|---:|---|---|
| 33 | Walk-in đang ngồi `T4A`; một booking giữ `T4A` cho giờ sau. Nhóm walk-in còn dùng bàn khi booking đến. | Không check-in booking vào session walk-in; đưa booking sang bàn hợp lệ hoặc báo điều phối; không làm mất booking. |
| 34 | Walk-in đang ngồi `T4A`; nhân viên chuyển họ sang `T4B`, booking sắp tới giữ `T4A`. | Chuyển thành công nếu `T4B` trống/không bị giữ; booking vẫn giữ `T4A`; order/session đi theo walk-in. |
| 35 | Nhân viên chuyển session sang bàn đích đang giữ cho booking khác trong khung overlap. | Chỉ manager/owner được override, bắt nhập lý do; audit ghi bàn đích và booking bị ảnh hưởng; không âm thầm xoá reservation. |
| 36 | Nhân viên thường chuyển session sang bàn đang giữ cho booking khác, không có quyền quản lý. | Từ chối; session vẫn ở bàn cũ, booking đích không đổi. |
| 37 | Hai booking cùng giờ được xếp hai bàn ghép `T4A`/`T4B`; khách muốn ngồi chung. | Gộp thành một session có hai bàn và hai booking; mỗi booking liên kết session; không mất booking nào. |
| 38 | Gộp hai session mà một booking đã huỷ trước thao tác. | Không gắn booking huỷ vào session đang hoạt động; booking còn hiệu lực vẫn được phục vụ; audit/trạng thái đúng. |
| 39 | Một session gồm hai booking gộp bàn; kết thúc lượt ghé. | Cả hai booking arrived chuyển completed đúng một lần; session đóng; tất cả bàn của session được nhả. |
| 40 | Chuyển một session nhiều bàn, chỉ rời một bàn và giữ bàn còn lại. | Chỉ bàn được rời mới trống; session tiếp tục sở hữu các bàn còn lại; table log phản ánh đúng. |
| 41 | Nhân viên bấm “bàn trống” khi bàn thuộc session mở. | Server từ chối; chỉ đóng phiên hợp lệ mới giải phóng bàn. |
| 42 | Nhân viên đóng visit khi còn order chưa thanh toán. | Theo rule hiện tại, từ chối đóng và liệt kê order còn mở; booking chưa completed, bàn vẫn occupied. Không tự huỷ order/booking. |

### D. Walk-in, hàng chờ và tính công bằng

| # | Tình huống và thao tác | Kết quả bắt buộc |
|---:|---|---|
| 43 | Bàn `T4A` đang giữ cho booking đến trong 30 phút; walk-in 2 khách xin bàn, `T2` trống. | Xếp walk-in vào `T2`; giữ nguyên `T4A` cho booking. |
| 44 | Booking 2 khách giữ `T4A` lúc 19:00; `T2` còn trống. Manager cho walk-in ngồi `T4A` với lý do; booking sau đó đến. | Ghi override; khi booking tới chuyển họ sang `T2`, cập nhật reservation/session/audit; cả walk-in và booking đều được phục vụ, booking không bị huỷ. |
| 45 | Bàn trống nhưng không đủ chỗ cho nhóm đầu hàng chờ; bàn phù hợp kế tiếp vừa trống cho nhóm sau. | Gọi nhóm phù hợp với bàn; nhóm đầu tiếp tục giữ vị trí và được cập nhật ETA, không bị bỏ qua/xoá. |
| 46 | Khách được gọi nhưng không phản hồi trong thời hạn; nhóm kế tiếp vừa bàn được. | Áp dụng số lần gọi và thời hạn đã cấu hình; đánh dấu skipped/called-expired, giữ lịch sử; không biến thành booking no-show hay trừ credit. |
| 47 | Booking đến cùng lúc hàng chờ; booking có bàn đã giữ, hàng chờ có nhóm vừa bàn được. | Tôn trọng reservation booking; sắp hàng chờ sang bàn phù hợp khác hoặc giữ chờ; không tranh cùng bàn. |
| 48 | Nhóm walk-in đổi từ ăn tại chỗ sang mang đi trước khi gọi món; sau đó một nhóm khác nhận bàn. | Đóng/hủy session chưa có order theo lý do phù hợp; bàn trống sau khi xác nhận; đơn mang đi không giữ bàn. |

### E. Độ bền dữ liệu, quyền và realtime

| # | Tình huống và thao tác | Kết quả bắt buộc |
|---:|---|---|
| 49 | Hai nhân viên trên hai thiết bị cùng nhận booking, một người chọn bàn thay thế `T4B`, người kia thao tác check-in bàn gốc. | Chỉ một kết quả nhất quán được commit; không có hai session, không hai bàn cùng ghi là của booking; thiết bị còn lại nhận lỗi xung đột và tải trạng thái mới. |
| 50 | Server trả lỗi/lỗi ghi dữ liệu giữa lúc đổi bàn + check-in; sau đó nhân viên tải lại. | Không để booking ở trạng thái nửa chừng (table_id mới nhưng chưa arrived/session, hoặc arrived nhưng thiếu session). Có thể thử lại an toàn; không cộng credit/mission hay phát thông báo thành công trùng. |

## Assertion chung Claude Code phải áp dụng sau mỗi ca

1. Không có hai `service_sessions` trạng thái open cùng chứa một table ID.
2. Mỗi booking `arrived` trong các ca này có đúng một open/closed session lịch sử chứa booking đó; không có booking nằm trong hai phiên mở.
3. Booking bị check-in từ chối vẫn giữ trạng thái và `table_id` trước đó; không phát sinh credit/mission/check-in notification.
4. Booking đổi bàn thành công thì availability/reservation, table state, session và thông tin realtime đều dùng cùng table ID mới; bàn cũ không bị giữ sai.
5. Bàn đang có session không thể bị đặt là available hoặc giao cho nhóm khác.
6. Booking không bị huỷ/từ chối tự động bởi hệ thống để giải quyết cạnh tranh bàn. Nhóm không thể xếp ngay phải còn booking/hàng chờ và có thông báo có thể hành động.
7. Mỗi lần đến hợp lệ chỉ ghi credit/mission một lần; check-in lặp không tạo thưởng hoặc session lặp.
8. Chạy lại cùng test nhiều lần phải cho kết quả ổn định; dữ liệu test được cô lập và không chạm `backend/data` thật.

## Yêu cầu khi Claude Code thực hiện

- Viết test tự động trong suite booking/session hiện có; không sửa rule nghiệp vụ để làm test xanh nếu chưa có quyết định chủ dự án.
- Mỗi ca có mã `BKG-01` đến `BKG-50`, nêu rõ bước setup, request/action, và assertion.
- Có test API/service cho toàn bộ ca; các ca liên quan thao tác bàn trên giao diện (đặc biệt 17, 35, 44, 49) cần thêm kiểm tra UI hoặc ghi rõ phần còn thiếu.
- Chạy test mới và các test booking, check-in, session, credit, points liên quan. Báo số PASS/FAIL theo mã ca; không gộp nhiều ca vào một assertion chung.
- Nếu test phát hiện hệ thống không thể xếp khách mà vẫn giữ booking an toàn, báo FAIL với state trước/sau, không tự đổi booking thành cancelled để làm ca đạt.

## Định dạng báo cáo bắt buộc sau khi chạy test

Claude Code phải trả lời **đủ 50 dòng**, mỗi tình huống một dòng, theo bảng sau:

| # | Tên | Giải quyết được? | Kết quả | Hệ thống đã xử lý thế nào | Khách bị ảnh hưởng / bị hủy | Bất biến vi phạm |
| - | --- | ---------------- | ------- | ------------------------- | --------------------------- | ---------------- |
| BKG-01 | Hai booking cùng giờ, hai bàn | CÓ | PASS | Xếp hai nhóm vào hai bàn khác nhau | Không | Không |

Quy tắc đánh giá:

- **CÓ + PASS:** mọi khách được phục vụ; hoặc một yêu cầu không hợp lệ/bất khả thi bị từ chối đúng luật ngay lúc đặt, trước khi booking được xác nhận. Không bàn nào bị xếp chồng; khách có booking đã xác nhận không bị huỷ, bị đẩy khỏi bàn hay bị bỏ quên.
- **KHÔNG + ERROR:** có khách không được xử lý suôn sẻ. Ghi rõ tên/mã nhóm khách và chuyện đã xảy ra: phải đứng chờ ngoài dự kiến, booking bị huỷ, bị xếp chồng bàn, mất lượt, bị tính điểm sai hoặc bị ảnh hưởng theo cách khác.
- Không ghi **CÓ** nếu dù không có lỗi API, khách vẫn bị ảnh hưởng. “Không báo lỗi” không đồng nghĩa “đã giải quyết”.
- Cột **Bất biến vi phạm** ghi tên bất biến cụ thể (ví dụ: `một bàn — tối đa một session mở`, `booking arrived phải có session`, `không tự huỷ booking`) hoặc `Không`.
- Nếu một ca có nhiều nhóm, nêu riêng từng nhóm bị ảnh hưởng; không chỉ ghi tổng quát “khách bị ảnh hưởng”.

Cuối bảng phải có tổng kết:

```text
Tình huống giải quyết được (CÓ + PASS): __ / 50
Tình huống không giải quyết được (KHÔNG + ERROR): __ / 50
Tổng số khách/nhóm khách bị ảnh hưởng: __
Các mã tình huống ERROR: __
```

Không được chỉ báo tổng PASS/FAIL của test runner thay cho bảng này. Nếu test chưa chạy được hoặc thiếu dữ liệu để kết luận một ca, ghi `CHƯA XÁC MINH` và nêu lý do; không tự tính ca đó là PASS.
