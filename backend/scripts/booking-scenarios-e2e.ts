/**
 * 50 booking / table / party scenarios, on the real API.   npm run test:scenarios
 *
 * A REPORT, not a gate: it prints PASS/ERROR per scenario and the invariants each one broke,
 * and exits 1 when any scenario is ERROR. It is not part of `npm test`, because ERRORs here
 * are findings to decide on, not regressions. Business code is never changed to make one pass.
 *
 * Fixed clock: the server runs in this process and the global Date is replaced by a clock the
 * suite sets (day D = 2027-03-10, Asia/Taipei). The no-show sweeper is run by hand whenever the
 * clock moves, as the real interval would. Every scenario builds its own shops, staff and
 * customers from the fixture, so none sees another's data.
 */
import {
  Ctx, Scenario, D, D1, setClock, startServer, stopServer, runScenarios, call, rawCall, sessions, db,
  makeShop, makeCustomer, Cust, Shop, book, confirm, booked, scan, seat, move, endVisit, pos, setTable, sessionAt, sessionsOf,
  bk, tableState, score, creditEvents, points, audits, tick, pay, sessionTotal, sessionLines
} from './lib/scenarioHarness';

await startServer(3996);
// ---------- the 50 scenarios ----------
const S: Scenario[] = [];
const sc = (n: number, name: string, run: (x: Ctx) => Promise<void>) => S.push({ n, name, run });

// A. Creating bookings
sc(1, 'Hai khách đặt cùng bàn cùng giờ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const [a, b] = await Promise.all([book(u1, s, 't3', '18:00'), book(u2, s, 't3', '18:00')]);
  x.checkInvariants('đặt song song');
  const ok = [a, b].filter(r => r.status === 201).length, taken = [a, b].filter(r => r.data.code === 'SLOT_TAKEN').length;
  x.expect(ok === 1 && taken === 1, 'đúng 1 booking, người kia SLOT_TAKEN', [a.status, a.data.code, b.status, b.data.code]);
});
sc(2, 'Đặt cách nhau ít hơn một khung', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  await booked(x, u1, s, 't3', '18:00');
  const r = await book(u2, s, 't3', '19:30');
  x.expect(r.status !== 201, 'booking 19:30 phải bị từ chối', r.data.code);
});
sc(3, 'Đặt đúng ranh giới khung', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b1 = await booked(x, u1, s, 't3', '18:00'), b2 = await booked(x, u2, s, 't3', '20:00');
  if (!b1 || !b2) return;
  tick(x, '18:00'); x.expect((await scan(s, b1)).status === 200, 'U1 check-in 18:00');
  tick(x, '19:55'); x.expect((await endVisit(s, sessionsOf(b1)[0]?.id)).status === 200, 'U1 kết thúc lượt ghé 19:55');
  tick(x, '20:00'); const r = await scan(s, b2);
  x.expect(r.status === 200 && sessionAt(s, 't3')?.booking_ids.includes(b2), 'U2 check-in T3 lúc 20:00', r.data.code);
});
sc(4, 'Nhóm đông hơn sức bàn', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const r = await book(u1, s, 't3', '18:00', { guests: 5 });
  x.expect(r.status !== 201 && r.data.code === 'TABLE_PARTY_SIZE', 'từ chối, lỗi về số chỗ', [r.status, r.data.code]);
});
sc(5, 'Nhóm lớn hơn mọi bàn', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const auto = await book(u1, s, null, '18:00', { guests: 10 });
  const t8 = await book(u1, s, 't8', '18:00', { guests: 10 });
  x.expect(auto.status !== 201 && t8.status !== 201, '10 khách bị từ chối (tự xếp và T8)', [auto.status, auto.data.code, t8.status, t8.data.code]);
});
sc(6, 'Đặt bàn đang khóa', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  await setTable(s, 't4', 'locked');
  const r = await book(u1, s, 't4', '18:00');
  x.expect(r.status !== 201, 'T4 khóa phải từ chối', [r.status, r.data.code]);
});
sc(7, 'Đặt giờ đã qua', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const r = await book(u1, s, 't3', '13:30');
  x.expect(r.status !== 201, '13:30 lúc 14:00 phải từ chối', [r.status, r.data.code]);
});
sc(8, 'Quán tạm ngưng nhận đặt', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b1 = await booked(x, u1, s, 't3', '18:00'); if (!b1) return;
  await call('PUT', `/merchant/shops/${s.id}`, { bookingSettings: { acceptingBookings: false } }, s.T);
  const r = await book(u2, s, 't4', '18:00');
  x.expect(r.status !== 201 && r.data.code === 'SHOP_PAUSED', 'U2 bị từ chối SHOP_PAUSED', [r.status, r.data.code]);
  x.expect(bk(b1).status === 'confirmed', 'booking U1 giữ nguyên');
  tick(x, '18:00'); x.expect((await scan(s, b1)).status === 200, 'U1 vẫn check-in được');
});

