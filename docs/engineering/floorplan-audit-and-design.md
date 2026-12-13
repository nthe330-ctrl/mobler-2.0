# Sơ đồ bàn — Audit + Thiết kế (Giai đoạn A)

Ngày: 2026-12-14 · Trạng thái: **chờ chủ dự án duyệt** · Không có dòng code nào được sửa trong giai đoạn này.

> **Thiếu tài liệu gốc:** `mobler-agent-prompt.md` (Master Protocol) và `mobler-core-build-plan.md` **không có trong repo** (đã tìm toàn bộ thư mục). Báo cáo này theo task prompt + `docs/POS-PLAN.md`. Nếu hai file đó có luật khác, cần gửi lại để đối chiếu.

---

## 1. Bản đồ nơi dùng dữ liệu bàn

Mức ảnh hưởng: **C** = phải sửa ở Tầng 0, **B** = sửa ở Tầng 1/2, **—** = không ảnh hưởng / chỉ đọc tên.

### Backend
| File | Hàm / route | Dùng gì | Ảnh hưởng |
|---|---|---|---|
| `backend/server/db.ts:203` | `TableRecord extends Table` | `uid = shop:code`, `id` = mã `t1…`, x/y/width/height, `photo`, `status`, `operational_status` | **C** — thay bằng `DiningTable` + `TableLayout` |
| `db.ts:283` | `buildDefaultTables()` | chép `MOCK_TABLES`, tên tiếng Việt | **C** — xoá khỏi runtime |
| `db.ts:386` | seed DB rỗng | `shops.flatMap(buildDefaultTables)` | **C** — seed demo chuyển sang môi trường test |
| `db.ts:659` | `createShop()` | đẩy 8 bàn mặc định | **C** — quán mới 0 bàn |
| `db.ts:945` | migration v1→v2 | `data.tables = shops.flatMap(buildDefaultTables)` | **C** — giữ cho DB cũ, nhưng không được gọi `MOCK_TABLES` lúc chạy thật (đóng băng bản sao 8 bàn ngay trong migration) |
| `db.ts:644/648` | `getTable`, `updateTable` | tìm theo `(shop_id, id=code)` | **C** — đi qua `FloorPlanRepository` |
| `coreRoutes.ts:80-98` | `buildAvailability()` | trả `tables[{id,name,seats,type,photo,operational_status}]` + `reservations[{table_id,time}]` | **C** — đọc registry, `seats`→`seats_max`, lọc `active` + `bookable_online` cho booking mới |
| `coreRoutes.ts:133` | `syncTableForStatus` | arrived/completed → đổi `operational_status` + `status` | **C** — bỏ trường `status` trùng vai |
| `coreRoutes.ts:522` | `GET /api/shops/:id/availability` (public) | như trên + `accepting_bookings` | **C** |
| `coreRoutes.ts:845-898` | `POST` tạo booking | kiểm `table_id` tồn tại + `isTableFree`; tự chọn bàn theo `seats >= guests`; lưu `table_name` | **C** |
| `coreRoutes.ts:1124-1178` | tạo đơn có `table_id` | lưu thẳng | — (chỉ lưu id) |
| `coreRoutes.ts:1436` | `GET /merchant/shops/:id/tables` | board vận hành | **C** |
| `coreRoutes.ts:1728` | `PUT /merchant/shops/:id/tables/:code/status` | khoá/mở bàn | **C** — tham số thành `:tableId` |
| `coreRoutes.ts:1398` | cài đặt `acceptingBookings` | bật/tắt nhận đặt | **B** — cổng onboarding (quy tắc 6) |
| `noShow.ts:54` | trả bàn khi no-show | `updateTable(... table_id)` | **C** |
| `shopData.ts:234` | `pos-orders` | tìm bàn theo `t.id` | **C** |
| `adminRoutes.ts:293` | danh sách booking | chỉ đọc | — |

### Shared
| File | Dùng gì | Ảnh hưởng |
|---|---|---|
| `shared/types.ts:272` `interface Table` | x/y/kích thước + seats + type + `status` + `photo` chung một chỗ | **C** |
| `shared/data.ts:1124` `MOCK_TABLES` | 8 bàn + ảnh Unsplash | **C** — chỉ còn trong dữ liệu test |
| `shared/booking.ts:299` `AvailabilityTable` | `id, name, seats, type, photo, operational_status` | **C** — đổi `seats`, `type` (type chỉ để vẽ → ra khỏi registry) |
| `shared/booking.ts:326` `slotsOverlap` | chỉ so giờ | — (không đọc toạ độ, giữ nguyên) |
| `shared/booking.ts:355` `isTableFree` | `operational_status`, reservations | — logic giữ nguyên; **đã không đọc toạ độ** |

