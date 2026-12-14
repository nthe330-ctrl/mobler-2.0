/**
 * RWD-01…RWD-50: points, rank, missions, credit, vouchers and POS order operations, on the real API.
 *   npm run test:rwd
 *
 * A REPORT like booking-bkg-e2e: PASS/FAIL per case, exit 1 when any case FAILs, not part of
 * `npm test`. Business rules are never changed to turn a case green. Server only: the brief's UI
 * checks are not automated here (reported as such). Fixture: menu A 100, B 80, C 60, S 450
 * (+20 extra on A), X199 199; vouchers P10 (10%, max 50, min 200), F80 (80, min 300), FREE-C,
 * EXPIRED, FUTURE. Fixed clock: day D, Asia/Taipei, 14:00.
 */
import {
  Ctx, Scenario, D, startServer, stopServer, runScenarios, call, rawCall, sessions, db,
  makeShop, makeCustomer, Cust, Shop, TableSpec, booked, scan, seat, endVisit, setTable, sessionAt,
  bk, score, creditEvents, points, audits, tick
} from './lib/scenarioHarness';

await startServer(3996);

const TABLES: TableSpec[] = [['t2', 1, 2], ['t4a', 1, 4], ['t4b', 1, 4], ['t6', 1, 6]];
const MENU = [
  { id: 'a', name: 'Cà phê A', price: 100, isAvailable: true, addonGroups: [{ id: 'x', name: 'Thêm', min: 0, max: 1, options: [{ id: 'm', name: 'Modifier', price: 20 }] }] },
  { id: 'b', name: 'Trà B', price: 80, isAvailable: true },
  { id: 'c', name: 'Bánh C', price: 60, isAvailable: true },
  { id: 's', name: 'Cà phê đặc biệt', price: 450, isAvailable: true },
  { id: 'x199', name: 'Món 199', price: 199, isAvailable: true }
];
const V = (code: string, o: Record<string, unknown>) => ({
  id: `v-${code}`, code, title: code, discountType: 'percent', discountValue: 0, minOrderValue: 0, startDate: '', endDate: '',
  usageLimit: 0, usedCount: 0, perCustomerLimit: 0, status: 'active', applyToAllCustomers: true, targetAudiences: [], ...o
});
const VOUCHERS = [
  V('P10', { discountType: 'percent', discountValue: 10, maxDiscountAmount: 50, minOrderValue: 200 }),
  V('F80', { discountType: 'fixed', discountValue: 80, minOrderValue: 300 }),
  V('FREE-C', { discountType: 'free_item', discountValue: 60, freeItemId: 'c' }),
  V('EXPIRED', { discountValue: 10, endDate: '2027-03-01' }),
  V('FUTURE', { discountValue: 10, startDate: '2027-04-01' })
];
async function shop(x: Ctx, hours = '08:00 - 22:00') {
  const s = await makeShop(x, 'RWD', hours, TABLES);
  await rawCall('PUT', `/merchant/shops/${s.id}/menu`, { items: MENU }, s.T);
  db.setShopCollection(s.id, 'vouchers', VOUCHERS.map(v => ({ ...v })));
  return s;
}
const voucher = (s: Shop, code: string) => (db.getShopCollection(s.id, 'vouchers') as any[]).find(v => v.code === code);
const addVoucher = (s: Shop, v: any) => db.setShopCollection(s.id, 'vouchers', [...db.getShopCollection(s.id, 'vouchers'), v]);
const order = (c: Cust, s: Shop, items: [string, number, string[]?][], code?: string, extra: Record<string, unknown> = {}) =>
  call('POST', '/orders', { shop_id: s.id, items: items.map(([id, quantity, addons]) => ({ id, quantity, ...(addons ? { addons } : {}) })), ...(code ? { voucher_code: code } : {}), ...extra }, c.T);
const validate = (c: Cust | null, s: Shop, code: string, value: number) =>
  call('POST', '/vouchers/validate', { code, shop_id: s.id, order_value: value }, c?.T);
