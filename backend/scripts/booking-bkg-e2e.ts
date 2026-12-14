/**
 * BKG-01…BKG-50: booking, check-in, tables, parties and waitlist, on the real API.   npm run test:bkg
 *
 * A REPORT like booking-scenarios-e2e: PASS/FAIL per case, exit 1 when any case FAILs, not part
 * of `npm test`. Business rules are never changed to turn a case green. Fixture: T2 (2), T4A (4),
 * T4B (4, beside T4A), T6 (6), TA (2, wheelchair access). Fixed clock: day D, Asia/Taipei, 14:00.
 *
 * On top of I1–I5 (see lib/scenarioHarness), after every write:
 *   A2  an arrived booking sits in exactly one session;
 *   A4  an arrived booking's table_id is one of its open session's tables.
 * Assertions 3, 6, 7 of the brief are checked inside the cases they concern.
 */
import {
  Ctx, Scenario, D, setClock, startServer, stopServer, runScenarios, call, rawCall, sessions, db,
  makeShop, makeCustomer, Cust, Shop, TableSpec, book, confirm, booked, scan, seat, move, endVisit, pos, setTable, sessionAt, sessionsOf,
  bk, tableState, score, creditEvents, points, audits, tick
} from './lib/scenarioHarness';

await startServer(3997);

const BKG_TABLES: TableSpec[] = [['t2', 1, 2], ['t4a', 1, 4], ['t4b', 1, 4], ['t6', 1, 6], ['ta', 1, 2]];
const shop = (x: Ctx) => makeShop(x, 'BKG', '08:00 - 22:00', BKG_TABLES);
const S: Scenario[] = [];
const sc = (n: number, name: string, run: (x: Ctx) => Promise<void>) => S.push({ n, name, run });
const merge = (s: Shop, into: string, other: string) => call('POST', `/merchant/shops/${s.id}/sessions/${into}/merge`, { session_id: other }, s.T);
/** Assertion 3: a refused check-in leaves the booking, its credit and its points as they were. */
async function refusedCleanly(x: Ctx, c: Cust, id: string, before: { status: string; table_id?: string; credit: number; points: number }) {
  const b = bk(id);
  x.expect(b.status === before.status && b.table_id === before.table_id, 'booking giữ nguyên trạng thái và table_id', [b.status, b.table_id]);
  x.expect(creditEvents(c, id).length === before.credit && (await points(c)) === before.points, 'không phát sinh credit/điểm', [creditEvents(c, id).length, await points(c)]);
  x.expect(sessionsOf(id).length === 0, 'không mở phiên');
}
const snap = async (c: Cust, id: string) => ({ status: bk(id).status, table_id: bk(id).table_id, credit: creditEvents(c, id).length, points: await points(c) });
const missing = (x: Ctx, what: string) => x.fail(`chưa có tính năng: ${what}`);