### Apps
| File | Hiện trạng | Ảnh hưởng |
|---|---|---|
| `apps/customer/.../BookingView.tsx:1096` | vẽ sơ đồ bằng **`MOCK_TABLES`**, còn trạng thái lấy từ server → khách thấy sơ đồ giả của mọi quán | **C/B** |
| `apps/customer/.../booking/InteractiveFloorPlan.tsx` | gán cứng t1–t4 tầng 1, t5–t8 tầng 2, toạ độ + số ghế + ảnh viết tay (27 chỗ) | **B** — thay bằng component dùng chung |
| `apps/customer/.../BookingsView.tsx:24` `localizeTableName` | dịch tên dạng "Bàn 1 (Bàn tròn)" | **B** — tên do quán đặt thì không dịch nữa |
| `apps/customer/.../BookingView.tsx:1135` | hiện `selectedTable.photo` | **C** — ảnh rỗng thì ẩn |
| `apps/shop/.../views/LiveBookingsView.tsx` | board dạng lưới (không phải sơ đồ), khoá/mở bàn | **B** — chế độ `operate` |
| `apps/shop/.../PosView.tsx` | chọn bàn cho đơn | **C** — dùng `tableId` |
| `apps/shop/.../SpatialFloorPlan.tsx` | **code chết** — không file nào import | Xoá |
| `apps/shop/.../ShopSettingsView.tsx` + `data/dashboardMock.ts` | **code chết** | Xoá |
| `apps/admin` | không dùng bàn | — |

### Test e2e gán cứng mã bàn `t1…t8`
`booking-e2e` (11), `checkin-e2e` (10), `achievements-e2e` (5), `robustness-e2e` (5), `sweeper-e2e` (5), `currency-e2e` (3), `nudge-e2e` (1). Sau Tầng 0 quán mới có 0 bàn → các test này cần helper **chỉ dành cho test** `seedTestFloorPlan(call, shop)` trong `backend/scripts/lib/e2e.ts`, đi qua API thật (lưu nháp → đăng).

---

## 2. Đối chiếu bảng hiện trạng (mục 2 của đề bài)

| Dòng | Kết luận | Ghi chú |
|---|---|---|
| `createShop()` gọi `buildDefaultTables` | **Đúng** | `db.ts:659` |
| `buildDefaultTables` chép `MOCK_TABLES`, tầng chỉ là quy ước | **Đúng** | Tầng chỉ tồn tại trong UI khách (`InteractiveFloorPlan`), backend không biết tầng |
| `interface Table` trộn toạ độ + booking, `status` trùng vai | **Đúng** | `shared/types.ts:272` |
| `MOCK_TABLES` có ảnh Unsplash | **Đúng**, và **nặng hơn mô tả**: app khách còn **vẽ** sơ đồ bằng `MOCK_TABLES` cho mọi quán | `BookingView.tsx:1096` |
| `TableRecord` `uid`, booking trỏ bằng mã | **Đúng** | `booking.table_id = 't1'`; mọi tra cứu là cặp `(shop_id, table_id)` |
| migration v1→v2 phụ thuộc seed | **Đúng** | `db.ts:945` |
| Lưu JSON, Render free xoá đĩa | **Đúng** | Đã có `.bak` + ghi nguyên tử (Slice 1); dữ liệu production trên Render: **UNKNOWN** |
| Shop app chỉ đổi được trạng thái bàn | **Đúng** | Có `SpatialFloorPlan` nhưng là code chết, chỉ hiển thị |

**Phát hiện thêm:**
1. **Lỗi sẵn có:** khi khách chọn bàn cụ thể, server **không kiểm số khách ≤ số ghế** (`coreRoutes.ts:862-871`); chỉ nhánh tự chọn bàn mới kiểm. 6 khách đặt được bàn 2 ghế. Sửa ở Tầng 0 (dùng `seats_max`).
2. `isTableFree`/`slotsOverlap` **đã không đọc toạ độ** — yêu cầu "logic đặt bàn không phụ thuộc toạ độ" về logic đã đạt; chỉ cần tách kiểu dữ liệu để không ai vô tình dùng.
3. Booking lưu sẵn `table_name` (bản chụp tên lúc đặt) → đổi `code` không làm hỏng lịch sử hiển thị.

---