const ach = async (c: Cust) => (await rawCall('GET', '/me/achievements', undefined, c.T)).data;
const wallet = (c: Cust) => ((db.findUserById(c.id) as any)?.wallet_vouchers || []) as any[];
const giveWallet = (c: Cust, v: Record<string, unknown>) => db.updateUser(c.id, { wallet_vouchers: [...wallet(c), {
  id: `pv-${v.code}`, title: String(v.code), description: '', source: 'achievement', achievement_id: 'ach-x', status: 'active',
  created_at: new Date().toISOString(), expires_at: '2027-12-31T00:00:00.000Z', ...v
}] } as any);
/** A booking with a pre-order: the server takes `order.subtotal` as sent. */
const bookWith = (c: Cust, s: Shop, table: string, time: string, items: { id: string; name: string; price: number; quantity: number }[], code?: string, subtotal?: number) => {
  const sum = subtotal ?? items.reduce((t, i) => t + i.price * i.quantity, 0);
  return call('POST', '/bookings', { shop_id: s.id, date: D, time, guests: 2, table_id: table,
    order: { items, subtotal: sum, total: sum }, ...(code ? { voucher_applied: { code } } : {}) }, c.T);
};
const PNG = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const photo = async (c: Cust) => (await call('POST', '/me/uploads', { dataUrl: PNG }, c.T)).data.url as string;
const review = (c: Cust, s: Shop, images: string[] = []) => call('POST', `/shops/${s.id}/reviews`, { content: 'Quán ngon, phục vụ tốt', images }, c.T);
/** A visit: booked at 15:00 on `table`, scanned at 15:00. */
async function visit(x: Ctx, c: Cust, s: Shop, table = 't4a', time = '15:00') {
  const id = await booked(x, c, s, table, time); if (!id) return null;
  tick(x, time);
  const r = await scan(s, id);
  x.expect(r.status === 200, `nhận bàn ${table}`, r.data.code);
  return id;
}
const sesOf = (id: string) => sessions().find(z => (z.booking_ids || []).includes(id));
const S: Scenario[] = [];
const sc = (n: number, name: string, run: (x: Ctx) => Promise<void>) => S.push({ n, name, run });
const missing = (x: Ctx, what: string) => x.fail(`chưa có tính năng: ${what}`);