// B. Check-in
sc(9, 'Đến đúng giờ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  const p0 = await points(u1);
  tick(x, '18:00'); const r = await scan(s, b);
  x.expect(r.status === 200 && bk(b).status === 'arrived', 'arrived');
  x.expect(sessionsOf(b).length === 1 && sessionAt(s, 't3')?.booking_ids.includes(b), 'đúng 1 phiên trên T3');
  const ev = creditEvents(u1, b);
  x.expect(ev.length === 1 && ev[0].kind === 'on_time', 'credit ghi on_time (+1)', ev);
  if (ev[0]?.delta === 0) x.note('credit đang 100 (trần) nên +1 thực cộng 0');
  const p1 = await points(u1);
  x.expect(p1 - p0 === 30, 'điểm lượt ghé +30 một lần', [p0, p1]);
});
sc(10, 'Đến sớm trong cửa sổ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '17:40'); const r = await scan(s, b);
  x.expect(r.status === 200, 'check-in 17:40 thành công', r.data.code);
});
sc(11, 'Đến sớm, bàn còn khách trước', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '15:30'); const w = await seat(s, 't3', { as: s.W });
  x.expect(w.status === 201, 'walk-in 15:30 vào T3 hợp lệ (Δ150)', w.data.code);
  tick(x, '17:45');
  const own = await scan(s, b);
  x.expect(own.status === 409, 'T3 còn khách: check-in tại T3 bị từ chối', own.data.code);
  const alt = await scan(s, b, 't4', s.M);
  x.expect(alt.status === 200 && bk(b).table_id === 't4', 'check-in vào T4, booking.table_id = T4', alt.data.code);
  x.expect(audits(s).some((e: any) => e.action === 'booking.check_in_other_table' && e.entity_id === b), 'có audit đổi bàn');
  x.expect(sessionAt(s, 't3')?.id === w.data.session?.id, 'T3 vẫn của walk-in');
});
sc(12, 'Trễ trong grace', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:10');
  x.expect(bk(b).status === 'confirmed', 'bàn vẫn giữ lúc 18:10');
  const r = await scan(s, b);
  x.expect(r.status === 200, 'check-in 18:10', r.data.code);
  const ev = creditEvents(u1, b);
  x.expect(ev[0]?.kind === 'late' && score(u1) === 98, 'credit −2', [ev, score(u1)]);
});
sc(13, 'Trễ quá grace, chưa báo', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:25');
  x.expect(bk(b).status === 'no_show' && bk(b).status_history!.at(-1)!.by === 'system', 'hệ thống nhả bàn (no_show)', bk(b).status);
  x.expect(score(u1) === 100 && creditEvents(u1, b).length === 0, 'credit không tự trừ', score(u1));
  tick(x, '18:30'); const w = await seat(s, 't3');
  x.expect(w.status === 201, 'U1 đến 18:30 được xếp như vãng lai vào T3', w.data.code);
});
sc(14, 'Đã bấm "Tôi đang tới"', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '17:55'); const late = await call('POST', `/me/bookings/${b}/running-late`, {}, u1.T);
  x.expect(late.status === 200, 'báo "Tôi đang tới"', late.data);
  tick(x, '18:20'); x.expect(bk(b).status === 'confirmed', 'không nhả lúc 18:20');
  tick(x, '18:30'); const r = await scan(s, b);
  x.expect(r.status === 200, 'check-in 18:30 thành công', r.data.code);
  const ev = creditEvents(u1, b);
  x.note(`gia hạn ${late.data.extended_min}′ → giữ tới 18:${20 + (late.data.extended_min || 0)}; credit lúc 18:30: ${ev[0]?.kind} ${ev[0]?.delta} (trễ tính từ G, như #12)`);
  // the hold must last to 18:35 exactly: a twin booking without the arrival is released at 18:35, not before
  const u2 = await makeCustomer(x);
  setClock(D, '14:00');
  const b2 = await booked(x, u2, s, 't6', '18:00'); if (!b2) return;
  tick(x, '17:55'); await call('POST', `/me/bookings/${b2}/running-late`, {}, u2.T);
  tick(x, '18:34'); x.expect(bk(b2).status === 'confirmed', 'booking gia hạn còn giữ lúc 18:34');
  tick(x, '18:35'); x.expect(bk(b2).status === 'no_show', 'nhả đúng 18:35', bk(b2).status);
});
sc(15, 'Quét QR hai lần', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:00'); await scan(s, b);
  const p1 = await points(u1);
  const again = await scan(s, b);
  x.expect(again.status === 409 && again.data.code === 'CHECKIN_ALREADY_DONE', 'lần 2 bị từ chối', again.data.code);
  x.expect(sessionsOf(b).length === 1, 'vẫn 1 phiên');
  x.expect((await points(u1)) === p1, 'điểm không cộng thêm');
});
sc(16, 'QR của quán khác', async x => {
  const s1 = await makeShop(x, 'S1'); const s2 = await makeShop(x, 'S2', '18:00 - 02:00'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s2, 't3', '19:00'); if (!b) return;
  tick(x, '19:00'); const r = await scan(s1, b);
  x.expect(r.status === 404 && !r.data.booking, 'bị từ chối, không lộ booking', r.data);
  x.expect(bk(b).status === 'confirmed', 'booking không đổi');
});
sc(17, 'Booking chưa xác nhận', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00', { pending: true }); if (!b) return;
  tick(x, '18:00'); const r = await scan(s, b);
  x.expect(r.status === 409 && r.data.code === 'CHECKIN_NOT_CONFIRMED', '409 CHECKIN_NOT_CONFIRMED', r.data.code);
});
sc(18, 'Bàn giữ bị chiếm, hết bàn thay thế 2–4 ghế', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  await seat(s, 't4'); await seat(s, 't6');
  tick(x, '16:30'); const w = await seat(s, 't3', { accept: true, as: s.M });
  x.expect(w.status === 201, 'đồng ý mở T3 đang giữ cho walk-in', w.data.code);
  tick(x, '18:00');
  const own = await scan(s, b);
  if (own.status === 200) { x.fail('check-in chồng lên T3 đang có walk-in'); return; }
  const mv = await move(s, w.data.session.id, 't5', { as: s.M });
  const r = mv.status === 200 ? await scan(s, b) : await scan(s, b, 't5', s.M);
  x.expect(r.status === 200, 'quản lý chuyển walk-in (hoặc xếp U1 bàn khác), không hủy ai', [mv.status, mv.data.code, r.data.code]);
  x.note(mv.status === 200 ? 'walk-in chuyển T3→T5, U1 vào T3' : 'U1 vào T5');
});