// ---------- A. Booking, capacity and table choice ----------
sc(1, 'Hai booking 2 khách cùng 18:00, chọn bàn tự động', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const a = await book(u1, s, null, '18:00'), b = await book(u2, s, null, '18:00');
  x.expect(a.status === 201 && b.status === 201, 'cả hai được nhận', [a.data.code, b.data.code]);
  x.expect(a.data.booking?.table_id && a.data.booking.table_id !== b.data.booking?.table_id, 'hai bàn khác nhau', [a.data.booking?.table_id, b.data.booking?.table_id]);
  x.note(`bàn: ${a.data.booking?.table_id}, ${b.data.booking?.table_id}`);
});
sc(2, 'Nhóm 4 và nhóm 2 cùng 18:00', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const two = await book(u2, s, null, '18:00', { guests: 2 }), four = await book(u1, s, null, '18:00', { guests: 4 });
  x.expect(['t4a', 't4b'].includes(four.data.booking?.table_id), 'nhóm 4 vào bàn 4', four.data.booking?.table_id);
  x.expect(['t2', 'ta'].includes(two.data.booking?.table_id), 'nhóm 2 vào bàn 2', two.data.booking?.table_id);
  if (two.data.booking?.table_id === 'ta') x.fail('nhóm 2 không cần tiếp cận bị xếp vào TA (xem BKG-06)');
});
sc(3, 'Nhóm 5 khách, T6 trống', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await book(u, s, null, '18:00', { guests: 5 });
  x.expect(r.data.booking?.table_id === 't6', 'chọn T6', [r.status, r.data.code, r.data.booking?.table_id]);
});
sc(4, 'Nhóm 3 khách, chỉ T2 và T4A trống', async x => {
  const s = await shop(x); const o1 = await makeCustomer(x), o2 = await makeCustomer(x), o3 = await makeCustomer(x), u = await makeCustomer(x);
  await booked(x, o1, s, 't4b', '18:00', { guests: 4 }); await booked(x, o2, s, 't6', '18:00', { guests: 5 }); await booked(x, o3, s, 'ta', '18:00');
  const r = await book(u, s, null, '18:00', { guests: 3 });
  x.expect(r.data.booking?.table_id === 't4a', 'chọn T4A, không T2', [r.status, r.data.code, r.data.booking?.table_id]);
});
// Owner's decision 14/12/2026: a "wheelchair" tag on the table and a ready-made note for the guest;
// no automatic seating rule, the shop seats by the note.
const wheelchairTa = (s: Shop) => { db.getFloorPlan(s.id)!.published!.tables.find(t => t.id === 'ta')!.zone_tags = ['wheelchair']; };
const WC_NOTE = 'Ưu tiên vị trí cho xe lăn';
sc(5, 'Nhóm 2 cần xe lăn, TA và T4A trống', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  await setTable(s, 't2', 'locked'); wheelchairTa(s);
  const av = (await call('GET', `/shops/${s.id}/availability?date=${D}`)).data;
  x.expect(av.tables.find((t: any) => t.id === 'ta')?.zone_tags.includes('wheelchair'), 'khách thấy TA là bàn cho xe lăn');
  const r = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '18:00', guests: 2, table_id: 'ta', note: WC_NOTE }, u.T);
  x.expect(r.data.booking?.table_id === 'ta' && r.data.booking?.note === WC_NOTE, 'khách chọn TA, quán đọc được ghi chú xe lăn', r.data.booking?.table_id);
});
sc(6, 'Nhóm không cần tiếp cận không chiếm TA', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  await setTable(s, 't4a', 'locked'); await setTable(s, 't4b', 'locked'); await setTable(s, 't6', 'locked'); wheelchairTa(s);
  const first = await book(u1, s, null, '18:00');
  const second = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '18:00', guests: 2, table_id: 'ta', note: WC_NOTE }, u2.T);
  x.expect(first.data.booking?.table_id === 't2', 'nhóm đầu vào T2', first.data.booking?.table_id);
  x.expect(second.data.booking?.table_id === 'ta', 'nhóm xe lăn chọn được TA', [second.status, second.data.code, second.data.booking?.table_id]);
  x.note('không có luật tự giữ TA cho xe lăn (quyết định 14/12/2026): quán xếp theo ghi chú');
});
// Owner's decision 14/12/2026: a big party is seated by joining tables (ghép bàn) on the board;
// a joined table held for a booking within 90 minutes asks the shop first.
const join = (s: Shop, sid: string, table_id: string, extra: Record<string, unknown> = {}) =>
  call('POST', `/merchant/shops/${s.id}/sessions/${sid}/merge`, { table_id, ...extra }, s.T);
