/**
 * Red-team fixes (15/12/2026), on the real API.   npm run test:abuse
 *   D0  the client's deposit_fee is ignored (no unlocking a voucher, no zeroing the total)
 *   D5  a fixed voucher never takes more than the pre-order
 *   C1  no liking your own review        C2  no review without the guest's own stars
 *   B1  night/dawn missions read the real scan time, not the booked time
 *   B3  one counted visit per shop per real check-in day
 * Owner decisions 15/12/2026:
 *   D1  a voucher aimed at a customer group works only for that group
 *   D3  the shop can report a booking to Mobler; the guest never sees it
 *   E1  2+ cancels in an account's first 5 days → "suspected" for the shop
 *   E3  the held-table question says when the hold is an unconfirmed request
 *   G2  a refund comes off the revenue of the day it was given
 */
import {
  Ctx, Scenario, D, D1, setClock, seat, pos, pay, startServer, stopServer, runScenarios, call, db, makeShop, makeCustomer, Shop, booked, scan, sessionsOf, endVisit, points
} from './lib/scenarioHarness';
const { computeStats } = await import('../server/achievements');

await startServer(3995);
const S: Scenario[] = [];
const sc = (n: number, name: string, run: (x: Ctx) => Promise<void>) => S.push({ n, name, run });
const shop = (x: Ctx) => makeShop(x, 'Abuse', '00:00 - 23:59');
const vouchers = (s: Shop, items: any[]) => call('PUT', `/merchant/shops/${s.id}/vouchers`, { items }, s.T);
const tea = { items: [{ id: 'tea', quantity: 1 }] }; // 120

sc(1, 'D0 tiền cọc do khách gửi bị bỏ qua', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  await vouchers(s, [{ code: 'BIG', title: 'Giảm 50% đơn từ 500', discountType: 'percent', discountValue: 50, minOrderValue: 500 }]);
  const unlock = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '19:00', guests: 2, table_id: 't3', order: tea, deposit_fee: 1_000_000, voucher_applied: { code: 'BIG' } }, c.T);
  x.expect(unlock.status === 409 && unlock.data.code === 'VOUCHER_MIN_ORDER', 'cọc 1.000.000 không mở khóa mã tối thiểu 500', unlock);
  const neg = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '19:00', guests: 2, table_id: 't3', order: tea, deposit_fee: -120 }, c.T);
  x.expect(neg.status === 201 && neg.data.booking.deposit_fee === 0 && neg.data.booking.grand_total === 120, 'cọc âm không hạ tổng tiền', neg.data.booking);
});

sc(2, 'D5 mã giảm cố định không vượt tạm tính', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  await vouchers(s, [{ code: 'FIX500', title: 'Giảm 500', discountType: 'fixed', discountValue: 500 }]);
  const r = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '19:00', guests: 2, table_id: 't3', order: tea, voucher_applied: { code: 'FIX500' } }, c.T);
  x.expect(r.status === 201 && r.data.booking.discount_amount === 120 && r.data.booking.grand_total === 0, 'giảm tối đa 120, tổng 0', r.data.booking);
});

sc(3, 'C1/C2 không tự thích, phải tự chấm sao', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  const id = await booked(x, c, s, 't3', '15:00'); if (!id) return;
  await scan(s, id);
  const noStars = await call('POST', `/shops/${s.id}/reviews`, { content: 'Ngon' }, c.T);
  x.expect(noStars.status === 400 && noStars.data.code === 'REVIEW_RATING_REQUIRED', 'thiếu sao bị từ chối', noStars);
  const ok = await call('POST', `/shops/${s.id}/reviews`, { content: 'Ngon', metrics: { noise: 2, seating: 3, accuracy: 4 } }, c.T);
  x.expect(ok.status === 201 || ok.status === 200, 'có sao thì đăng được', ok);
  const rid = ok.data.review?.id || (db.getRawDb().reviews as any[]).find(r => r.userId === c.id)?.id;
  const self = await call('POST', `/reviews/${rid}/like`, {}, c.T);
  x.expect(self.status === 403 && self.data.code === 'SELF_LIKE', 'tự thích bị từ chối', self);
  const other = await makeCustomer(x);
  x.expect((await call('POST', `/reviews/${rid}/like`, {}, other.T)).status === 200, 'người khác vẫn thích được');
});

sc(4, 'B1 nhiệm vụ đêm/sáng tính theo giờ quét thật', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  const night = await booked(x, c, s, 't3', '23:00'); const dawn = await booked(x, c, s, 't4', '07:00', { date: '2027-03-11' });
  if (!night || !dawn) return;
  await scan(s, night); await scan(s, dawn); // both scanned at 14:00
  const st = computeStats(c.id);
  x.expect(st.night_bookings === 0 && st.morning_bookings === 0, 'quét lúc 14:00 không tính đêm/sáng', st);
});

sc(5, 'B3 một lượt ghé được tính mỗi quán mỗi ngày', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  const a = await booked(x, c, s, 't3', '15:00'); if (!a) return;
  await scan(s, a); await endVisit(s, sessionsOf(a)[0]?.id);
  const p1 = await points(c);
  const b = await booked(x, c, s, 't4', '18:00'); if (!b) return;
  await scan(s, b); await endVisit(s, sessionsOf(b)[0]?.id);
  x.expect((await points(c)) === p1, 'vòng đặt–quét–kết thúc thứ hai không cộng điểm', [p1, await points(c)]);
  x.expect(computeStats(c.id).shops_visited === 1, 'vẫn là 1 quán');
});