## 3. Mô hình dữ liệu cuối (diff so với mục 3)

Giữ nguyên `Floor`, `TableLayout`, `Fixture` như đề bài. Các thay đổi:

| # | Thay đổi | Lý do | Cần duyệt? |
|---|---|---|---|
| D1 | **Bàn đã có giữ `id` cũ (`t1`…); chỉ bàn mới tạo mới dùng uuid.** `code` là trường riêng, đổi thoải mái. | `id` cũ đã **duy nhất trong quán và không đổi** — đúng vai của uuid. Giữ nó thì **không phải viết lại `table_id` của booking nào** → không thể có booking mồ côi, rollback chỉ là khôi phục file. Đề bài yêu cầu "gán uuid mới + cập nhật mọi booking": rủi ro cao hơn mà không thêm lợi ích. Quy tắc 1 (đổi `code` không ảnh hưởng booking) vẫn đạt. | **Có** — đổi ý nghĩa so với đề bài |
| D2 | Mọi tra cứu bàn luôn theo cặp `(shop_id, table_id)`; không dùng `uid` nữa | Đã như vậy ở mọi chỗ trong code | Không |
| D3 | `LayoutVersion` → mỗi quán **đúng 2 bản**: `published` và `draft?`, `version` tăng mỗi lần lưu nháp. **Không lưu lịch sử các bản đã đăng.** | Đề bài chỉ cần nháp/đăng + khoá lạc quan. Lịch sử phiên bản chưa ai cần; audit log (Slice A) đã ghi ai đăng lúc nào. | Có (bớt) |
| D4 | Registry runtime đọc từ **bản đã đăng**, lưu trong `db.floor_plans[shop_id] = { published, draft? }`. Không lưu bảng `tables` riêng song song. | Một nguồn sự thật; tránh lệch giữa bảng và snapshot | Không |
| D5 | `operational_status` **tách khỏi snapshot**: lưu ở `db.table_states[shop:tableId]` | Khoá/mở bàn trong ca là vận hành, không được tạo "nháp chưa đăng" và không được bị bản đăng mới ghi đè | Không |
| D6 | `AvailabilityTable` = `{ id, code, floor_id, seats_min, seats_max, zone_tags, bookable_online, operational_status, photo_url? }`. Bỏ `type`/`name` khỏi registry (`shape` thuộc layout). | Logic đặt bàn chỉ thấy registry | Không |
| D7 | Bàn `archived` vẫn nằm trong snapshot (để booking cũ còn hiển thị), không bao giờ xoá cứng | Quy tắc 2 | Không |
| D8 | Thêm `shop.floorplan_needs_review?: boolean` | Đề bài | Không |
| D9 | `photo_url` chỉ nhận URL do `storage.ts` của chính Mobler tạo (`isOurUrl`) | Chặn ảnh ngoài / ảnh giả | Không |

API: **không dùng** `/api/shop/floorplan` như đề bài. Một tài khoản quán có thể sở hữu nhiều quán, nên theo quy ước hiện có:

| Method | Path |
|---|---|
| GET | `/api/merchant/shops/:id/floorplan` |
| PUT | `/api/merchant/shops/:id/floorplan/draft` (body có `version`, lệch → 409 `FLOORPLAN_VERSION_CONFLICT`) |
| POST | `/api/merchant/shops/:id/floorplan/publish` (body `confirm_warnings?: true`) |
| DELETE | `/api/merchant/shops/:id/floorplan/draft` |
| GET | `/api/shops/:id/floorplan` (public, bản đã đăng, bỏ trường nội bộ) |

Quyền: chủ quán + nhân viên `manager` (dùng `staffAllowed` của Slice A, thêm quyền `floorplan.edit`). SSE: phát `floorplan.published` trên topic `shop:` và `availability:` có sẵn.

---

## 4. Kế hoạch migration (Tầng 0, schema v11 → v12)

1. **Sao lưu:** trước khi chạy, `loadDatabase` chép `database.json` → `database.json.pre-v12-<ts>` (ngoài `.bak` thường lệ). Không xoá bản sao tự động.
2. Với mỗi quán có bàn trong `data.tables`:
   - Tạo 2 `Floor`: "Tầng 1" (t1–t4), "Tầng 2" (t5–t8). Bàn có mã khác quy ước → "Tầng 1". Quán chỉ có bàn một nhóm → chỉ tạo tầng đó.
   - `DiningTable`: `id` = id cũ (D1), `code` = id cũ, `seats_min = 1`, `seats_max = seats`, `zone_tags = []`, `bookable_online = true`, `status = 'active'`, **`photo_url` bỏ trống**.
   - `TableLayout`: **1 ô lưới = 10 px** (mọi toạ độ/kích thước hiện có chia hết cho 10). `shape`: round→round, rect→rect, sofa→sofa. `rotation = 0`. Khung cho quán cũ 40 × 32 ô (vừa đúng toạ độ lớn nhất 400 × 320 px).
   - Ghi thẳng thành bản **published** (quán đang nhận đặt không bị gián đoạn), đặt `floorplan_needs_review = true`.
   - `operational_status` cũ → `table_states`.