sc(7, 'Nhóm 7, ghép T4A+T4B', async x => {
  const s = await shop(x);
  const p = (await seat(s, 't4a', { guests: 7 })).data.session;
  const r = await join(s, p.id, 't4b');
  const ses = sessions().find(z => z.id === p.id);
  x.expect(r.status === 200 && [...ses.table_ids].sort().join() === 't4a,t4b' && sessions().filter(z => z.status === 'open' && z.shop_id === s.id).length === 1,
    'một phiên sở hữu T4A+T4B', [r.status, r.data.code]);
  x.expect(tableState(s, 't4a') === 'occupied' && tableState(s, 't4b') === 'occupied', 'cả hai bàn có khách');
  x.expect(audits(s).filter((e: any) => e.action === 'session.join_table').length === 1, 'nhật ký ghép bàn');
  x.expect((await seat(s, 't4b')).data.code === 'TABLE_IN_SESSION', 'không xếp nhóm khác vào T4B');
  await endVisit(s, p.id);
  x.expect(tableState(s, 't4a') === 'available' && tableState(s, 't4b') === 'available', 'rời đi: nhả cả hai bàn');
});
sc(8, 'Nhóm 7, ghép bàn đang giữ cho booking trong 90′', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4b', '18:00'); if (!id) return;
  tick(x, '17:00');
  const p = (await seat(s, 't4a', { guests: 7 })).data.session;
  const ask = await join(s, p.id, 't4b');
  x.expect(ask.data.code === 'TABLE_HELD' && ask.data.detail?.minutes === 60, 'hỏi quán: còn 60 phút khách đặt đến', ask.data);
  x.expect(tableState(s, 't4b') === 'available' && sessions().find(z => z.id === p.id).table_ids.length === 1, 'chưa đồng ý: T4B để nguyên');
  const ok = await join(s, p.id, 't4b', { accept_held: true });
  x.expect(ok.status === 200 && audits(s).some((e: any) => e.action === 'session.join_held_table' && e.after?.held_for === id && e.after?.minutes_until_booking === 60), 'đồng ý: ghép, nhật ký ghi lượt đặt bị ảnh hưởng', ok.data.code);
  x.expect(bk(id).status === 'confirmed' && bk(id).table_id === 't4b', 'booking không bị huỷ, chờ quán xếp khi khách đến');
  tick(x, '15:00');
  const s2 = await shop(x); const u2 = await makeCustomer(x);
  const id2 = await booked(x, u2, s2, 't4b', '18:00'); if (!id2) return;
  const p2 = (await seat(s2, 't4a', { guests: 7 })).data.session;
  x.expect((await join(s2, p2.id, 't4b')).status === 200, 'còn hơn 90 phút: ghép luôn, không hỏi');
});
sc(9, 'T4A có 18:00, booking mới 18:30 chồng → T4B', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  await booked(x, u1, s, 't4a', '18:00', { guests: 4 });
  const r = await book(u2, s, null, '18:30', { guests: 4 });
  x.expect(r.data.booking?.table_id === 't4b', 'xếp T4B', [r.status, r.data.booking?.table_id]);
  x.expect((await book(await makeCustomer(x), s, 't4a', '18:30', { guests: 4 })).data.code === 'SLOT_TAKEN', 'chọn thẳng T4A 18:30 bị từ chối');
});
sc(10, 'Khoảng nửa mở: 18:00 và 20:00 cùng T4A', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  await booked(x, u1, s, 't4a', '18:00');
  const r = await book(u2, s, 't4a', '20:00');
  x.expect(r.status === 201, 'cho phép 20:00', r.data.code);
});
sc(11, 'Booking T2 bị từ chối không giữ bàn', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const id = await booked(x, u1, s, 't2', '18:00', { pending: true }); if (!id) return;
  await call('PUT', `/merchant/bookings/${id}/status`, { status: 'rejected' }, s.T);
  const r = await book(u2, s, 't2', '18:00');
  x.expect(r.status === 201, 'booking mới dùng được T2', r.data.code);
  x.note('nhân viên không tạo được booking hộ khách: dùng app khách');
});
sc(12, 'Pending giữ bàn nhất quán', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  await booked(x, u1, s, 't2', '18:00', { pending: true });
  const r = await book(u2, s, 't2', '18:00');
  x.expect(r.status !== 201 && r.data.code === 'SLOT_TAKEN', 'pending giữ bàn: booking thứ hai bị từ chối', [r.status, r.data.code]);
});
sc(13, 'Hai thiết bị cùng giành bàn cuối T2', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const [a, b] = await Promise.all([book(u1, s, 't2', '18:00'), book(u2, s, 't2', '18:00')]);
  x.checkInvariants('song song');
  const lost = [a, b].find(r => r.status !== 201);
  x.expect([a, b].filter(r => r.status === 201).length === 1, 'đúng một booking nhận bàn');
  x.expect(lost?.data.code === 'SLOT_TAKEN' && !!lost.data.availability, 'bên kia báo xung đột, kèm tình trạng bàn để chọn lại', lost?.data.code);
});
sc(14, 'Gửi lại cùng request do timeout', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const a = await book(u, s, null, '18:00'), b = await book(u, s, null, '18:00');
  x.expect(a.status === 201 && b.data.booking?.id === a.data.booking?.id && b.data.duplicate === true, 'trả lại booking ban đầu', [b.status, b.data.duplicate]);
  x.expect(db.getRawDb().bookings.filter(z => z.user_id === u.id).length === 1, 'không tạo booking trùng');
});
sc(15, 'Đổi số người 2 → 5 sau khi giữ T2', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't2', '18:00'); if (!id) return;
  // Owner's decision 14/12/2026: the guest asks, the shop accepts or declines; the time never changes.
  const ask = await call('POST', `/bookings/${id}/change-request`, { table_id: 't6', guests: 5 }, u.T);
  x.expect(ask.status === 201 && bk(id).table_id === 't2', 'khách gửi yêu cầu sửa, lượt đặt chưa đổi khi quán chưa duyệt', ask.data.code);
  const ok = await call('PUT', `/merchant/bookings/${id}/change-request`, { accept: true }, s.T, s.W);
  x.expect(ok.status === 200 && bk(id).table_id === 't6' && bk(id).guests === 5 && bk(id).time === '18:00', 'quán chấp nhận: chuyển sang T6, 5 người, giữ giờ', [ok.status, bk(id).table_id]);
  const again = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '18:00', guests: 2, table_id: 't2' }, (await makeCustomer(x)).T);
  x.expect(again.status === 201, 'T2 được nhả, chỉ giữ một bàn', again.data.code);
});