sc(6, 'D1 voucher nhóm khách chỉ nhóm đó dùng được', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  await vouchers(s, [
    { code: 'VIP20', title: 'VIP', discountType: 'percent', discountValue: 20, applyToAllCustomers: false, targetAudiences: ['vip_members'] },
    { code: 'NEW10', title: 'Mới', discountType: 'percent', discountValue: 10, applyToAllCustomers: false, targetAudiences: ['new_customers'] }
  ]);
  const vip = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '19:00', guests: 2, table_id: 't3', order: tea, voucher_applied: { code: 'VIP20' } }, c.T);
  x.expect(vip.status === 409 && vip.data.code === 'VOUCHER_NOT_FOR_YOU', 'khách mới không dùng được mã VIP', vip.data);
  const val = await call('POST', '/vouchers/validate', { code: 'VIP20', shop_id: s.id, order_value: 120 }, c.T);
  x.expect(val.status === 404 && val.data.code === 'VOUCHER_NOT_FOR_YOU', 'kiểm mã cũng báo không dành cho bạn', val.data);
  const mine = await call('POST', '/bookings', { shop_id: s.id, date: D, time: '19:00', guests: 2, table_id: 't3', order: tea, voucher_applied: { code: 'NEW10' } }, c.T);
  x.expect(mine.status === 201 && mine.data.booking.discount_amount === 12, 'mã khách mới dùng được', mine.data);
});

sc(7, 'D3 quán báo cáo lượt đặt cho Mobler, khách không thấy', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  const id = await booked(x, c, s, 't3', '19:00'); if (!id) return;
  x.expect((await call('POST', `/merchant/bookings/${id}/report`, {}, s.T)).data.code === 'REPORT_NOTE_REQUIRED', 'phải ghi lý do');
  x.expect((await call('POST', `/merchant/bookings/${id}/report`, { note: '50 tài khoản mới đặt rồi hủy' }, s.T)).status === 201, 'gửi được báo cáo');
  x.expect((await call('POST', `/merchant/bookings/${id}/report`, { note: 'lần 2' }, s.T)).data.code === 'REPORT_EXISTS', 'không gửi trùng');
  const other = await shop(x);
  x.expect((await call('POST', `/merchant/bookings/${id}/report`, { note: 'x' }, other.T)).status === 404, 'quán khác không báo cáo được');
  x.expect(((db.getRawDb() as any).complaints || []).some((k: any) => k.booking_id === id && k.opened_by === 'shop'), 'Mobler nhận được');
  x.expect((await call('GET', '/me/complaints', undefined, c.T)).data.complaints.length === 0, 'khách không thấy báo cáo');
  const own = await call('POST', `/bookings/${id}/complaint`, { reason: 'other' }, c.T);
  x.expect(own.status === 201, 'khách vẫn tự khiếu nại được', own.data);
});

sc(8, 'E1 hủy ≥2 lần trong 5 ngày đầu bị đánh dấu', async x => {
  const s = await shop(x), bad = await makeCustomer(x), ok = await makeCustomer(x);
  for (const [c, n] of [[bad, 2], [ok, 1]] as const) for (let i = 0; i < n; i++) {
    const id = await booked(x, c, s, i ? 't4' : 't3', '19:00', { date: D1 }); if (!id) return;
    await call('PUT', `/bookings/${id}/cancel`, {}, c.T);
  }
  await booked(x, bad, s, 't3', '19:00'); await booked(x, ok, s, 't4', '19:00');
  const rel = (await call('GET', `/merchant/shops/${s.id}/bookings?date=${D}`, undefined, s.T)).data.reliability;
  x.expect(rel?.[bad.id]?.suspected === true && rel?.[ok.id]?.suspected === false, 'chỉ khách hủy 2 lần bị đánh dấu', rel);
});

sc(9, 'E3 lời hỏi bàn giữ ghi rõ đơn chưa duyệt', async x => {
  const s = await shop(x), c = await makeCustomer(x);
  await booked(x, c, s, 't3', '15:00', { pending: true });
  const r = await seat(s, 't3');
  x.expect(r.status === 409 && r.data.code === 'TABLE_HELD' && r.data.detail?.pending === true, 'báo đơn chưa duyệt', r.data);
});

sc(10, 'G2 hoàn tiền trừ vào doanh thu ngày hoàn', async x => {
  const s = await shop(x);
  const o = await pos(s, undefined, [{ product_id: 'tea', quantity: 1 }]);
  const oid = o.data.order?.id; if (!x.expect(oid, 'tạo đơn', o.data)) return;
  await pay(x, s, oid);
  setClock(D1, '10:00');
  const rf = await call('POST', `/merchant/orders/${oid}/refund`, { reason: 'khách đổi ý' }, s.T); // owner account: staff PINs expired overnight
  x.expect(rf.status === 200, 'hoàn tiền được', rf.data);
  const ins = (await call('GET', `/merchant/shops/${s.id}/insights?days=7`, undefined, s.T)).data;
  const day = (d: string) => ins.series.find((p: any) => p.date === d)?.revenue;
  x.expect(day(D) === 120 && day(D1) === -120 && ins.totals.todayRevenue === -120 && ins.totals.revenue === 0, 'ngày bán +120, ngày hoàn −120', [day(D), day(D1), ins.totals]);
});

const out = await runScenarios(S);
stopServer();
process.exit(out.every(o => o.ok) ? 0 : 1);
