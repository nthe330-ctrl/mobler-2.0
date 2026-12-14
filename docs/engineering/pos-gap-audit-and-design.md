# POS gap audit & design (F01–F44) — Giai đoạn A

Ngày: 2026-12-14 · Repo: `mobler-2.0` @ `1e637c7` · SCHEMA_VERSION 12 · **Chưa sửa code.**

---

## 0. Bốn mâu thuẫn — cần chủ dự án quyết trước khi làm Giai đoạn B

Prompt dặn "chỗ nào mâu thuẫn → dừng và hỏi". Dưới đây là 4 chỗ prompt đi ngược quyết định đã ghi trong `docs/POS-PLAN.md` (ngày 2026-12-14):

| # | Prompt nói | Quyết định đã có | Đề xuất của tôi |
|---|---|---|---|
| M1 | B0.1: chuyển sang PostgreSQL **trước tiên** | Giữ JSON khi còn thử nghiệm; Postgres chỉ khi "chạy chính thức" | Làm GĐ1 trên JSON qua các method `db.*` (như đang làm). Postgres trở thành **cổng trước khi có tiền thật hoặc hóa đơn thật**, không phải bước đầu. Lý do: tiết kiệm 3–5 ngày + chi phí host, mà code GĐ1 vẫn không phải viết lại. |
| M2 | B0.2: tách `coreRoutes.ts` (1.852 dòng) thành module **như một bước riêng** | "Chỉ tách chỗ nào một slice chạm vào" | Module mới (`session`, `payment`, `shift`, `invoice`, `print`, `loyalty`) viết thành file riêng ngay từ đầu, giống `staff.ts` và `floorPlan.ts` đã làm. Phần cũ (booking/order) chỉ tách khi bước đó sửa tới. Không làm refactor riêng lẻ. |
| M3 | ~~Quy tắc 14: booking chỉ `completed` khi order `paid`~~ **Đã thay bằng quy tắc nền 2.1 (14/12/2026), xem dưới bảng** | Lượt ghé hợp lệ = check-in QR + quán bấm hoàn tất; **đơn POS không bắt buộc** (quán chỉ nhận đặt bàn, không dùng POS, vẫn cộng điểm/credit cho khách) | Giữ quyết định cũ. Thêm: **nếu** booking có order gắn vào thì checkout tự chuyển booking sang `completed`. Booking không có order vẫn hoàn tất bằng tay như hiện nay. |
| M4 | "Tiền: số nguyên TWD" | Hệ thống đa tiền tệ (`VND`/`USD`/`TWD`/`THB`); mỗi đơn chụp lại `currency_code` | Tiền = số nguyên theo **đơn vị nhỏ nhất của tiền tệ quán** + `currency_code` trên từng dòng. Riêng hóa đơn điện tử Đài Loan thì chỉ áp dụng cho quán dùng TWD. |

> **Cập nhật 14/12/2026: quy tắc nền 2.1 thay M3.** Booking `completed` chỉ khi nhân viên bấm **Kết thúc lượt ghé**, có hay không có đơn. Thanh toán và hoàn tiền không đổi trạng thái booking. Nút "hoàn tất" trên thẻ booking giờ chính là Kết thúc lượt ghé của phiên chứa booking đó. Check-in là một bước: kiểm tra hết rồi mới ghi `arrived` và mở phiên. Một phiên chứa được nhiều booking khi gộp bàn. Đã áp dụng ở B1.1.

Ngoài ra, 3 file prompt nhắc tới **không có trong repo**: `mobler-agent-prompt.md`, `mobler-core-build-plan.md`, `mobler-floorplan-agent-prompt.md`. Báo cáo này dựa trên `docs/POS-PLAN.md`, `docs/engineering/floorplan-audit-and-design.md` và code. Muốn tôi bám đúng luật trong 3 file đó thì cần gửi chúng.

---

## 1. Đối chiếu bảng hiện trạng (mục 3)