3. Booking: **không sửa** (nhờ D1). Migration kiểm và log mọi booking có `table_id` không tìm thấy trong snapshot (đếm phải = 0).
4. Xoá `data.tables` sau khi chuyển xong.
5. **Idempotent:** chỉ chạy khi `schema_version < 12`; quán đã có `floor_plans[shop]` thì bỏ qua.
6. **Rollback:** dừng server → chép `database.json.pre-v12-<ts>` đè `database.json` → deploy commit trước đó. Không có rollback "tại chỗ" từ v12 về v11 (dữ liệu tạo sau migration sẽ mất — ghi rõ trong ghi chú phát hành).
7. **Test migration** (thêm vào `migration-test.ts` + `db-durability-test.ts`):
   - DB v11 có booking tương lai trên t3 và t6 → sau migration, booking vẫn trỏ được bàn, availability của ngày đó giữ nguyên các slot bị chiếm.
   - Không còn URL `unsplash` nào trong dữ liệu.
   - Chạy migration 2 lần → kết quả giống hệt.
   - Có file `pre-v12-*`.
   - Tạo quán mới → 0 tầng, 0 bàn; availability trả `tables: []`; đặt bàn trả 409 `FULLY_BOOKED`.

**Dữ liệu hiện có trên máy (chỉ đọc, không chỉnh):**

| Kho | Schema | Quán | Bàn | Booking | Booking tương lai đang hoạt động | Tài khoản quán |
|---|---|---|---|---|---|---|
| `backend/data` | v11 | 15 | 120 | 8 | 0 | 2 |
| `backend/data-demo` | v10 | 14 | 112 | 15 | 0 | 1 |
| `backend/data-public-demo` | v7 | 16 | 128 | 7 | 0 | 4 |

Mọi bàn đều là t1–t8 do seed sinh ra. Dữ liệu trên Render: **UNKNOWN**.

---

## 5. Thư viện / Skill đề xuất

**Không thêm thư viện.** SVG + Pointer Events (có sẵn trong trình duyệt) đủ cho kéo, đổi kích thước, xoay 90° và bám lưới trên chuột lẫn iPad. `motion` (đã cài) chỉ dùng cho hiệu ứng nếu cần. Undo/redo = ngăn xếp các bản nháp cũ (nháp là một object nhỏ, chép cả object mỗi bước là đủ).

Nếu Tầng 1 vướng (chọn nhiều + kéo nhóm trên iPad), mới cân nhắc `@dnd-kit/core` (~10 kB, MIT) — và sẽ hỏi trước.

---

## 6. Test cho từng quy tắc (mục 5)

Một file mới `backend/scripts/floorplan-e2e.ts` + đưa vào `test:e2e`.

| Quy tắc | Test |
|---|---|
| 1 | Đặt bàn → đổi `code` → đăng → booking vẫn hiện, check-in QR vẫn đổi đúng `operational_status` của bàn đó |
| 2 | Bàn/tầng có booking `pending`/`confirmed` tương lai: archive rồi đăng → 409 `FLOORPLAN_BOOKINGS_AFFECTED` kèm danh sách booking; huỷ booking → đăng được. Bỏ bàn khỏi snapshot (xoá cứng) → luôn bị từ chối |
| 3 | Booking 5 khách, giảm `seats_max` xuống 4 → đăng trả 409 `FLOORPLAN_CONFIRM_REQUIRED` + danh sách; gửi lại `confirm_warnings: true` → đăng được, booking giữ nguyên |
| 4 | Tắt `bookable_online` bàn có booking → booking cũ còn, check-in được; booking mới vào bàn đó → 409; tự chọn bàn bỏ qua bàn đó |
| 5 | Từng lỗi: trùng `code`, `seats_min < 1`, `seats_min > seats_max`, ra ngoài khung, bàn chồng bàn → 400 với mã riêng; bàn chồng vật cố định → đăng được + `warnings` |
| 6 | Quán chưa đăng sơ đồ: bật `acceptingBookings` → 409 `FLOORPLAN_REQUIRED`; đăng 1 tầng có 1 bàn active+online → bật được |
| 7 | Hai lần lưu nháp cùng `version` → lần 2 nhận 409, nháp giữ bản lần 1 |
| 8 | 10 request đặt cùng bàn/slot sau khi đăng sơ đồ mới → đúng 1 × 201, 9 × 409 `SLOT_TAKEN` (dùng lại cách đo `race.ts`) |
| + | Số khách > `seats_max` khi chọn bàn cụ thể → 409 (lỗi sẵn có ở mục 2) |
| + | Quyền: quán khác, nhân viên `cashier`/`server`/`kitchen` không sửa được; `manager` sửa được |
| + | Public `GET /api/shops/:id/floorplan` không lộ nháp, `table_states` hay dữ liệu nội bộ |