// C. Walk-ins and held tables
sc(19, 'Vãng lai xin bàn sắp có booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  await booked(x, u1, s, 't3', '18:00');
  tick(x, '16:30'); const r = await seat(s, 't3', { as: s.W });
  x.expect(r.status === 409 && r.data.code === 'TABLE_HELD', '409 TABLE_HELD', r.data.code);
  x.expect((await seat(s, 't4', { as: s.W })).status === 201, 'xếp được bàn khác trống');
  x.note('API không gợi ý bàn thay thế; bảng bàn hiện bàn trống để chọn');
});
sc(20, 'Vãng lai ngồi lâu quá giờ booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '15:50'); const w = await seat(s, 't3');
  x.expect(w.status === 201, 'walk-in 15:50 hợp lệ (Δ130)', w.data.code);
  tick(x, '18:00'); const r = (await scan(s, b)).status === 200 ? null : await scan(s, b, 't4', s.M);
  x.expect(r?.status === 200, 'U1 check-in T4', r?.data.code);
  const s3 = sessionAt(s, 't3') as any;
  x.expect(!!s3, 'vãng lai vẫn ngồi T3, không bị đẩy đi', s3?.id);
  x.note('không cảnh báo "phải trả bàn" trên hệ thống: quán tự nói với khách (quyết định 14/12/2026)');
});
sc(21, 'Như 20 nhưng quán kín bàn lúc 18:00', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  for (const t of ['t1', 't2', 't4', 't5', 't6', 't7', 't8']) await seat(s, t);
  tick(x, '15:50'); x.expect((await seat(s, 't3')).status === 201, 'walk-in 15:50 hợp lệ');
  tick(x, '18:00');
  const own = await scan(s, b);
  const anyAlt = await Promise.all(['t4', 't5', 't6', 't8'].map(t => scan(s, b, t, s.M)));
  x.expect(own.status !== 200 && anyAlt.every(r => r.status !== 200) && bk(b).status === 'confirmed',
    'kín bàn: không xếp chồng ai, lượt đặt U1 vẫn còn (không tự huỷ lúc 18:00)', [own.data.code, bk(b).status]);
  tick(x, '18:21');
  const cpl = await call('POST', `/bookings/${b}/complaint`, { reason: 'no_table_on_arrival', text: 'Quán kín bàn, tôi không được ngồi' }, u1.T);
  x.expect(cpl.status === 201, 'U1 khiếu nại được với tổng đài MOBLER (quyết định #21)', [cpl.status, cpl.data.code]);
  x.note('rủi ro đã chấp nhận (quyết định #21): bộ tự quét đánh dấu không đến và nhả T3 dù vãng lai còn ngồi → vi phạm I3');
  x.note(`18:21 booking U1: ${bk(b).status}`);
});
// Luật 14/12/2026 (thay luật 2.1): còn ≤ 90 phút thì hỏi "còn N phút, vẫn mở bàn?"; ai đồng ý cũng mở được, có nhật ký.
sc(22, 'Đồng ý cho vãng lai ngồi bàn đang giữ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '16:30'); const q = await seat(s, 't3', { as: s.W });
  x.expect(q.data.code === 'TABLE_HELD' && q.data.detail?.minutes === 90, 'hỏi trước: còn 90 phút', q.data.detail);
  const w = await seat(s, 't3', { accept: true, as: s.W });
  x.expect(w.status === 201, 'đồng ý thì xếp được');
  x.expect(audits(s).some((e: any) => e.action === 'session.open_on_held_table' && e.after?.minutes_until_booking === 90 && e.after?.held_for === b && e.staff_id === s.staff.W), 'nhật ký: người đồng ý, booking, số phút');
  tick(x, '17:50'); await endVisit(s, w.data.session.id);
  tick(x, '18:00'); const r = await scan(s, b);
  x.expect(r.status === 200 && sessionAt(s, 't3')?.booking_ids.includes(b), 'U1 check-in T3 bình thường', r.data.code);
});
sc(23, 'Thu ngân chọn "Không" rồi bàn còn trên 90 phút', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  await booked(x, u1, s, 't3', '18:00');
  tick(x, '16:30'); const r = await seat(s, 't3', { as: s.C });
  x.expect(r.status === 409 && r.data.code === 'TABLE_HELD' && !sessionAt(s, 't3'), 'chưa đồng ý: không mở phiên', r.data.code);
  tick(x, '16:29');
  x.expect((await seat(s, 't3', { as: s.C })).status === 201, 'còn 91 phút: xếp luôn, không hỏi');
});
sc(24, 'Số khách không hợp lệ', async x => {
  const s = await makeShop(x, 'S1');
  const a = await seat(s, 't3', { guests: 0 }), b = await seat(s, 't3', { guests: 100 });
  x.expect(a.status === 400 && b.status === 400, 'cả hai 400', [a.status, b.status]);
  x.expect(!sessionAt(s, 't3'), 'không có phiên');
});
sc(25, 'Xếp vào bàn khóa', async x => {
  const s = await makeShop(x, 'S1');
  await setTable(s, 't4', 'locked');
  const r = await seat(s, 't4');
  x.expect(r.status !== 201 && !sessionAt(s, 't4'), 'bị từ chối', r.data.code);
});
sc(26, 'Bàn bị đặt tay "occupied"', async x => {
  const s = await makeShop(x, 'S1');
  // Owner's decision 14/12/2026: keep as is. A table marked occupied by hand (old data) refuses
  // seating until staff free it with the board's button.
  const set = await setTable(s, 't6', 'occupied');
  x.expect(set.status === 200, 'đặt tay occupied được (dữ liệu cũ)', set.status);
  const r = await seat(s, 't6');
  x.expect(r.data.code === 'TABLE_OCCUPIED', 'không xếp ai vào T6', r.data.code);
  x.expect((await setTable(s, 't6', 'available')).status === 200 && (await seat(s, 't6')).status === 201, 'trả bàn rồi xếp được');
  x.broken.delete('I3');
  x.note('giữ như hiện tại (quyết định 14/12/2026): bàn đặt tay occupied không có phiên là chủ ý, không tính vi phạm I3');
});
sc(27, 'Bàn bị đặt tay "reserved"', async x => {
  const s = await makeShop(x, 'S1');
  const set = await setTable(s, 't7', 'reserved');
  const r = await seat(s, 't7', { as: s.W });
  x.expect(set.status !== 200 || r.status !== 201, 'đặt tay reserved được VÀ walk-in vào T7 không cần quản lý', [set.status, r.status]);
});