sc(16, 'Đến sớm 17:30, T4A trống', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }); if (!id) return;
  tick(x, '17:30'); const r = await scan(s, id);
  x.expect(r.status === 200 && bk(id).status === 'arrived' && sessionsOf(id).length === 1 && tableState(s, 't4a') === 'occupied', 'arrived, đúng một phiên, T4A occupied', r.data.code);
});
sc(17, 'Bàn gốc có walk-in, chọn T4B thay thế', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }); if (!id) return;
  tick(x, '15:30'); await seat(s, 't4a');
  tick(x, '17:30'); const r = await scan(s, id, 't4b', s.M);
  x.expect(r.status === 200 && bk(id).table_id === 't4b' && sessionAt(s, 't4b')?.booking_ids.includes(id), 'booking sang T4B, phiên trên T4B', r.data.code);
  x.expect(audits(s).some((e: any) => e.action === 'booking.check_in_other_table' && e.before?.table_id === 't4a' && e.after?.table_id === 't4b'), 'audit thay đổi bàn');
  x.note('audit ghi bàn cũ/mới nhưng không có ô lý do; UI: máy quét hiện ô chọn bàn khi bàn gốc có khách (chưa có test UI tự động)');
});
sc(18, 'Bàn thay thế T4B đang có phiên', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }); if (!id) return;
  tick(x, '15:30'); await seat(s, 't4a'); await seat(s, 't4b');
  tick(x, '17:30'); const before = await snap(u, id);
  const r = await scan(s, id, 't4b', s.M);
  x.expect(r.status === 409 && r.data.code === 'TABLE_IN_SESSION', 'lỗi xung đột', r.data.code);
  await refusedCleanly(x, u, id, before);
});
sc(19, 'Bàn thay thế đang khóa', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }); if (!id) return;
  tick(x, '15:30'); await seat(s, 't4a'); await setTable(s, 't4b', 'locked');
  tick(x, '17:30'); const before = await snap(u, id);
  const r = await scan(s, id, 't4b', s.M);
  x.expect(r.data.code === 'TABLE_LOCKED', 'từ chối bàn khóa', r.data.code);
  await refusedCleanly(x, u, id, before);
});
sc(20, 'Bàn thay thế chỉ 2 chỗ cho nhóm 4', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }); if (!id) return;
  tick(x, '15:30'); await seat(s, 't4a');
  tick(x, '17:30'); const before = await snap(u, id);
  const r = await scan(s, id, 'ta', s.M);
  x.expect(r.data.code === 'TABLE_PARTY_SIZE', 'từ chối vì thiếu chỗ', r.data.code);
  await refusedCleanly(x, u, id, before);
});
sc(21, 'Bàn thay thế đang giữ cho booking khác trùng giờ', async x => {
  const s = await shop(x); const u = await makeCustomer(x), v = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }), other = await booked(x, v, s, 't4b', '18:30', { guests: 4 }); if (!id || !other) return;
  tick(x, '15:30'); await seat(s, 't4a');
  tick(x, '17:30'); const before = await snap(u, id);
  const r = await scan(s, id, 't4b', s.M);
  x.expect(r.data.code === 'TABLE_HELD', 'không dùng bàn đang giữ', r.data.code);
  await refusedCleanly(x, u, id, before);
  x.expect(bk(other).status === 'confirmed' && bk(other).table_id === 't4b', 'booking khác giữ nguyên');
});
sc(22, 'Bàn thay thế có booking không chồng giờ', async x => {
  const s = await shop(x); const u = await makeCustomer(x), v = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { guests: 4 }), later = await booked(x, v, s, 't4b', '20:00', { guests: 4 }); if (!id || !later) return;
  tick(x, '15:30'); await seat(s, 't4a');
  tick(x, '17:30'); const r = await scan(s, id, 't4b', s.M);
  x.expect(r.status === 200, 'cho phép T4B (booking sau 20:00 không chồng)', r.data.code);
  tick(x, '19:30'); await endVisit(s, sessionsOf(id)[0].id);
  tick(x, '20:00'); x.expect((await scan(s, later)).status === 200 && sessionAt(s, 't4b')?.booking_ids.includes(later), 'booking 20:00 vẫn có T4B');
});
sc(23, 'Quét cùng QR trên hai máy POS cùng lúc', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:00');
  const [a, b] = await Promise.all([scan(s, id, undefined, s.W), scan(s, id, undefined, s.M)]);
  x.checkInvariants('song song');
  x.expect([a, b].filter(r => r.status === 200).length === 1 && [a, b].some(r => r.data.code === 'CHECKIN_ALREADY_DONE'), 'một thành công, một đã check-in', [a.status, b.status]);
  x.expect(sessionsOf(id).length === 1 && creditEvents(u, id).length === 1 && (await points(u)) === 30, 'một phiên, credit/điểm một lần');
});
sc(24, 'Quét lại sau khi arrived', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:00'); await scan(s, id);
  const p = await points(u), c = creditEvents(u, id).length;
  const r = await scan(s, id, 't4b');
  x.expect(r.data.code === 'CHECKIN_ALREADY_DONE' && bk(id).table_id === 't4a' && sessionsOf(id).length === 1, 'không phiên mới, không đổi bàn', r.data.code);
  x.expect((await points(u)) === p && creditEvents(u, id).length === c, 'không cộng lại');
});
sc(25, 'Quét QR pending', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00', { pending: true }); if (!id) return;
  tick(x, '18:00'); const before = await snap(u, id);
  const r = await scan(s, id);
  x.expect(r.data.code === 'CHECKIN_NOT_CONFIRMED' && tableState(s, 't4a') === 'available', 'từ chối, không chiếm bàn', r.data.code);
  await refusedCleanly(x, u, id, before);
});
sc(26, 'Quét QR cancelled/rejected/no_show/expired', async x => {
  const s = await shop(x); const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(() => makeCustomer(x)));
  const can = await booked(x, a, s, 't2', '18:00'), rej = await booked(x, b, s, 't4a', '18:00', { pending: true });
  const ns = await booked(x, c, s, 't4b', '18:00'), exp = await booked(x, d, s, 't6', '18:00', { pending: true });
  if (!can || !rej || !ns || !exp) return;
  await call('PUT', `/bookings/${can}/cancel`, {}, a.T);
  await call('PUT', `/merchant/bookings/${rej}/status`, { status: 'rejected' }, s.T);
  tick(x, '18:25');
  x.expect(bk(ns).status === 'no_show' && bk(exp).status === 'expired', 'chuẩn bị đủ 4 trạng thái', [bk(ns).status, bk(exp).status]);
  for (const id of [can, rej, ns, exp]) {
    const r = await scan(s, id);
    x.expect(r.status === 409 && sessionsOf(id).length === 0, `${bk(id).status}: từ chối, không phiên`, r.data.code);
  }
  x.expect(['t2', 't4a', 't4b', 't6'].every(t => tableState(s, t) === 'available'), 'không chiếm bàn');
  await confirm(s, ns);
  x.expect((await scan(s, ns)).status === 200, 'no-show khôi phục (về confirmed) rồi check-in được');
});
sc(27, 'Đến đúng giờ, chưa gọi món', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:00'); const r = await scan(s, id);
  x.expect(r.status === 200 && creditEvents(u, id)[0]?.kind === 'on_time', 'check-in, credit on_time', r.data.code);
});
sc(28, 'Đến sớm, bàn còn booking trước dùng', async x => {
  const s = await shop(x); const u0 = await makeCustomer(x), u = await makeCustomer(x);
  const first = await booked(x, u0, s, 't4a', '16:00'), id = await booked(x, u, s, 't4a', '18:00'); if (!first || !id) return;
  tick(x, '16:00'); await scan(s, first);
  tick(x, '17:30'); const before = await snap(u, id);
  const r = await scan(s, id);
  x.expect(r.data.code === 'TABLE_IN_SESSION', 'không nhận vào bàn đang có khách', r.data.code);
  await refusedCleanly(x, u, id, before);
  x.note('server không trả gợi ý; máy quét shop hiện danh sách bàn trống để chọn; chưa có hàng chờ');
});
sc(29, 'Trễ trong grace, bàn gốc bị chiếm do lỗi vận hành', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '15:30'); await seat(s, 't4a');
  tick(x, '18:10');
  x.expect(bk(id).status === 'confirmed', 'chưa bị no-show trong grace');
  const r = await scan(s, id, 't4b', s.M);
  x.expect(r.status === 200 && bk(id).table_id === 't4b', 'chuyển sang T4B', r.data.code);
  x.note(`credit: ${creditEvents(u, id).map((e: any) => `${e.kind} ${e.delta}`).join(', ')}`);
});
sc(30, 'Đến ngay sau grace, hệ thống vừa no-show', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:21');
  x.expect(bk(id).status === 'no_show' && score(u) === 100, 'no-show hệ thống không trừ điểm');
  await confirm(s, id);
  const r = await scan(s, id);
  x.expect(r.status === 200 && sessionsOf(id).length === 1 && (await points(u)) === 30, 'khôi phục rồi check-in, một lượt ghé', r.data.code);
});
sc(31, 'Đến sau no-show đã xác nhận, quán nhận lại', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:21'); await call('POST', `/merchant/bookings/${id}/confirm-no-show`, {}, s.T);
  x.expect(score(u) === 75, 'xác nhận no-show −25', score(u));
  tick(x, '18:40'); await seat(s, 't4a');
  const rv = await confirm(s, id);
  x.expect(rv.status === 200 && score(u) === 100, 'khôi phục: credit hoàn', [rv.data.code, score(u)]);
  x.expect(audits(s).some((e: any) => /no_show|revert/.test(e.action) && e.entity_id === id), 'khôi phục no-show có audit_logs');
  const r = await scan(s, id, 't4b', s.M);
  x.expect(r.status === 200, 'check-in bàn khác', r.data.code);
  const kinds = creditEvents(u, id).map((e: any) => e.kind);
  x.expect(kinds.filter((k: string) => k === 'no_show').length === 1 && kinds.filter((k: string) => k === 'no_show_revert').length === 1, 'đảo đúng một lần', kinds);
});
sc(32, 'Booking cũ không có table_id', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  db.updateBooking(id, { table_id: undefined }); // fixture: legacy booking without a table
  tick(x, '18:00');
  const bare = await scan(s, id);
  x.expect(bare.status !== 200, 'không báo check-in xong khi chưa có bàn', [bare.status, sessionsOf(id)[0]?.table_ids]);
  if (bare.status === 200) return;
  const r = await scan(s, id, 't4a', s.M);
  x.expect(r.status === 200 && bk(id).table_id === 't4a' && sessionAt(s, 't4a')?.booking_ids.includes(id), 'chọn T4A rồi check-in', r.data.code);
});