| Nhóm | Kết luận | Bằng chứng |
|---|---|---|
| Bàn | **Đúng, đã xong Tầng 0–1.** Đã tách registry/layout (`DiningTable` + `TableLayout`). Booking vẫn trỏ id cũ `t1…t8` (cố ý, quyết định D1), nhưng id là định danh bất biến, còn mã hiển thị (`code`) quán đổi được. Quán mới có 0 bàn. Bảng bàn trong màn vận hành còn dạng lưới, sẽ chuyển sang sơ đồ cùng tính năng khách vãng lai. | `shared/floorPlan.ts`, `backend/server/floorPlan.ts`, `db.ts` (v12) |
| Gọi món | **Đúng một phần.** POS là màn `apps/shop/.../PosView.tsx`, không có app riêng. Tuỳ chọn chỉ có 3 trường cứng `size/sugar/ice` lưu dạng chuỗi, chưa có nhóm modifier min/max và chưa đổi giá theo lựa chọn. Dòng món có chụp `name`/`price` (snapshot ✓). | `OrderRecord.items[].selected_options` (`db.ts:104`), `shared/menuOptions.ts` |
| Bếp | **Đúng.** Trạng thái `pending → preparing → served → paid / cancelled`, có `status_history` chỉ thêm dòng. Chưa có trạng thái bếp theo từng món, chưa có trạm, chưa in. | `ORDER_TRANSITIONS` (`db.ts:137`) |
| Thanh toán | **Chỉ là nhãn.** `payment_method` (`cash/momo/vnpay/card`) và `payment_status` nằm trên order, không có sổ thanh toán. `deposit_fee` của booking là con số không ai thu. Chưa có hoàn tiền. | `db.ts:120`, `coreRoutes.ts:786–952` |
| Ca | **Một nửa.** Nhân viên + PIN **đã hash bằng bcrypt**, có 4 vai trò và bảng quyền, khoá khi sai PIN nhiều lần. **`audit_logs` đã có** (B0.3 coi như xong phần lõi). Chưa có ca, tiền đầu ca hay thu/chi. Có một lỗ hổng tự ghi nhận: request không có phiên nhân viên được coi là chủ quán. | `backend/server/staff.ts:15–30, 70–90` |
| Báo cáo | **Đọc thẳng từ `orders`.** Không có sổ nên không đối soát được. | `AnalyticsView.tsx`, `useInsights.ts` |
| Điểm | **Khác mô tả.** `points` trên user là điểm Mobler (lượt ghé × hệ số + điểm nhiệm vụ). `shopLoyalty.ts` là **danh hiệu theo số lượt ghé**, không phải điểm tích luỹ của quán. Credit score v3 có sẵn. **Chưa có `loyalty_ledger` của quán** nên F42 phải làm mới. | `db.ts:43`, `shared/shopLoyalty.ts`, `backend/server/credit.ts` |
| Lưu trữ | **Đúng.** File JSON ghi nguyên tử + `.bak`, một tiến trình. Render free xoá đĩa mỗi lần deploy. SCHEMA_VERSION = **12**. | `db.ts:19`, `render.yaml` |
| Realtime | SSE có sẵn, chia topic theo shop/user. Đủ cho POS/KDS một quán, không cần WebSocket. | `backend/server/realtime.ts` |

---

## 2. Luồng hiện tại và chỗ đứt

```text
Booking ─confirm─► arrived (QR) ─shop bấm─► completed ─► mission/rank, credit ✓
                        ✗ không mở phiên phục vụ
Order (POS) ── table_id?, booking_id? ──► status 'paid'   (chỉ đổi nhãn)
        ✗ không có payments  ✗ không có ca  ✗ không in  ✗ không hóa đơn
        ✗ order paid không tác động booking  ✗ không có điểm của quán
```

Năm chỗ đứt, theo thứ tự cần nối: **(1)** bàn ↔ phiên phục vụ · **(2)** order ↔ sổ thanh toán ↔ ca · **(3)** order ↔ phiếu bếp · **(4)** thanh toán ↔ hóa đơn điện tử · **(5)** checkout ↔ booking/điểm quán.

---

## 3. Mô hình dữ liệu cuối (diff so với mục 6)

Lưu trên JSON (theo M1) dưới dạng các mảng mới trong `database.json`. Tên và kiểu giữ đúng mục 6 để sau này chuyển sang Postgres thẳng 1-1. Chỉ khác ở các điểm sau:

| Thay đổi | Lý do |
|---|---|
| `staff`: **giữ bản đang có** (`StaffRecord`, `pin_hash` bcrypt, `sessions_valid_from`, `pin_failures`), không tạo lại | Đã có và đã test (`test:staff`) |
| `audit_logs`: **giữ bản đang có**, thêm cột `device_id` khi có `devices` | Đã có |
| `orders`: **mở rộng `OrderRecord`**, không tạo bảng mới. Thêm `session_id`, `shift_id`, `type` (`dine_in/takeaway`), `order_no`, `pickup_at`, `prep_minutes`, `external_ref`, `version`. `source` mở rộng thành `'walk_in' | 'booking' | 'pos' | 'web' | 'delivery'` | "Một nguồn dữ liệu"; đơn cũ đọc được ngay (các trường đều tuỳ chọn) |
| `order_items`: giữ **mảng `items` lồng trong order**, thêm `id`, `modifiers_snapshot`, `seat_no`, `kitchen_status`, `price_override`, `override_by`, `void_reason`, `voided_by` | Trên JSON, lồng bên trong mới ghi nguyên tử được. Khi lên Postgres thì tách thành bảng. |
| Tiền mọi bảng: `amount` nguyên + `currency_code` | M4 |
| `payments.amount` âm = hoàn tiền, có `refund_of` trỏ dòng gốc | Quy tắc chỉ thêm dòng; F14 |
| `menu_items.modifier_group_ids` thay cho bảng nối `menu_item_modifier_groups` | JSON; giữ thứ tự bằng vị trí trong mảng |
| `size/sugar/ice` cũ: **chuyển thành 3 modifier group** của từng món khi migrate v13; trường cũ chỉ còn để đọc đơn cũ | Không tạo menu thứ hai (B1.2) |
| `service_sessions.kind` (`dine_in/takeaway/waitlist`) | Chừa chỗ cho F36/F37 |
| `print_jobs.kind`: `kitchen | void | receipt | proof | label` | Chừa chỗ cho F38 |
| `invoices.provider` + `provider_ref` | Đổi nhà cung cấp không phải migrate |
| `loyalty_programs` mặc định **không có dòng nào** (quán tự bật) | "Quán bắt đầu rỗng" |
| Thêm `idempotency_keys(key, shop_id, route, response, created_at)` | Quy tắc 9 áp cho mọi lệnh tạo tiền, không riêng `payments` |

Chừa chỗ cho GĐ2–4 (chỉ khai báo kiểu, không code): `orders.source='delivery'`, `orders.external_ref`, `pickup_at`, `print_jobs.kind='label'`, `kitchen_stations` (KDS dùng lại), `payments.method` mở rộng (`line_pay`, `jko`, `edc`), `payments.provider_ref`, `shops.branch_group_id`.

### Migration v12 → v13 và cách lùi lại

- **Chạy lúc khởi động**, chỉ chạy được một lần (kiểm tra `schema_version < 13`), giống cách v12 đang làm. Trước khi chạy, chép một bản `database.json.pre-v13-<ts>`.
- **Việc migration làm:** thêm các mảng rỗng, và gán `id` cho mỗi dòng món cũ. Option `size/sugar/ice` của đơn cũ chỉ đổi cách đọc, dữ liệu không bị sửa.
- **Cách lùi lại:** dừng server, chép bản `pre-v13` đè lên `database.json`, rồi deploy commit trước đó. Dữ liệu tạo sau migration sẽ mất; phải ghi rõ điều này trong ghi chú phát hành.
- **Test cho migration:** thêm vào `migration-test.ts` các trường hợp: chạy 2 lần cho kết quả như nhau; đơn cũ vẫn đọc được; tổng tiền trước và sau bằng nhau.

### Checkout nguyên tử trên JSON (B1.6)

Mọi thao tác ghi DB đều đồng bộ, chạy trong **một tiến trình**. Nhờ vậy, một hàm `db.checkout()` có thể kiểm tra mọi điều kiện trước rồi mới sửa dữ liệu trong bộ nhớ và ghi file **một lần**:

```text
1. Kiểm tra (chưa ghi gì): có ca đang mở, tổng tiền khớp, Idempotency-Key, `version` của order chưa đổi
2. Cấp số hoá đơn từ dải số (chỉ tăng next_no trong bộ nhớ)
3. Ghi trong bộ nhớ: payments + invoice (upload_status='pending') + order 'paid'
   + loyalty_ledger (checkout KHÔNG đổi booking, theo 2.1)
4. persist() một lần
```

Lỗi ở bất kỳ bước nào trước bước 4 thì bỏ toàn bộ thay đổi trong bộ nhớ (khôi phục từ bản chụp của các đối tượng liên quan).

**Việc tải hóa đơn lên trung tâm HĐĐT chạy sau, không nằm trong giao dịch.** Theo luật, số hóa đơn được cấp ngay lúc bán từ dải số đã nhận, còn việc tải lên có hạn 2 ngày (B2C) hoặc 7 ngày (B2B). Một vòng lặp nền (giống `noShow` sweeper) sẽ tải lên và thử lại. Vì vậy quy tắc 10 vẫn đạt được: giả lập lỗi khi **cấp số** thì không có gì được ghi; lỗi khi **tải lên** thì chỉ báo cảnh báo, không huỷ giao dịch.

Hai thiết bị cùng thanh toán một đơn (quy tắc 15): trường `version` (khoá lạc quan) cộng với chạy một tiến trình đảm bảo chỉ một lệnh thành công. Khi lên Postgres thì dùng `SELECT … FOR UPDATE`.

---

## 4. Thứ tự bước (đã chỉnh)

| Bước | Nội dung | Thay đổi so với prompt / lý do |
|---|---|---|
| B0.1 | **Thiết kế** lớp repository + kế hoạch Postgres (tài liệu, không code). Cổng: phải chuyển xong trước khi quán thật dùng tiền thật | M1 |
| B0.2 | Bỏ bước riêng. Module mới viết thành file riêng ngay từ đầu | M2 |
| B0.3 | `audit_logs` **đã có**. Chỉ thêm `device_id` và danh sách thao tác nhạy cảm mới | Đã làm một nửa |
| B0.4 | Sơ đồ bàn Tầng 0–1 **đã xong**; Tầng 2 (bảng bàn vận hành) gộp vào B1.1 | Đã chốt hôm nay |
| B1.1 | Phiên phục vụ F01–F04 **+ khách vãng lai + bảng bàn dạng sơ đồ** | Gộp yêu cầu khách vãng lai đã duyệt |
| B1.2 | Modifier F05–F07 | — |
| **B1.4** | Ca F17–F20 | **Lên trước In.** Thanh toán cần ca (quy tắc 8); In không chặn gì |
| **B1.5** | Sổ thanh toán F13–F14 | Lên trước |
| B1.9→**B1.6** | Điểm quán F42 | Checkout nguyên tử cần sổ điểm có sẵn |
| B1.6→**B1.7** | Checkout nguyên tử | Lúc đầu dùng `InvoiceProvider` giả (`fake`), sau thay bằng sandbox |
| B1.7→**B1.8** | Hóa đơn điện tử F21–F25 (sandbox) | Chặn bởi câu hỏi Q2 |
| B1.3→**B1.9** | In F09, F10, F12 | Chặn bởi câu hỏi Q4 (thiết bị, mẫu máy in); làm song song được với B1.8 |
| B1.10 | Báo cáo đối soát F26–F28 | Phải đọc từ sổ, nên làm cuối |
| B1.11 | E2E "một ngày bán" (DoD GĐ1) | — |

---

## 5. Test theo quy tắc (mục 7)

Mỗi quy tắc có ít nhất một kiểm tra trong suite e2e mới gọi qua API thật (cùng khung `backend/scripts/lib/e2e.ts`):