// D. Session operations
sc(28, 'Chuyển nhóm có booking sang bàn trống', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u3 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:00'); await scan(s, b);
  const r = await move(s, sessionsOf(b)[0].id, 't4');
  x.expect(r.status === 200, 'chuyển T3→T4', r.data.code);
  x.expect(tableState(s, 't3') === 'available' && tableState(s, 't4') === 'occupied', 'T3 available, T4 occupied');
  x.expect(bk(b).table_id === 't4', 'booking.table_id = T4');
  const u3b = await book(u3, s, 't3', '18:30');
  x.expect(u3b.status === 201, 'U3 đặt T3 ngay sau đó được nhận', u3b.data.code);
});
sc(29, 'Chuyển vào bàn đang giữ', async x => {
  const s = await makeShop(x, 'S1'); const u2 = await makeCustomer(x);
  const b2 = await booked(x, u2, s, 't4', '18:00'); if (!b2) return;
  const g = (await seat(s, 't1')).data.session;
  tick(x, '16:30');
  const c1 = await move(s, g.id, 't4', { as: s.C });
  x.expect(c1.data.code === 'TABLE_HELD' && c1.data.detail?.minutes === 90, 'hỏi trước: còn 90 phút', c1.data.detail);
  const m = await move(s, g.id, 't4', { as: s.C, accept: true });
  x.expect(m.status === 200, 'C đồng ý thì chuyển được', m.data.code);
  x.expect(audits(s).some((e: any) => e.action === 'session.move_to_held_table' && e.staff_id === s.staff.C && e.after?.held_for === b2), 'nhật ký: người đồng ý, booking');
  tick(x, '18:00');
  const own = await scan(s, b2);
  const r = own.status === 200 ? own : await scan(s, b2, 't3', s.M);
  x.expect(r.status === 200, 'U2 đến có bàn thay thế', r.data.code);
});
sc(30, 'Gộp hai nhóm đều có booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b1 = await booked(x, u1, s, 't3', '18:00'), b2 = await booked(x, u2, s, 't4', '18:00'); if (!b1 || !b2) return;
  tick(x, '18:00'); await scan(s, b1); await scan(s, b2);
  const s1 = sessionsOf(b1)[0], s2 = sessionsOf(b2)[0];
  const m = await call('POST', `/merchant/shops/${s.id}/sessions/${s1.id}/merge`, { session_id: s2.id }, s.T);
  x.expect(m.status === 200 && m.data.session.booking_ids.length === 2, '1 phiên, 2 booking', m.data.code);
  await endVisit(s, s1.id);
  x.expect(bk(b1).status === 'completed' && bk(b2).status === 'completed', 'cả hai completed');
  x.expect((await points(u1)) === 30 && (await points(u2)) === 30, 'mỗi khách +30 đúng một lần', [await points(u1), await points(u2)]);
});
sc(31, 'Gộp rồi chuyển một bàn', async x => {
  const s = await makeShop(x, 'S1');
  const a = (await seat(s, 't3')).data.session, b = (await seat(s, 't4')).data.session;
  await call('POST', `/merchant/shops/${s.id}/sessions/${a.id}/merge`, { session_id: b.id }, s.T);
  const r = await move(s, a.id, 't6', { from: 't4' });
  x.expect(r.status === 200 && [...r.data.session.table_ids].sort().join() === 't3,t6', 'phiên giữ T3+T6', r.data);
  x.expect(tableState(s, 't4') === 'available', 'T4 available');
});
sc(32, 'Tách đơn', async x => {
  const s = await makeShop(x, 'S1');
  const o = (await pos(s, 't3', [{ product_id: 'tea', quantity: 1 }, { product_id: 'cake', quantity: 1 }, { product_id: 'juice', quantity: 1 }])).data.order;
  const t0 = sessionTotal(o.session_id), l0 = sessionLines(o.session_id);
  const sp = await call('POST', `/merchant/shops/${s.id}/orders/${o.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, s.T);
  x.expect(sp.status === 201, 'tách được', sp.data.code);
  if (sessionTotal(o.session_id) !== t0 || sessionLines(o.session_id) !== l0) x.broken.set('I8', `tách: ${t0}/${l0} → ${sessionTotal(o.session_id)}/${sessionLines(o.session_id)}`);
  const d = (await pos(s, 't3', [{ product_id: 'tea', quantity: 2 }])).data.order;
  db.getRawDb().orders.find(z => z.id === d.id)!.discount = 20; // fixture: an order with a discount
  const sd = await call('POST', `/merchant/shops/${s.id}/orders/${d.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, s.T);
  x.expect(sd.status === 409 && sd.data.code === 'ORDER_HAS_DISCOUNT', 'đơn có giảm giá: 409 ORDER_HAS_DISCOUNT', sd.data.code);
});
sc(33, 'Gộp hai đơn không có phiên', async x => {
  const s = await makeShop(x, 'S1');
  const a = (await pos(s, undefined, [{ product_id: 'tea', quantity: 1 }])).data.order, b = (await pos(s, undefined, [{ product_id: 'cake', quantity: 1 }])).data.order;
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${a.id}/merge`, { into_order_id: b.id }, s.T);
  x.expect(r.status === 409, 'bị từ chối', r.data.code);
});
sc(34, 'Gộp đơn khác tiền tệ', async x => {
  const s = await makeShop(x, 'S1');
  const a = (await pos(s, 't3', [{ product_id: 'tea', quantity: 1 }])).data.order, b = (await pos(s, 't3', [{ product_id: 'cake', quantity: 1 }])).data.order;
  db.getRawDb().orders.find(z => z.id === b.id)!.currency_code = 'USD'; // fixture: second order in another currency
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${a.id}/merge`, { into_order_id: b.id }, s.T);
  x.expect(r.status === 409, 'bị từ chối', r.data.code);
});
sc(35, 'Kết thúc lượt ghé khi còn đơn chưa trả', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:00'); await scan(s, b);
  await pos(s, 't3', [{ product_id: 'tea', quantity: 1 }]);
  const r = await endVisit(s, sessionsOf(b)[0].id);
  x.expect(r.status === 409 && r.data.code === 'SESSION_HAS_OPEN_ORDERS', '409 SESSION_HAS_OPEN_ORDERS', r.data.code);
  x.expect(tableState(s, 't3') === 'occupied' && bk(b).status === 'arrived', 'bàn occupied, booking arrived');
});