// ---------- C. Tables in use, moving, merging ----------
sc(33, 'Walk-in còn ngồi T4A khi booking đến', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '15:30'); const w = (await seat(s, 't4a')).data.session;
  tick(x, '18:00');
  x.expect((await scan(s, id)).data.code === 'TABLE_IN_SESSION' && !sessionAt(s, 't4a')?.booking_ids.includes(id), 'không gộp booking vào phiên walk-in');
  x.expect((await scan(s, id, 't4b', s.M)).status === 200 && sessionAt(s, 't4a')?.id === w.id, 'booking sang T4B, walk-in giữ T4A');
});
sc(34, 'Chuyển walk-in T4A → T4B, booking giữ T4A', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '19:00'); if (!id) return;
  tick(x, '15:30'); const o = (await pos(s, 't4a', [{ product_id: 'tea', quantity: 1 }])).data.order;
  tick(x, '17:30'); const r = await move(s, o.session_id, 't4b');
  x.expect(r.status === 200 && db.getRawDb().orders.find(z => z.id === o.id)?.table_id === 't4b', 'chuyển, đơn đi theo', r.data.code);
  x.expect(bk(id).table_id === 't4a' && tableState(s, 't4a') === 'available', 'booking vẫn giữ T4A');
});
// Luật 14/12/2026 (thay luật 2.1): hỏi "còn N phút, vẫn mở bàn?" khi còn ≤ 90 phút; ai đồng ý cũng được, có nhật ký.
sc(35, 'Chuyển vào bàn đang giữ: hỏi số phút, đồng ý thì chuyển', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4b', '18:30'); if (!id) return;
  const w = (await seat(s, 't2')).data.session;
  tick(x, '17:00');
  const q = await move(s, w.id, 't4b', { as: s.M });
  x.expect(q.data.code === 'TABLE_HELD' && q.data.detail?.minutes === 90, 'chưa đồng ý: hỏi, còn 90 phút', q.data.detail);
  const r = await move(s, w.id, 't4b', { as: s.M, accept: true });
  x.expect(r.status === 200, 'đồng ý thì chuyển được', r.data.code);
  x.expect(audits(s).some((e: any) => e.action === 'session.move_to_held_table' && e.after?.table_id === 't4b' && e.after?.held_for === id && e.after?.minutes_until_booking === 90), 'nhật ký: bàn đích, booking bị ảnh hưởng, số phút');
  x.expect(bk(id).status === 'confirmed' && bk(id).table_id === 't4b', 'không xoá reservation');
  x.note('UI bảng bàn: hỏi "còn N phút, vẫn mở bàn?" với Đồng ý / Không (chưa có test UI tự động)');
});
sc(36, 'Nhân viên chọn "Không" khi chuyển vào bàn đang giữ', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4b', '18:30'); if (!id) return;
  const w = (await seat(s, 't2')).data.session;
  tick(x, '17:00'); const r = await move(s, w.id, 't4b', { as: s.C });
  x.expect(r.status === 409 && sessionAt(s, 't2')?.id === w.id && bk(id).table_id === 't4b', 'không đồng ý: phiên ở yên, booking không đổi', r.data.code);
});
sc(37, 'Hai booking T4A/T4B muốn ngồi chung', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const a = await booked(x, u1, s, 't4a', '18:00'), b = await booked(x, u2, s, 't4b', '18:00'); if (!a || !b) return;
  tick(x, '18:00'); await scan(s, a); await scan(s, b);
  const r = await merge(s, sessionsOf(a)[0].id, sessionsOf(b)[0].id);
  x.expect(r.status === 200 && r.data.session.booking_ids.length === 2 && [...r.data.session.table_ids].sort().join() === 't4a,t4b', 'một phiên, hai bàn, hai booking', r.data.code);
});
sc(38, 'Gộp phiên khi một booking đã huỷ', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const a = await booked(x, u1, s, 't4a', '18:00'), b = await booked(x, u2, s, 't4b', '18:00'); if (!a || !b) return;
  tick(x, '17:00'); await call('PUT', `/bookings/${b}/cancel`, {}, u2.T);
  tick(x, '18:00'); await scan(s, a); const w = (await seat(s, 't4b')).data.session;
  const r = await merge(s, sessionsOf(a)[0].id, w.id);
  x.expect(r.status === 200 && r.data.session.booking_ids.join() === a && !sessionsOf(b).length, 'booking huỷ không gắn vào phiên', r.data.session?.booking_ids);
});
sc(39, 'Kết thúc phiên hai booking', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const a = await booked(x, u1, s, 't4a', '18:00'), b = await booked(x, u2, s, 't4b', '18:00'); if (!a || !b) return;
  tick(x, '18:00'); await scan(s, a); await scan(s, b);
  const sid = sessionsOf(a)[0].id; await merge(s, sid, sessionsOf(b)[0].id);
  const r = await endVisit(s, sid);
  x.expect(r.status === 200 && bk(a).status === 'completed' && bk(b).status === 'completed', 'cả hai completed');
  x.expect(bk(a).status_history!.filter(h => h.status === 'completed').length === 1 && bk(b).status_history!.filter(h => h.status === 'completed').length === 1, 'đúng một lần');
  x.expect(tableState(s, 't4a') === 'available' && tableState(s, 't4b') === 'available', 'nhả mọi bàn');
});
sc(40, 'Phiên nhiều bàn rời một bàn', async x => {
  const s = await shop(x);
  const a = (await seat(s, 't4a')).data.session, b = (await seat(s, 't4b')).data.session;
  await merge(s, a.id, b.id);
  const r = await move(s, a.id, 't6', { from: 't4b' });
  const ses = sessions().find(z => z.id === a.id);
  x.expect(r.status === 200 && [...ses.table_ids].sort().join() === 't4a,t6' && tableState(s, 't4b') === 'available', 'chỉ T4B trống, phiên giữ T4A+T6', r.data.code);
  x.expect(ses.table_log.some((e: any) => e.table_id === 't4b' && e.left_at), 'table log ghi rời T4B');
  x.note('chỉ có "chuyển một bàn"; chưa có thao tác trả bớt một bàn mà không chuyển');
});
sc(41, 'Bấm "bàn trống" khi bàn thuộc phiên mở', async x => {
  const s = await shop(x); await seat(s, 't4a');
  const r = await setTable(s, 't4a', 'available');
  x.expect(r.status === 409 && tableState(s, 't4a') === 'occupied', 'server từ chối', r.data.code);
});
sc(42, 'Đóng lượt khi còn đơn chưa trả', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:00'); await scan(s, id);
  const o = (await pos(s, 't4a', [{ product_id: 'tea', quantity: 1 }])).data.order;
  const r = await endVisit(s, sessionsOf(id)[0].id);
  x.expect(r.data.code === 'SESSION_HAS_OPEN_ORDERS' && r.data.detail?.orders?.includes(o.order_code), 'từ chối, liệt kê đơn', r.data);
  x.expect(bk(id).status === 'arrived' && tableState(s, 't4a') === 'occupied' && db.getRawDb().orders.find(z => z.id === o.id)?.status === 'pending', 'không huỷ gì');
});