| Quy tắc | Suite | Kiểm tra chính |
|---|---|---|
| 1 | `session-e2e` | Mở phiên thứ hai trên bàn đang có phiên → 409; sau khi gộp bàn thì được |
| 2 | `session-e2e` | Chuyển/gộp/tách: số dòng món và tổng tiền trước = sau |
| 3 | `session-e2e` | Gộp hoặc tách đơn đã có dòng payment → 409 |
| 4 | `modifier-e2e` | Thiếu nhóm modifier bắt buộc → 400; vượt `max_select` → 400 |
| 5 | `modifier-e2e` | Sửa giá trong menu → đơn cũ giữ nguyên `unit_price` và snapshot |
| 6 | `print-e2e` | Huỷ món đã gửi bếp: không có quyền → 403; không lý do → 400; có đủ → in phiếu `void` + ghi `audit_logs` |
| 7 | `print-e2e` | Máy in giả "tắt": job giữ `pending`; "bật" lại → in đúng thứ tự, có cờ `late` |
| 8 | `shift-e2e` | Thanh toán khi chưa mở ca → 409 |
| 9 | `payment-e2e` | Tổng payment ≠ tổng đơn → chưa `paid`; gửi lại cùng Idempotency-Key → vẫn 1 dòng |
| 10 | `checkout-e2e` | Giả lỗi khi cấp số hoá đơn → 0 payment, order chưa `paid`, booking giữ nguyên |
| 11 | `refund-e2e` | Hoàn tiền: có dòng âm + 折讓/作廢 + điểm quán bị đảo; credit và rank **không đổi** |
| 12 | `invoice-e2e` | Số hoá đơn không trùng; hết dải số → từ chối; upload lỗi quá 12 giờ → có cảnh báo |
| 13 | `shift-e2e` | Đóng ca: tiền dự kiến đúng công thức; còn đơn mở → có cảnh báo |
| 14 | `session-e2e` (đã có), `checkout-e2e` | Theo 2.1: chỉ Kết thúc lượt ghé mới `completed`; booking không mua vẫn `completed`; thanh toán không đổi booking |
| 15 | `concurrency-e2e` (mở rộng suite đã có) | 2 lệnh thanh toán song song → đúng 1 lệnh 200, lệnh kia 409 |

Bổ sung: `migration-test` (v13), `i18n-test` (đủ 4 ngôn ngữ). Suite "một ngày bán" là DoD.

---

## 6. Thư viện đề xuất (miễn phí, an toàn, gỡ ra được)

| Việc | Đề xuất | Ghi chú |
|---|---|---|
| ESC/POS | `node-thermal-printer` (MIT) **trong agent in**, không đưa vào backend | Agent nhận job qua HTTP từ backend. Gỡ ra chỉ cần tắt agent. |
| Agent trên tablet | Capacitor + plugin TCP socket | Chỉ khi Q4 chọn tablet |
| QR/barcode cho 證明聯 | `qrcode` (MIT) | Mẫu hóa đơn (mã QR trái/phải, mã vạch Code39) theo quy chuẩn của Bộ Tài chính |
| Postgres (sau này) | `pg` + migration SQL đánh số | Không dùng ORM, giữ nguyên các method `db.*` |
| Còn lại | **Không thêm.** Đã có sẵn: bcrypt, SSE, khung e2e | — |

---

## 7. Câu hỏi

### Đã chốt (14/12/2026, chủ dự án)

| Mục | Quyết định |
|---|---|
| M1 | Đồng ý. Cổng: **không dùng tiền thật hoặc hóa đơn thật trước khi chuyển xong PostgreSQL và có sao lưu** |
| M2, M4 | Đồng ý |
| M3 | Thay bằng quy tắc nền 2.1 (chỉ Kết thúc lượt ghé mới `completed`) |
| Thứ tự bước (mục 4) | Đồng ý |
| Q2 Trung tâm HĐĐT | Dùng provider **fake** cho tới khi chọn được nhà cung cấp |
| Q4 Agent in | Chờ quyết định |
| Q5 Tỉ lệ tích điểm | Quán tự đặt, mặc định tắt |
| Q6 Quyền hoàn tiền, 作廢, mở két, đổi giá | Chỉ `manager` |
| Q7 Vị trí POS | Giữ trong `apps/shop` |
| Q8 Ghép thiết bị | Đưa vào B1.4 |
| Q9 Tiền cọc | Chờ PSP; cọc **không** ghi thành dòng tiền |
| Q10 Render xoá đĩa | Chấp nhận cho giai đoạn thử |