Mọi mã lỗi mới vào `shared/apiErrors.ts` + 4 ngôn ngữ (test `i18n` đã tự bắt thiếu).

---

## 7. Câu hỏi cho chủ dự án

Từ đề bài:
1. **Ô lưới:** đơn vị trừu tượng hay quy ra mét (vd 1 ô = 0,5 m)? *Đề xuất:* trừu tượng, khung mặc định 40 × 30 ô.
2. **Mẫu sơ đồ** khi bắt đầu? *Đề xuất:* chưa làm; màn rỗng có nút "Thêm tầng đầu tiên".
3. **Nhãn khu vực chuẩn** và cho quán tự thêm? *Đề xuất:* danh sách cố định (`indoor`, `outdoor`, `window`, `quiet`, `smoking`, `private_room`), chưa cho tự thêm (vì phải dịch 4 thứ tiếng và dùng làm bộ lọc tìm kiếm).
4. **Dữ liệu thật?** Trên máy chỉ có dữ liệu seed/demo, 0 booking tương lai (bảng mục 4). Render: **cần anh/chị xác nhận** có quán thật nào chưa.
5. **Ảnh bàn:** giữ (tuỳ chọn), dùng `storage.ts` + giới hạn 3 MB sẵn có? *Đề xuất:* giữ, không bắt buộc.

Mới phát sinh:
6. **Duyệt D1** (giữ id bàn cũ thay vì đổi uuid + viết lại booking)?
7. **Đường dẫn API** theo `/api/merchant/shops/:id/floorplan` thay vì `/api/shop/floorplan`?
8. **Gộp Tầng 1 + Tầng 2:** làm component dùng chung (`shared/components/FloorPlanView`, 3 chế độ) ngay từ Tầng 1 thay vì làm editor riêng rồi tách sau — ít code hơn, ít lỗi lệch hơn. Đồng ý?
9. **Chọn nhiều phần tử** (multi-select) có cần ngay ở Tầng 1 không? *Đề xuất:* hoãn; nhân bản + bám lưới đã đủ để vẽ nhanh.
10. Quán cũ sau migration có `floorplan_needs_review`: **chỉ nhắc** hay **chặn nhận đặt** đến khi quán xem lại? *Đề xuất:* chỉ nhắc.
11. Cho xoá 2 file code chết `SpatialFloorPlan.tsx`, `ShopSettingsView.tsx` (+ `dashboardMock.ts`)?
12. Gửi `mobler-agent-prompt.md` và `mobler-core-build-plan.md` nếu muốn áp dụng đúng luật trong đó.

---

## 8. Ước tính

| Tầng | Ước tính (thời gian agent làm + test) | Độ tin cậy | Lý do |
|---|---|---|---|
| 0 — Mô hình + migration | 0,5–1 ngày | 75% | Phạm vi rõ (bản đồ mục 1); rủi ro nằm ở 7 test e2e gán cứng `t1…` cần helper mới |
| 1 — Editor (đã gộp component dùng chung) | 2–3 ngày | 55% | Kéo/đổi cỡ/xoay trên iPad bằng tay khó đoán nhất; cần thử trên máy thật |
| 2 — Thay màn app khách + board vận hành | 0,5–1 ngày nếu duyệt câu 8 (nếu không: 1,5–2 ngày) | 70% | `BookingView` dài 1.100+ dòng, phải gỡ `MOCK_TABLES` cẩn thận |

Ngoài phạm vi (chỉ ghi chú): ghép bàn cho đoàn đông, gợi ý bàn theo số khách, chia khu cho nhân viên, sơ đồ theo khung giờ, PostgreSQL, màn POS.