// ---------- A. Mobler points, rank, missions and credit ----------
sc(1, 'Chỉ tạo booking', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '18:00'); if (!id) return;
  x.expect((await points(u)) === 0 && creditEvents(u, id).length === 0, 'điểm 0, không có sự kiện credit', [await points(u), creditEvents(u, id)]);
});
sc(2, 'Một visit hợp lệ', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  x.expect((await points(u)) === 30 && bk(id).status === 'arrived' && sesOf(id)?.table_ids.includes('t4a'), '+30, booking arrived, phiên ở T4A', await points(u));
});
sc(3, 'Quét lại QR', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const credit = creditEvents(u, id).length;
  const again = await scan(s, id);
  x.expect(again.status !== 200 || again.data.code, 'lần quét hai không nhận bàn lại', again.data.code);
  x.expect((await points(u)) === 30 && sessions().filter(z => (z.booking_ids || []).includes(id)).length === 1 && creditEvents(u, id).length === credit, 'không thêm phiên, điểm, credit');
});
sc(4, 'Hoàn tất sau check-in', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  await endVisit(s, sesOf(id)!.id);
  x.expect(bk(id).status === 'completed' && (await points(u)) === 30, 'completed, vẫn 30 điểm', [bk(id).status, await points(u)]);
});
sc(5, 'Check-in nhưng không mua', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const r = await endVisit(s, sesOf(id)!.id);
  x.expect(r.status === 200 && (await points(u)) === 30 && !db.getOrdersByShopId(s.id).length, 'kết thúc được, 30 điểm, không có đơn giả', r.data.code);
});
sc(6, 'Order giá trị cao', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const before = score(u);
  const r = await order(u, s, [['s', 22], ['c', 2]]); // 9 900 + 120 = 10 020
  x.expect(r.status === 201 && r.data.order.total === 10020, 'đơn 10 020', [r.status, r.data.order?.total]);
  x.expect((await points(u)) === 0 && score(u) === before, 'không cộng điểm, credit không đổi', [await points(u), score(u)]);
});
sc(7, 'Booking check-in thất bại', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '15:00'); if (!id) return;
  tick(x, '14:30'); await seat(s, 't4a', { accept: true });
  tick(x, '15:00');
  const r = await scan(s, id);
  x.expect(r.data.code === 'TABLE_IN_SESSION' && bk(id).status === 'confirmed', 'từ chối, booking vẫn confirmed', r.data.code);
  x.expect((await points(u)) === 0 && creditEvents(u, id).length === 0, 'không điểm, không credit');
});
sc(8, 'Booking bị huỷ trước check-in', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4a', '20:00'); if (!id) return;
  const c = await call('PUT', `/bookings/${id}/cancel`, {}, u.T);
  x.expect(c.status === 200 && bk(id).status === 'cancelled', 'huỷ được', c.data.code);
  x.expect((await points(u)) === 0 && !sesOf(id), 'không điểm, không phiên');
  x.note(`credit theo luật huỷ: ${JSON.stringify(creditEvents(u, id).map((e: any) => e.type || e.reason))}`);
});
sc(9, 'Sweeper ghi no-show', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const before = score(u);
  const id = await booked(x, u, s, 't4a', '15:00'); if (!id) return;
  tick(x, '15:30');
  x.expect((await points(u)) === 0 && score(u) === before, 'không điểm, không trừ credit chỉ vì bộ tự quét', [bk(id).status, score(u)]);
});
sc(10, 'Review sau visit', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const r = await review(u, s);
  const rv = db.getRawDb().reviews.find((z: any) => z.userId === u.id) as any;
  x.expect(r.status === 201 && (await points(u)) === 45 && rv?.booking_id === id && rv?.shop_id === s.id, '+15, gắn đúng quán/lượt ghé', [r.status, await points(u)]);
});
sc(11, 'Review có ảnh', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const r = await review(u, s, [await photo(u), await photo(u), await photo(u)]);
  x.expect(r.status === 201 && (await points(u)) === 55, '30 + 15 + 10 (ba ảnh vẫn một lần thưởng ảnh)', [r.status, await points(u)]);
});
sc(12, 'Gửi lại cùng review', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const [a, b] = await Promise.all([review(u, s), review(u, s)]);
  x.expect([a.status, b.status].sort().join() === '201,409' && db.getRawDb().reviews.filter((z: any) => z.userId === u.id).length === 1 && (await points(u)) === 45,
    'một review, lần sau báo đã gửi, điểm không trùng', [a.status, b.status, await points(u)]);
});
sc(13, 'Mission hoàn tất một lần', async x => {
  const s = await shop(x, '08:00 - 02:00'); const u = await makeCustomer(x);
  const id = await visit(x, u, s, 't4a', '23:00'); if (!id) return;
  const a = await ach(u);
  x.expect(a.points === 330 && wallet(u).filter(v => v.achievement_id === 'ach-8').length === 1, 'Cú Đêm: +300 và một voucher', [a.points, wallet(u).length]);
});
sc(14, 'Recompute mission', async x => {
  const s = await shop(x, '08:00 - 02:00'); const u = await makeCustomer(x);
  const id = await visit(x, u, s, 't4a', '23:00'); if (!id) return;
  const runs = [await ach(u), await ach(u), await ach(u)];
  x.expect(runs.every(r => r.points === 330 && r.rank?.current?.id === runs[0].rank?.current?.id) && wallet(u).length === 1, 'tải lại 3 lần: điểm, hạng, voucher không đổi', runs.map(r => r.points));
});
sc(15, 'Chạm mốc rank', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  db.updateUser(u.id, { mission_points: 70 } as any);
  const a0 = await ach(u);
  const id = await visit(x, u, s); if (!id) return;
  const a1 = await ach(u), a2 = await ach(u);
  x.expect(a0.points === 70 && a1.points === 100 && a2.points === 100 && a1.rank?.current?.id === 'rank-2', '70 → 100, lên hạng 2, không cộng hai lần', [a0.points, a1.points, a2.points, a1.rank?.current?.id]);
});
sc(16, 'Cộng nhiều loại điểm', async x => {
  const s = await shop(x, '08:00 - 02:00'); const u = await makeCustomer(x);
  const id = await visit(x, u, s, 't4a', '23:00'); if (!id) return;
  await review(u, s, [await photo(u)]);
  const a = await ach(u);
  x.expect(a.points === 30 + 15 + 10 + 300, 'tổng = lượt ghé + review + ảnh + mission', a.points);
  x.expect(!!(db.findUserById(u.id) as any)?.achievements?.unlocked?.['ach-8'] && (db.getRawDb().reviews.find((z: any) => z.userId === u.id) as any)?.booking_id === id,
    'mỗi nguồn truy vết được (lượt đặt, review.booking_id, mission đã mở)');
});
sc(17, 'Hoàn tiền sau mua', async x => {
  // Owner's decision 14/12/2026: refund; points back to before the sale, credit unchanged.
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const o = (await order(u, s, [['a', 3]], undefined, { table_id: 't4a' })).data.order;
  await call('PUT', `/merchant/orders/${o.id}/status`, { status: 'paid' }, s.T);
  const p0 = await points(u), c0 = score(u);
  x.expect((await call('POST', `/merchant/orders/${o.id}/refund`, { reason: 'khách trả món' }, s.T, s.C)).status === 403, 'thu ngân không hoàn được');
  x.expect((await call('POST', `/merchant/orders/${o.id}/refund`, {}, s.T, s.M)).data.code === 'REFUND_REASON_REQUIRED', 'phải có lý do');
  const r = await call('POST', `/merchant/orders/${o.id}/refund`, { reason: 'khách trả món' }, s.T, s.M);
  const again = await call('POST', `/merchant/orders/${o.id}/refund`, { reason: 'lần nữa' }, s.T, s.M);
  x.expect(r.status === 200 && r.data.order.payment_status === 'refunded' && r.data.order.refund.amount === 300 && again.data.unchanged, 'quản lý hoàn 300, bấm lại không hoàn lần hai', [r.status, r.data.code]);
  x.expect(audits(s).filter((e: any) => e.action === 'order.refund').length === 1, 'nhật ký hoàn tiền');
  x.expect((await points(u)) === p0 && score(u) === c0, 'điểm như trước giao dịch (mua hàng không sinh điểm), credit không đổi', [p0, await points(u)]);
  const rw = (await rawCall('GET', '/me/rewards', undefined, u.T)).data;
  x.expect(Object.keys(rw).every(k => !/loyalty|shop_points/i.test(k)), 'không tạo điểm loyalty của quán');
});