// ---------- D. Walk-ins, waitlist and fairness ----------
sc(43, 'T4A giữ cho booking 30′ nữa, walk-in vào T2', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  await booked(x, u, s, 't4a', '18:00');
  tick(x, '17:30');
  x.expect((await seat(s, 't4a')).data.code === 'TABLE_HELD', 'T4A giữ cho booking');
  x.expect((await seat(s, 't2')).status === 201, 'walk-in vào T2');
});
sc(44, 'Đồng ý cho walk-in ngồi T4A, booking đến chuyển sang T2', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '19:00'); if (!id) return;
  tick(x, '17:30'); const w = await seat(s, 't4a', { as: s.W, accept: true });
  x.expect(w.status === 201 && audits(s).some((e: any) => e.action === 'session.open_on_held_table'), 'override có audit');
  tick(x, '19:00'); const r = await scan(s, id, 't2', s.M);
  x.expect(r.status === 200 && bk(id).table_id === 't2' && sessionAt(s, 't4a')?.id === w.data.session.id, 'booking sang T2, walk-in giữ T4A', r.data.code);
  x.note('UI: bảng bàn hỏi Đồng ý / Không khi xếp vào bàn giữ; máy quét có ô chọn bàn thay thế (chưa có test UI tự động)');
});
sc(45, 'Hàng chờ: bàn trống không vừa nhóm đầu', async x => {
  // Owner's decision 14/12/2026: no waitlist feature; the shop talks it over with the guests.
  const s = await shop(x);
  for (const t of ['t4a', 't4b', 't6', 'ta']) await seat(s, t, { as: s.W });
  tick(x, '15:00');
  const two = await seat(s, 't2', { guests: 2, as: s.W });
  x.expect(two.status === 201, 'nhóm 2 người vào T2 trước; nhóm 4 người đợi bàn 4 (quán tự thương lượng)', two.data.code);
  x.note('nhóm chia đôi vào trước/sau: hai phiên độc lập, hoặc gộp phiên/gộp đơn bằng chức năng có sẵn');
});
sc(46, 'Hàng chờ: gọi không phản hồi', async x => {
  // Owner's decision 14/12/2026 (as 45/47): no waitlist; staff call out and seat whoever answers.
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '15:00');
  const next = await seat(s, 't2', { guests: 2, as: s.W });
  x.expect(next.status === 201, 'nhóm kế tiếp nhận bàn khi nhóm đầu không ra', next.data.code);
  x.expect(bk(id).status === 'confirmed' && creditEvents(u, id).length === 0, 'không biến thành no-show, không trừ credit của ai');
  x.note('không có hàng chờ trên hệ thống (quyết định 14/12/2026): quán tự gọi, không đếm lần gọi');
});
sc(47, 'Booking đến cùng lúc hàng chờ', async x => {
  // Owner's decision 14/12/2026: the walk-ins wait until another table frees up.
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  const sits = await seat(s, 't4b', { guests: 4, as: s.W });
  tick(x, '18:00');
  const r = await scan(s, id);
  x.expect(r.status === 200 && sessionAt(s, 't4a')?.booking_ids.includes(id), 'T4A dành cho khách đặt trước', r.data.code);
  tick(x, '18:20'); await endVisit(s, sits.data.session.id);
  const w = await seat(s, 't4b', { guests: 4, as: s.W });
  x.expect(w.status === 201, 'nhóm vãng lai vào khi T4B trống', w.data.code);
});
sc(48, 'Walk-in đổi sang mang đi trước khi gọi món', async x => {
  const s = await shop(x);
  const w = (await seat(s, 't4a')).data.session;
  const r = await endVisit(s, w.id);
  x.expect(r.status === 200 && tableState(s, 't4a') === 'available', 'đóng phiên chưa có đơn, bàn trống', r.data.code);
  const take = (await pos(s, undefined, [{ product_id: 'tea', quantity: 1 }])).data.order;
  x.expect(!take.session_id && !take.table_id, 'đơn mang đi không giữ bàn');
  x.expect((await seat(s, 't4a')).status === 201, 'nhóm khác nhận bàn');
  x.note('đóng phiên không ghi lý do (không phân biệt "đổi sang mang đi")');
});