// E. No-show, cancel, reject
sc(36, 'Hệ thống tự nhả bàn', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:21');
  x.expect(bk(b).status === 'no_show', 'no_show do hệ thống', bk(b).status);
  x.expect(score(u1) === 100, 'credit không đổi');
  x.expect((await seat(s, 't3')).status === 201, 'walk-in xếp được vào T3 ngay');
});
sc(37, 'Quán xác nhận no-show rồi gỡ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '18:21');
  await call('POST', `/merchant/bookings/${b}/confirm-no-show`, {}, s.T);
  x.expect(score(u1) === 75, 'xác nhận no-show: credit −25', score(u1));
  tick(x, '18:30'); await seat(s, 't3');
  tick(x, '18:40'); const rv = await confirm(s, b);
  x.expect(rv.status === 200 && bk(b).status === 'confirmed', 'gỡ: về confirmed', rv.data.code);
  x.expect(score(u1) === 100, 'credit hoàn', score(u1));
  const own = await scan(s, b);
  x.expect(own.status !== 200, 'không check-in chồng lên T3', own.data.code);
  const alt = await scan(s, b, 't4', s.M);
  x.expect(alt.status === 200, 'U1 check-in bàn thay thế trống', alt.data.code);
});
sc(38, 'Hủy sớm', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '15:00'); await call('PUT', `/bookings/${b}/cancel`, {}, u1.T);
  x.expect(score(u1) === 100, 'credit 0', score(u1));
  x.expect((await book(u2, s, 't3', '18:00')).status === 201, 'T3 18:00 đặt lại được');
});
sc(39, 'Hủy sát giờ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '17:00'); await call('PUT', `/bookings/${b}/cancel`, {}, u1.T);
  x.expect(score(u1) === 99, 'credit −1', score(u1));
  x.expect((await book(u2, s, 't3', '18:00')).status === 201, 'bàn mở lại');
});
sc(40, 'Quán từ chối booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00', { pending: true }); if (!b) return;
  await call('PUT', `/merchant/bookings/${b}/status`, { status: 'rejected' }, s.T);
  tick(x, '16:30'); const w = await seat(s, 't3');
  x.expect(w.status === 201, 'walk-in vào T3 được', w.data.code);
  await endVisit(s, w.data.session.id);
  x.expect((await book(u2, s, 't3', '18:00')).status === 201, 'đặt lại được');
});
sc(41, 'Booking chưa xác nhận đã quá giờ', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00', { pending: true }); if (!b) return;
  tick(x, '18:30');
  const r = await seat(s, 't3');
  x.expect(r.status === 201, 'pending quá giờ không còn chặn bàn', [r.data.code, bk(b).status]);
  x.note(`booking pending lúc 18:30: ${bk(b).status}`);
});