// ---------- B. Vouchers ----------
const disc = (r: any) => [r.status, r.data.order?.discount, r.data.order?.total, r.data.order?.voucher_code];
sc(18, 'Voucher phần trăm dưới trần', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await order(u, s, [['a', 3]], 'P10', { discount: 999, total: 1 });
  x.expect(r.data.order?.discount === 30 && r.data.order.total === 270, '300 → giảm 30, còn 270 (bỏ qua số máy khách gửi)', disc(r));
});
sc(19, 'Voucher chạm trần', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await order(u, s, [['a', 10]], 'P10');
  x.expect(r.data.order?.discount === 50 && r.data.order.total === 950, '1 000 → giảm 50', disc(r));
});
sc(20, 'Mã cố định dưới minimum', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const v = await validate(u, s, 'F80', 60);
  const r = await order(u, s, [['c', 1]], 'F80');
  x.expect(v.status === 400 && r.data.code === 'VOUCHER_MIN_ORDER' && r.data.detail?.total === 60 && r.status === 409 && !db.getOrdersByShopId(s.id).length && voucher(s, 'F80').usedCount === 0, 'báo thiếu tối thiểu + tổng mới 60 trước khi đặt; không tạo đơn, không tiêu lượt', [v.status, r.status, r.data.code]);
  const anyway = await order(u, s, [['c', 1]]);
  x.expect(anyway.data.order?.total === 60, '"Vẫn đặt": đặt lại không mã, 60', anyway.data.order?.total);
});
sc(21, 'Mã cố định hợp lệ', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await order(u, s, [['a', 4]], 'F80');
  x.expect(r.data.order?.discount === 80 && r.data.order.total === 320 && voucher(s, 'F80').usedCount === 1, '400 → 320, tiêu 1 lượt', disc(r));
});
sc(22, 'Đúng ngưỡng minimum', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await order(u, s, [['a', 2]], 'P10');
  x.expect(r.data.order?.discount === 20, '200 → giảm 20', disc(r));
});
sc(23, 'Dưới minimum một đơn vị', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const v = await validate(u, s, 'P10', 199);
  const r = await order(u, s, [['x199', 1]], 'P10');
  x.expect(v.status === 400 && r.data.code === 'VOUCHER_MIN_ORDER' && r.data.detail?.total === 199 && voucher(s, 'P10').usedCount === 0, '199: từ chối kèm tổng 199, không tiêu lượt', [v.status, r.status, r.data.code]);
});
sc(24, 'Voucher chưa bắt đầu', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const v = await validate(u, s, 'FUTURE', 500);
  const r = await order(u, s, [['a', 5]], 'FUTURE');
  x.expect(v.data.code === 'VOUCHER_NOT_STARTED' && r.data.code === 'VOUCHER_NOT_STARTED' && r.status === 409 && !db.getOrdersByShopId(s.id).length && voucher(s, 'FUTURE').usedCount === 0, 'nói rõ "chưa đến ngày", không tạo đơn, không tiêu lượt', [v.data.code, r.data.code]);
});
sc(25, 'Voucher hết hạn', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const v = await validate(u, s, 'EXPIRED', 500);
  const r = await order(u, s, [['a', 5]], 'EXPIRED', { discount: 50 });
  x.expect(v.data.code === 'VOUCHER_EXPIRED' && r.data.code === 'VOUCHER_EXPIRED' && r.data.detail?.total === 500 && r.status === 409 && !db.getOrdersByShopId(s.id).length, 'báo hết hạn + tổng 500, không giảm dù máy khách gửi discount', [v.data.code, r.data.code]);
});
sc(26, 'Hết tổng hạn mức', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  addVoucher(s, V('FULL', { discountValue: 10, usageLimit: 3, usedCount: 3 }));
  const r = await order(u, s, [['a', 3]], 'FULL');
  x.expect(r.data.code === 'VOUCHER_EXHAUSTED' && r.status === 409 && !db.getOrdersByShopId(s.id).length && voucher(s, 'FULL').usedCount === 3, 'hết lượt: không đặt được, báo hết lượt', [r.status, r.data.code]);
});
sc(27, 'Giới hạn mỗi khách', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  addVoucher(s, V('ONE', { discountValue: 10, perCustomerLimit: 1 }));
  const a = await order(u, s, [['a', 3]], 'ONE');
  const v = await validate(u, s, 'ONE', 300);
  const b = await order(u, s, [['a', 3]], 'ONE');
  // Owner's decision 14/12/2026: ask before booking — reason and new total; "Vẫn đặt" sends it again without the code.
  x.expect(a.data.order?.discount === 30 && v.data.code === 'VOUCHER_ALREADY_USED', 'lần hai bị từ chối ở máy chủ, nói rõ "bạn đã dùng"', [disc(a), v.data.code]);
  x.expect(b.status === 409 && b.data.code === 'VOUCHER_ALREADY_USED' && b.data.detail?.total === 300 && db.getOrdersByUserId(u.id).length === 1, 'đơn thứ hai chưa tạo; trả lý do và tổng mới 300', [b.status, b.data.code, b.data.detail]);
});
sc(28, 'Hai thiết bị tranh lượt cuối', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  addVoucher(s, V('LAST', { discountValue: 10, usageLimit: 2, usedCount: 1 }));
  const [a, b] = await Promise.all([order(u1, s, [['a', 3]], 'LAST'), order(u2, s, [['a', 3]], 'LAST')]);
  const got = [a, b].filter(r => r.data.order?.discount > 0).length;
  x.expect(got === 1 && voucher(s, 'LAST').usedCount === 2, 'đúng một lượt được ghi', [disc(a), disc(b), voucher(s, 'LAST').usedCount]);
  // Owner's decision 14/12/2026: the later guest cannot book with it and is told the voucher ran out.
  const loser = [a, b].find(r => !(r.data.order?.discount > 0));
  x.expect(loser?.status === 409 && loser.data.code === 'VOUCHER_EXHAUSTED' && db.getOrdersByShopId(s.id).length === 1, 'người sau không đặt được, báo "voucher đã hết lượt"', loser && [loser.status, loser.data.code]);
  const late = await bookWith(u2, s, 't4a', '18:00', [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 3 }], 'LAST');
  x.expect(late.data.code === 'VOUCHER_EXHAUSTED' && !late.data.booking, 'đặt bàn với mã đã hết lượt cũng bị chặn', late.data.code);
});
sc(29, 'Chỉ validate, chưa đặt', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  for (let i = 0; i < 3; i++) await validate(u, s, 'P10', 300);
  x.expect(voucher(s, 'P10').usedCount === 0, 'kiểm tra mã không tiêu lượt', voucher(s, 'P10').usedCount);
});
sc(30, 'Voucher nhắm nhóm khách', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  addVoucher(s, V('VIP', { discountValue: 10, applyToAllCustomers: false, targetAudiences: ['vip_members'] }));
  const list = (await call('GET', `/shops/${s.id}/my-vouchers`, undefined, u.T)).data.vouchers || [];
  const v = await validate(u, s, 'VIP', 300);
  x.expect(!list.some((z: any) => z.code === 'VIP') && v.status === 200, 'khách mới không được gợi ý; nhập đúng mã vẫn dùng được (chính sách hiện hành)', [list.map((z: any) => z.code), v.status]);
});
sc(31, 'Voucher cá nhân', async x => {
  const s = await shop(x); const ua = await makeCustomer(x), ub = await makeCustomer(x);
  giveWallet(ua, { code: 'MINE-A', discount_type: 'fixed', discount_value: 50, min_order: 100 });
  const vb = await validate(ub, s, 'MINE-A', 300);
  const listB = (await call('GET', `/shops/${s.id}/my-vouchers`, undefined, ub.T)).data.vouchers || [];
  const a = await bookWith(ua, s, 't4a', '18:00', [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 3 }], 'MINE-A');
  x.expect(vb.status === 404 && !listB.some((z: any) => z.code === 'MINE-A'), 'B không thấy, không dùng được voucher của A', vb.status);
  x.expect(a.data.booking?.discount_amount === 50 && wallet(ua)[0].status === 'used', 'A dùng được, voucher thành đã dùng', [a.status, a.data.booking?.discount_amount]);
  const shown = (await rawCall('GET', '/me/rewards', undefined, ua.T)).data.vouchers;
  tick(x, '10:00', '2027-03-18');
  const later = (await rawCall('GET', '/me/rewards', undefined, ua.T)).data.vouchers;
  x.expect(shown.some((v: any) => v.code === 'MINE-A' && v.status === 'used') && !later.some((v: any) => v.code === 'MINE-A'), 'ví: hiện "đã dùng" trong tuần, sau 1 tuần thì xoá', [shown.length, later.length]);
});
sc(32, 'BOGO đúng món', async x => {
  // Owner's decision 14/12/2026: buy one get one gives one item under 150 NT$.
  const s = await shop(x); const u = await makeCustomer(x);
  giveWallet(u, { code: 'B1G1', discount_type: 'bogo', discount_value: 100, min_order: 0 });
  const big = await bookWith(u, s, 't4a', '18:00', [{ id: 's', name: 'Cà phê đặc biệt', price: 450, quantity: 2 }], 'B1G1');
  x.expect(!big.data.booking?.discount_amount && wallet(u)[0].status === 'active', '2 × 450: món từ 150 trở lên không được tặng, mã không bị trừ', [big.data.booking?.discount_amount, wallet(u)[0].status]);
  const ok = await bookWith(u, s, 't4b', '19:00', [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 2 }], 'B1G1');
  x.expect(ok.data.booking?.discount_amount === 100 && ok.data.booking?.grand_total === 100, '2 × Cà phê A 100: tặng một ly', [ok.data.booking?.discount_amount, ok.data.booking?.grand_total]);
});
sc(33, 'BOGO khác giá', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  giveWallet(u, { code: 'B1G1', discount_type: 'bogo', discount_value: 100, min_order: 0 });
  const r = await bookWith(u, s, 't4a', '18:00', [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 2 }, { id: 'c', name: 'Bánh C', price: 60, quantity: 1 }], 'B1G1');
  x.expect(r.data.booking?.discount_amount === 100, 'giảm đúng giá món tặng thực tế (100)', [r.data.booking?.discount_amount, r.data.booking?.grand_total]);
});
sc(34, 'Voucher tặng món', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const sim = await validate(u, s, 'FREE-C', 200);
  const r = await order(u, s, [['a', 2], ['c', 1]], 'FREE-C');
  x.expect(r.data.order?.discount === 60 || r.data.order?.items.some((i: any) => i.price === 0), 'Bánh C thành 0đ / giảm 60', [sim.data.calculatedDiscount, ...disc(r)]);
  x.expect(!(r.data.order?.voucher_code && r.data.order.discount === 0), 'không báo "đã áp dụng" mà tổng không giảm', disc(r));
});
sc(51, 'Voucher quán tặng món đắt: không giới hạn 150', async x => {
  // Owner's decision 14/12/2026: the 150 NT$ cap is for Mobler's vouchers only.
  const s = await shop(x); const u = await makeCustomer(x);
  addVoucher(s, V('FREE-S', { discountType: 'free_item', discountValue: 450, freeItemId: 's' }));
  const r = await order(u, s, [['s', 1], ['a', 1]], 'FREE-S');
  x.expect(r.data.order?.discount === 450 && r.data.order.total === 100, 'quán tặng Cà phê đặc biệt 450: giảm đủ 450', disc(r));
});
sc(35, 'Món tặng không còn bán', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  await rawCall('PUT', `/merchant/shops/${s.id}/menu`, { items: MENU.map(m => (m.id === 'c' ? { ...m, isAvailable: false } : m)) }, s.T);
  const r = await order(u, s, [['a', 2]], 'FREE-C');
  x.expect(r.data.code === 'VOUCHER_NO_GIFT_ITEM' && voucher(s, 'FREE-C').usedCount === 0, 'từ chối ưu đãi (báo không có món tặng), không tiêu lượt', [r.data.code, voucher(s, 'FREE-C').usedCount]);
});
sc(36, 'Huỷ booking dùng voucher', async x => {
  // Owner's decision 14/12/2026: cancelling burns the code.
  const s = await shop(x); const u = await makeCustomer(x);
  addVoucher(s, V('ONCE', { discountValue: 10, perCustomerLimit: 1 }));
  const r = await bookWith(u, s, 't4a', '18:00', [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 3 }], 'ONCE');
  const id = r.data.booking.id;
  await call('PUT', `/merchant/bookings/${id}/status`, { status: 'confirmed' }, s.T);
  await call('PUT', `/bookings/${id}/cancel`, {}, u.T);
  const again = await validate(u, s, 'ONCE', 300);
  x.expect(bk(id).status === 'cancelled' && (await points(u)) === 0 && voucher(s, 'ONCE').usedCount === 1 && again.status === 404, 'huỷ: mã mất theo, không dùng lại được, không điểm', [voucher(s, 'ONCE').usedCount, again.status]);
});
sc(37, 'Sửa đơn làm rớt minimum', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await bookWith(u, s, 't4a', '18:00', [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 3 }], 'P10');
  const id = r.data.booking.id;
  await call('PUT', `/merchant/bookings/${id}/status`, { status: 'confirmed' }, s.T);
  const smaller = { items: [{ id: 'a', name: 'Cà phê A', price: 100, quantity: 1 }], subtotal: 100, total: 100 };
  const ask = await call('POST', `/bookings/${id}/change-request`, { table_id: 't4a', guests: 2, order: smaller }, u.T);
  const ok = await call('POST', `/bookings/${id}/change-request`, { table_id: 't4a', guests: 2, order: smaller, accept_voucher_drop: true }, u.T);
  await call('PUT', `/merchant/bookings/${id}/change-request`, { accept: true }, s.T);
  x.expect(ask.data.code === 'VOUCHER_DROPPED' && ok.status === 201 && bk(id).discount_amount === 0 && bk(id).grand_total === 100, 'báo trước khi gửi; quán nhận: bỏ giảm giá, tổng 100', [ask.data.code, bk(id).discount_amount, bk(id).grand_total]);
});
sc(38, 'Modifier rồi voucher phần trăm', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const r = await order(u, s, [['a', 3, ['m']]], 'P10');
  x.expect(r.data.order?.subtotal === 360 && r.data.order.discount === 36, 'đơn gọi món: 3 × 120 = 360 → giảm 36', disc(r));
  const lie = await bookWith(u, s, 't4b', '19:00', [{ id: 'c', name: 'Bánh C', price: 60, quantity: 1 }], 'F80', 400);
  x.expect(!(lie.data.booking?.discount_amount > 0), 'đặt bàn: gửi subtotal 400 cho món 60 không được giảm 80', [lie.status, lie.data.booking?.discount_amount, lie.data.booking?.grand_total]);
});