### Câu hỏi gốc

**Bốn mâu thuẫn ở mục 0 (M1–M4): cần quyết trước tiên.**

Các câu hỏi của mục 8:

1. **Host, PostgreSQL và chi phí hàng tháng.** Theo M1, câu này hoãn được tới trước pilot dùng tiền thật.
2. **Trung tâm hoá đơn điện tử (加值中心).** Chặn B1.8. Cần cả tài khoản sandbox.
3. **Quy tắc 14.** Xem M3.
4. **Agent in:** chạy trên tablet (Capacitor) hay máy riêng tại quán, và hỗ trợ chính thức mẫu máy in nào. *Đề xuất:* chương trình Node chạy trên một máy Windows hoặc mini PC tại quán. Lý do: không phụ thuộc tablet đang bật màn hình, và dễ cập nhật.
5. **Tỉ lệ tích điểm.** *Đề xuất:* quán tự đặt, mặc định là tắt.
6. **Vai trò mặc định.** Đã có `manager`, `cashier`, `server`, `kitchen` (chủ quán = tài khoản shop). Cần xác nhận bảng quyền cho các thao tác mới: hoàn tiền, 作廢, mở két, đổi giá. *Đề xuất:* chỉ `manager`.
7. **POS nằm trong `apps/shop` hay tách thành `apps/pos`.** *Đề xuất:* giữ trong `apps/shop`. Tách app chỉ khi cần ghép thiết bị (device pairing) riêng.

Câu hỏi phát sinh:

8. **Lỗ hổng "không có phiên nhân viên = chủ quán"** (`staff.ts:17`). Cần ghép thiết bị trước khi chạy thật. Có đưa `devices` vào B1.4 (ca gắn với thiết bị) không? *Đề xuất:* có.
9. **Tiền cọc booking:** hiện không thu thật. B1.5 có hiện cọc thành dòng thanh toán "đã thu" không, hay đợi cổng thanh toán (PSP)? *Đề xuất:* đợi PSP. Trước đó cọc chỉ là con số tham khảo, không ghi thành dòng tiền.
10. **Render free xoá đĩa mỗi lần deploy.** Dữ liệu POS thử nghiệm sẽ mất mỗi lần đẩy code. Có chấp nhận cho giai đoạn thử không?

---

## 8. Ước tính

Thời gian dưới đây là thời gian agent làm, kèm test.

| Bước | Ước tính | Độ tin cậy | Lý do |
|---|---|---|---|
| B0.1 (thiết kế) / B0.3 | 0,5 ngày | 85% | Phần lớn đã có |
| B1.1 phiên + vãng lai + sơ đồ vận hành | 2–3 ngày | 60% | Gộp/tách cần nhiều test; giao diện sơ đồ vận hành trên iPad |
| B1.2 modifier | 1,5–2 ngày | 65% | Migrate `size/sugar/ice` của menu và đơn cũ |
| B1.4 ca | 1 ngày | 75% | Công thức rõ ràng |
| B1.5 sổ thanh toán | 1,5 ngày | 70% | Idempotency + hoàn tiền |
| B1.6 điểm quán | 0,5–1 ngày | 75% | Sổ đơn giản |
| B1.7 checkout nguyên tử | 1 ngày | 65% | Rollback trong bộ nhớ phải chuẩn |
| B1.8 hóa đơn điện tử (sandbox) | 3–5 ngày | 40% | Phụ thuộc API của nhà cung cấp chưa chọn |
| B1.9 in | 2–4 ngày | 45% | Phần cứng thật, mạng LAN tại quán |
| B1.10 báo cáo | 1 ngày | 70% | Chỉ đọc từ sổ |
| B1.11 e2e một ngày bán | 1 ngày | 60% | Ghép mọi phần |
| **Tổng GĐ1** | **15–21 ngày** | **50%** | Rủi ro chính: hoá đơn điện tử và in, đều chặn bởi lựa chọn bên ngoài |
| Postgres (khi đi chính thức) | 3–5 ngày | 55% | Theo `POS-PLAN.md` |