// F. Concurrency
sc(42, '10 người đặt cùng lúc', async x => {
  const s = await makeShop(x, 'S1');
  const us = await Promise.all(Array.from({ length: 10 }, () => makeCustomer(x)));
  const rs = await Promise.all(us.map(u => book(u, s, 't3', '18:00')));
  x.checkInvariants('10 đặt song song');
  const ok = rs.filter(r => r.status === 201).length, taken = rs.filter(r => r.data.code === 'SLOT_TAKEN').length;
  x.expect(ok === 1 && taken === 9, 'đúng 1 thành công, 9 SLOT_TAKEN', [ok, taken]);
});
sc(43, 'Check-in và xếp vãng lai cùng lúc', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00'); if (!b) return;
  tick(x, '15:30'); await seat(s, 't3');
  tick(x, '17:45');
  const [a, w] = await Promise.all([scan(s, b, 't4', s.M), seat(s, 't4', { as: s.W })]);
  x.checkInvariants('song song');
  const onT4 = sessions().filter(z => z.shop_id === s.id && z.status === 'open' && z.table_ids.includes('t4')).length;
  x.expect(onT4 === 1 && [a.status, w.status].filter(st => st >= 400).length === 1, 'đúng 1 phiên trên T4, bên kia lỗi rõ', [a.status, a.data.code, w.status, w.data.code]);
});
sc(44, 'Hai máy chuyển hai nhóm vào cùng bàn', async x => {
  const s = await makeShop(x, 'S1');
  const a = (await seat(s, 't1')).data.session, b = (await seat(s, 't2')).data.session;
  const rs = await Promise.all([move(s, a.id, 't6'), move(s, b.id, 't6')]);
  x.checkInvariants('song song');
  x.expect(rs.filter(r => r.status === 200).length === 1, 'đúng 1 thành công', rs.map(r => r.data.code));
});
sc(45, 'Kết thúc lượt ghé đồng thời thêm đơn', async x => {
  const s = await makeShop(x, 'S1');
  const g = (await seat(s, 't3')).data.session;
  const [e, o] = await Promise.all([endVisit(s, g.id), pos(s, 't3', [{ product_id: 'tea', quantity: 1 }])]);
  x.checkInvariants('song song');
  const closed = new Set(sessions().filter(z => z.status === 'closed').map(z => z.id));
  const orphan = db.getRawDb().orders.filter(z => z.shop_id === s.id && z.session_id && closed.has(z.session_id) && ['pending', 'preparing', 'served'].includes(z.status));
  x.expect(orphan.length === 0, 'không có đơn mở trong phiên đã đóng', orphan.map(z => z.id));
  x.note(`kết thúc ${e.status}, đơn ${o.status} → phiên ${o.data.order?.session_id === g.id ? 'cũ' : 'mới'}`);
});