// ---------- C. Ordering, tables, split/merge with offers ----------
sc(39, 'Gọi thêm sau khi áp voucher (POS)', async x => {
  // Owner's decision 14/12/2026: codes are for Mobler guests on the phone app only, never typed at the till.
  const s = await shop(x);
  const r = await call('POST', `/merchant/shops/${s.id}/pos-orders`, { table_id: 't4a', items: [{ product_id: 'a', quantity: 3 }], voucher_code: 'P10' }, s.T);
  x.expect(r.status === 201 && r.data.order.discount === 0 && voucher(s, 'P10').usedCount === 0, 'quầy không nhận mã, không tiêu lượt', [r.status, r.data.order?.discount]);
  const u = await makeCustomer(x);
  const a = (await order(u, s, [['a', 3]], 'P10', { table_id: 't4a' })).data.order, b = (await order(u, s, [['a', 1]], undefined, { table_id: 't4a' })).data.order;
  x.expect(a.discount === 30 && b.discount === 0 && voucher(s, 'P10').usedCount === 1, 'khách gọi thêm trên app: đơn mới không nhân giảm giá, mã ghi một lần', [a.discount, b.discount]);
});
sc(40, 'Chuyển bàn còn giữ khách và đơn', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await visit(x, u, s); if (!id) return;
  const o = (await order(u, s, [['a', 3]], 'P10', { table_id: 't4a' })).data.order;
  const ses = sesOf(id)!;
  await call('POST', `/merchant/shops/${s.id}/sessions/${ses.id}/move`, { to_table_id: 't4b' }, s.T);
  const after = db.getOrdersByShopId(s.id).find(z => z.id === o.id)!;
  x.expect(after.session_id === ses.id && after.table_id === 't4b' && after.voucher_code === 'P10', 'đơn khách gọi trên app theo phiên sang T4B, giữ voucher', [after.session_id, after.table_id]);
  x.expect((await points(u)) === 30 && bk(id).table_id === 't4b', 'không cộng điểm vì chuyển bàn; booking theo bàn mới');
});
sc(41, 'Chuyển vào bàn booking khác đang giữ', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const id = await booked(x, u, s, 't4b', '15:00'); if (!id) return;
  const p = (await seat(s, 't4a')).data.session;
  const q = await call('POST', `/merchant/shops/${s.id}/sessions/${p.id}/move`, { to_table_id: 't4b' }, s.T, s.W);
  x.expect(q.data.code === 'TABLE_HELD' && sessionAt(s, 't4a')?.id === p.id && bk(id).table_id === 't4b', 'hỏi trước (còn N phút); chưa đồng ý thì không chuyển', q.data);
  x.note('luật 14/12/2026: nhân viên nào cũng đồng ý được, không cần quản lý + lý do');
});
sc(42, 'Ghép bàn, hai thành viên Mobler', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const id = await visit(x, u1, s); if (!id) return;
  const ses = sesOf(id)!;
  const j = await call('POST', `/merchant/shops/${s.id}/sessions/${ses.id}/merge`, { table_id: 't4b' }, s.T);
  const o1 = (await order(u1, s, [['a', 3]], 'P10', { table_id: 't4a' })).data.order, o2 = (await order(u2, s, [['b', 3]], undefined, { table_id: 't4b' })).data.order;
  x.expect(j.status === 200 && [...sessionAt(s, 't4a').table_ids].sort().join() === 't4a,t4b', 'một phiên hai bàn', j.data.code);
  x.expect(o1.user_id === u1.id && o2.user_id === u2.id && o1.discount === 30 && (await points(u1)) === 30 && (await points(u2)) === 0, 'mỗi đơn giữ khách và ưu đãi riêng; điểm theo check-in của mỗi người');
});
sc(43, 'Gộp hai phiên có booking', async x => {
  const s = await shop(x); const u1 = await makeCustomer(x), u2 = await makeCustomer(x);
  const a = await booked(x, u1, s, 't4a', '15:00'), b = await booked(x, u2, s, 't4b', '15:00'); if (!a || !b) return;
  tick(x, '15:00'); await scan(s, a); await scan(s, b);
  const m = await call('POST', `/merchant/shops/${s.id}/sessions/${sesOf(a)!.id}/merge`, { session_id: sesOf(b)!.id }, s.T);
  await endVisit(s, sesOf(a)!.id);
  x.expect(m.status === 200 && bk(a).status === 'completed' && bk(b).status === 'completed', 'gộp, kết thúc: cả hai hoàn tất', [bk(a).status, bk(b).status]);
  x.expect((await points(u1)) === 30 && (await points(u2)) === 30, 'mỗi khách đúng 30 điểm');
});
const posOrder = (s: Shop, table: string, items: [string, number][]) =>
  call('POST', `/merchant/shops/${s.id}/pos-orders`, { table_id: table, items: items.map(([product_id, quantity]) => ({ product_id, quantity })) }, s.T);