// ---------- E. Durability, permissions, realtime ----------
sc(49, 'Hai nhân viên cùng nhận một booking, hai bàn khác nhau', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '18:00');
  const [alt, own] = await Promise.all([scan(s, id, 't4b', s.M), scan(s, id, undefined, s.W)]);
  x.checkInvariants('song song');
  x.expect([alt, own].filter(r => r.status === 200).length === 1 && sessionsOf(id).length === 1, 'đúng một kết quả, một phiên', [alt.status, alt.data.code, own.status, own.data.code]);
  const ses = sessionsOf(id)[0];
  x.expect(ses && ses.table_ids.length === 1 && ses.table_ids[0] === bk(id).table_id, 'booking và phiên cùng một bàn');
  x.note(`bên thua nhận ${[alt, own].find(r => r.status !== 200)?.data.code}; shop app tải lại qua sự kiện realtime "session"/"booking" (không test UI)`);
});
sc(50, 'Lỗi ghi giữa lúc đổi bàn + check-in', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  tick(x, '15:30'); await seat(s, 't4a');
  tick(x, '18:00');
  const real = db.setBookingStatus.bind(db);
  (db as any).setBookingStatus = () => { throw new Error('ghi dữ liệu lỗi (giả lập)'); }; // fault injection, test only
  const failed = await rawCall('POST', '/merchant/bookings/check-in', { code: `MOBLER-BOOKING:${id}`, table_id: 't4b' }, s.T, s.M);
  (db as any).setBookingStatus = real;
  x.checkInvariants('sau lỗi ghi');
  x.expect(failed.status >= 500, 'yêu cầu báo lỗi', failed.status);
  x.expect(bk(id).table_id === 't4a' && bk(id).status === 'confirmed' && !sessionsOf(id).length, 'không nửa chừng (table_id cũ, confirmed, không phiên)', [bk(id).table_id, bk(id).status]);
  const retry = await scan(s, id, 't4b', s.M);
  x.expect(retry.status === 200 && creditEvents(u, id).length === 1 && (await points(u)) === 30, 'thử lại an toàn, credit/điểm một lần', retry.data.code);
});

const outcomes = await runScenarios(S, { bkg: true, label: n => `BKG-${String(n).padStart(2, '0')}`, okWord: 'PASS', failWord: 'FAIL' });
stopServer();
process.exit(outcomes.some(o => !o.ok) ? 1 : 0);