// G. Time, floor plan, credit
sc(46, 'Qua nửa đêm', async x => {
  const s = await makeShop(x, 'S2', '18:00 - 02:00'); const u1 = await makeCustomer(x);
  await booked(x, u1, s, 't3', '00:30', { date: D1 });
  tick(x, '23:00');
  const r = await seat(s, 't3');
  x.expect(r.status === 409 && r.data.code === 'TABLE_HELD', 'walk-in bị TABLE_HELD (Δ90 qua nửa đêm)', [r.status, r.data.code]);
});
sc(47, 'Giảm số ghế khi có booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't3', '18:00', { guests: 4 }); if (!b) return;
  const fp = (await rawCall('GET', `/merchant/shops/${s.id}/floorplan`, undefined, s.T)).data.floorplan;
  const plan = JSON.parse(JSON.stringify(fp.published)); plan.tables.find((t: any) => t.id === 't3').seats_max = 2;
  await call('PUT', `/merchant/shops/${s.id}/floorplan/draft`, { version: fp.version, plan }, s.T);
  const r = await call('POST', `/merchant/shops/${s.id}/floorplan/publish`, {}, s.T);
  x.expect(r.status === 409 && JSON.stringify(r.data.detail || {}).includes(b), 'đăng bị chặn/cảnh báo kèm danh sách booking', [r.status, r.data.code]);
});
sc(48, 'Lưu trữ bàn có booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x);
  const b = await booked(x, u1, s, 't5', '18:00', { guests: 4 }); if (!b) return;
  const fp = (await rawCall('GET', `/merchant/shops/${s.id}/floorplan`, undefined, s.T)).data.floorplan;
  const plan = JSON.parse(JSON.stringify(fp.published)); plan.tables.find((t: any) => t.id === 't5').status = 'archived';
  await call('PUT', `/merchant/shops/${s.id}/floorplan/draft`, { version: fp.version, plan }, s.T);
  const r = await call('POST', `/merchant/shops/${s.id}/floorplan/publish`, {}, s.T);
  x.expect(r.status === 409 && r.data.code === 'FLOORPLAN_BOOKINGS_AFFECTED', 'bị chặn tới khi dời booking', [r.status, r.data.code]);
});
sc(49, 'Đổi độ dài khung khi đã có booking', async x => {
  const s = await makeShop(x, 'S1'); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const b1 = await booked(x, u1, s, 't3', '18:00'); if (!b1) return;
  await call('PUT', `/merchant/shops/${s.id}`, { bookingSettings: { slotDurationMin: 90 } }, s.T);
  const r = await book(u2, s, 't3', '19:30');
  x.note(`U2 19:30 sau khi đổi khung 90: ${r.status} ${r.data.code || ''} — booking cũ được tính theo khung hiện tại của quán (90), không theo khung lúc đặt`);
  if (r.status !== 201) return;
  await confirm(s, r.data.booking.id);
  tick(x, '18:00'); await scan(s, b1);
  tick(x, '19:30');
  const own = await scan(s, r.data.booking.id);
  const alt = own.status === 200 ? own : await scan(s, r.data.booking.id, 't4', s.M);
  x.expect(own.status !== 200 || !sessionsOf(b1).some(z => z.status === 'open' && z.table_ids.includes('t3')), 'không hai nhóm trên T3');
  x.expect(alt.status === 200, 'U2 có chỗ (T3 hoặc bàn thay thế)', alt.data.code);
});
sc(50, 'Credit thấp và bị khóa', async x => {
  const s = await makeShop(x, 'S1');
  const ul = await makeCustomer(x, { score: 40 }), uz = await makeCustomer(x, { score: 0, locked_days: 30 });
  const a = await book(ul, s, 't3', '18:00'), z = await book(uz, s, 't4', '18:00');
  x.note(`UL (40) đặt được (${a.status}): đặt cọc cho credit thấp chờ cổng thanh toán (quyết định Q9)`);
  x.expect(z.status !== 201, 'UZ (0, đang khóa) bị từ chối', [z.status, z.data.code]);
  x.note(`CREDIT_SCORE_ENFORCE=${process.env.CREDIT_SCORE_ENFORCE ?? '(chưa đặt = tắt)'}`);
});

// ---------- run ----------
const outcomes = await runScenarios(S);
stopServer();
process.exit(outcomes.some(o => !o.ok) ? 1 : 0);