sc(44, 'Tách order không giảm giá', async x => {
  const s = await shop(x);
  const o = (await posOrder(s, 't4a', [['a', 2], ['b', 1]])).data.order;
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${o.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, s.T);
  x.expect(r.status === 201 && r.data.order.total + r.data.split.total === 280 && r.data.split.session_id === o.session_id, '180 + 100 = 280, cùng phiên', [r.status, r.data.order?.total, r.data.split?.total]);
});
sc(45, 'Tách order có voucher', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const o = (await order(u, s, [['a', 3]], 'P10')).data.order;
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${o.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, s.T);
  const after = db.getOrdersByShopId(s.id).find(z => z.id === o.id)!;
  x.expect(r.data.code === 'ORDER_HAS_DISCOUNT' && after.total === 270 && after.discount === 30, 'từ chối trước khi đổi đơn; khách giữ ưu đãi', [r.data.code, after.total]);
  x.note('chưa có chia tiền theo người cho đơn có giảm giá: thu một lần rồi khách tự chia');
});
/** Two open orders in one party carrying a discount (POS cannot add one yet: written as seed data). */
function seedDiscounted(s: Shop, sid: string, codes: [string, number][]) {
  const base = db.getOrdersByShopId(s.id).find(o => o.session_id === sid)!;
  return codes.map(([code, discount], i) => {
    const o = { ...base, id: `${base.id}-v${i}`, order_code: `${base.order_code}-V${i}`, items: [{ product_id: 'a', name: 'Cà phê A', price: 100, quantity: 3 }],
      subtotal: 300, discount, total: 300 - discount, voucher_code: code, status: 'pending', status_history: [] } as any;
    db.createOrder(o);
    return o;
  });
}
sc(46, 'Gộp hai order cùng P10', async x => {
  const s = await shop(x);
  const seed = (await posOrder(s, 't4a', [['c', 1]])).data.order;
  const [o1, o2] = seedDiscounted(s, seed.session_id, [['P10', 30], ['P10', 30]]);
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${o2.id}/merge`, { into_order_id: o1.id }, s.T);
  // Owner's decision 14/12/2026: each part keeps its own discount.
  x.expect(r.status === 200 && r.data.order.discount === 60 && r.data.order.total === 540 && r.data.order.merged_vouchers?.[0]?.voucher_code === 'P10', 'mỗi phần giữ giảm giá của mình (30 + 30), truy vết được', [r.status, r.data.order?.discount, r.data.order?.total]);
});
sc(47, 'Gộp hai order khác voucher', async x => {
  const s = await shop(x);
  const seed = (await posOrder(s, 't4a', [['c', 1]])).data.order;
  const [o1, o2] = seedDiscounted(s, seed.session_id, [['P10', 30], ['F80', 80]]);
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${o2.id}/merge`, { into_order_id: o1.id }, s.T);
  x.expect(r.status === 200 && r.data.order.discount === 110 && r.data.order.voucher_code === 'P10' && r.data.order.merged_vouchers?.some((m: any) => m.voucher_code === 'F80' && m.discount === 80), 'P10 giữ 30, F80 giữ 80, không mất mã', [r.status, r.data.order?.discount, r.data.order?.merged_vouchers]);
});
sc(48, 'Gộp order khác phiên', async x => {
  const s = await shop(x);
  const a = (await posOrder(s, 't4a', [['a', 1]])).data.order, b = (await posOrder(s, 't6', [['b', 1]])).data.order;
  const r = await call('POST', `/merchant/shops/${s.id}/orders/${b.id}/merge`, { into_order_id: a.id }, s.T);
  x.expect(r.data.code === 'ORDER_SESSION_MISMATCH', 'từ chối', r.data.code);
});
sc(49, 'Tách/gộp sau khi đã trả', async x => {
  const s = await shop(x);
  const a = (await posOrder(s, 't4a', [['a', 2]])).data.order, b = (await posOrder(s, 't4a', [['b', 1]])).data.order;
  await call('PUT', `/merchant/orders/${a.id}/status`, { status: 'paid' }, s.T);
  const sp = await call('POST', `/merchant/shops/${s.id}/orders/${a.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, s.T);
  const mg = await call('POST', `/merchant/shops/${s.id}/orders/${b.id}/merge`, { into_order_id: a.id }, s.T);
  x.expect(sp.data.code === 'ORDER_NOT_OPEN' && mg.data.code === 'ORDER_NOT_OPEN' && db.getOrdersByShopId(s.id).find(z => z.id === a.id)!.total === 200, 'không sửa đơn đã trả', [sp.data.code, mg.data.code]);
  x.note('điều chỉnh sau thanh toán cần hoàn tiền/điều chỉnh có nhật ký: chưa có (xem RWD-17)');
});
sc(50, 'Hai máy cùng thanh toán', async x => {
  const s = await shop(x); const u = await makeCustomer(x);
  const o = (await order(u, s, [['a', 3]], 'P10')).data.order;
  const [a, b] = await Promise.all([1, 2].map(() => call('PUT', `/merchant/orders/${o.id}/status`, { status: 'paid' }, s.T, s.C)));
  const paidAudits = audits(s).filter((e: any) => e.action === 'order.paid' && e.entity_id === o.id).length;
  x.expect([a, b].filter(r => r.status === 200 && !r.data.unchanged).length === 1 && paidAudits === 1 && voucher(s, 'P10').usedCount === 1 && (await points(u)) === 0,
    'một lần thu, một nhật ký, voucher tiêu một lần, không cộng điểm', [a.data.unchanged, b.data.unchanged, paidAudits]);
});

const outcomes = await runScenarios(S, { bkg: true, label: n => `RWD-${String(n).padStart(2, '0')}`, okWord: 'PASS', failWord: 'FAIL' });
stopServer();
process.exit(outcomes.some(o => !o.ok) ? 1 : 0);
