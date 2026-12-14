/**
 * Staff change a booking's table (PUT /merchant/bookings/:id/table), the guest answers
 * Agree / Disagree, and a disagreed change marks the shop's record and lets the guest cancel
 * free. Also: a booking with no table must be given one at check-in (BKG-32), and undoing a
 * no-show writes audit_logs (BKG-31).   npm run test:table-change
 */
import {
  Ctx, D, D1, setCurrent, startServer, stopServer, call, rawCall, sessions, makeShop, makeCustomer,
  booked, scan, seat, endVisit, setTable, bk, audits, creditEvents, tick, db
} from './lib/scenarioHarness';

let passed = 0, failed = 0;
const check = (name: string, ok: unknown, extra?: unknown) => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
};

await startServer(3998);
const x = new Ctx(true);
setCurrent(x);
const s = await makeShop(x, 'Đổi bàn');
const [u1, u2, u3, u4] = await Promise.all([1, 2, 3, 4].map(() => makeCustomer(x)));
const change = (id: string, body: Record<string, unknown>, as = s.W) => call('PUT', `/merchant/bookings/${id}/table`, body, s.T, as);
const answer = (id: string, accept: boolean, c = u1) => call('POST', `/bookings/${id}/table-change`, { accept }, c.T);
const notes = async (token: string) => (await rawCall('GET', '/me/notifications', undefined, token)).data.notifications as any[];

console.log('\n[đổi bàn: nhân viên]');
const a = (await booked(x, u1, s, 't3', '18:00', { guests: 3 }))!;
const other = (await booked(x, u2, s, 't4', '18:30'))!;
check('thiếu lý do → TABLE_CHANGE_REASON_REQUIRED', (await change(a, { table_id: 't6' })).data.code === 'TABLE_CHANGE_REASON_REQUIRED');
check('bàn đang giữ cho booking khác trùng giờ → TABLE_HELD', (await change(a, { table_id: 't4', reason: 'wrong_arrangement' })).data.code === 'TABLE_HELD');
check('bàn quá nhỏ → TABLE_PARTY_SIZE', (await change(a, { table_id: 't1', reason: 'wrong_arrangement' })).data.code === 'TABLE_PARTY_SIZE');
await setTable(s, 't5', 'locked');
check('bàn khoá → TABLE_LOCKED', (await change(a, { table_id: 't5', reason: 'wrong_arrangement' })).data.code === 'TABLE_LOCKED');
check('cùng bàn → SESSION_TABLE_INVALID', (await change(a, { table_id: 't3', reason: 'other' })).data.code === 'SESSION_TABLE_INVALID');
check('bàn không tồn tại → TABLE_NOT_FOUND', (await change(a, { table_id: 'zz', reason: 'other' })).data.code === 'TABLE_NOT_FOUND');
check('chưa đổi gì sau các lần bị từ chối', bk(a).table_id === 't3' && !bk(a).table_change);

const ok = await change(a, { table_id: 't6', reason: 'wrong_arrangement', note: 'Bàn 3 đặt trùng' });
check('nhân viên phục vụ đề nghị được → 200', ok.status === 200, ok.data);
check('chưa đổi: booking vẫn ở T3 cho tới khi khách đồng ý', bk(a).table_id === 't3' && bk(a).table_name === 'T3');
check('ghi table_change: từ T3 sang T6, lý do, chưa trả lời',
  bk(a).table_change?.from === 't3' && bk(a).table_change?.to === 't6' && bk(a).table_change?.reason === 'wrong_arrangement' && !bk(a).table_change?.response);
check('nhật ký: booking.change_table, lý do + ghi chú, người làm',
  audits(s).some((e: any) => e.action === 'booking.change_table' && e.entity_id === a && e.reason === 'wrong_arrangement: Bàn 3 đặt trùng' && e.staff_name && e.before.table_id === 't3' && e.after.table_id === 't6'));
const n1 = (await notes(u1.T)).find(n => n.event === 'booking_table_changed');
check('khách nhận thông báo đổi bàn, gắn booking', n1?.booking_id === a && n1?.params?.from === 'T3' && n1?.params?.to === 'T6', n1);

console.log('\n[khách trả lời]');
check('khách khác không trả lời được → 404', (await answer(a, true, u2)).status === 404);
check('booking chưa bị đổi bàn → 404', (await answer(other, true, u2)).status === 404);
const yes = await answer(a, true);
check('khách đồng ý → accepted, lúc này mới sang T6', yes.status === 200 && bk(a).table_change?.response === 'accepted' && bk(a).table_id === 't6' && bk(a).table_name === 'T6');
check('bàn cũ T3 trống lại cho giờ đó (đặt mới được)', (await call('POST', '/bookings', { shop_id: s.id, date: D, time: '18:00', guests: 2, table_id: 't3' }, u3.T)).status === 201);
check('trả lời lần hai → TABLE_CHANGE_NOT_PENDING', (await answer(a, false)).data.code === 'TABLE_CHANGE_NOT_PENDING');
check('đồng ý không ghi vào hồ sơ quán', !audits(s).some((e: any) => e.action === 'booking.table_change_declined' && e.entity_id === a));

const b = (await booked(x, u4, s, 't7', '18:00'))!;
await change(b, { table_id: 't2', reason: 'table_unusable' }, s.C);
const no = await answer(b, false, u4);
check('khách không đồng ý → declined, giữ bàn cũ T7', no.status === 200 && bk(b).table_change?.response === 'declined' && bk(b).table_id === 't7');
check('hồ sơ quán: "Quán không chuẩn bị bàn"', audits(s).some((e: any) => e.action === 'booking.table_change_declined' && e.entity_id === b && e.reason === 'Quán không chuẩn bị bàn'));
tick(x, '17:50');
const cancelled = await call('PUT', `/bookings/${b}/cancel`, {}, u4.T);
const ev = creditEvents(u4, b)[0];
check('huỷ sát giờ sau khi không đồng ý → không trừ điểm', cancelled.status === 200 && ev?.delta === 0, ev);
tick(x, '17:50');
const ctrl = (await booked(x, u4, s, 't8', '18:30', { guests: 6 }))!;
await call('PUT', `/bookings/${ctrl}/cancel`, {}, u4.T);
check('đối chứng: huỷ sát giờ bình thường vẫn bị trừ', (creditEvents(u4, ctrl)[0]?.delta ?? 0) < 0, creditEvents(u4, ctrl));

// The proposed table is not held while the guest decides: if someone takes it, agreeing is refused and nothing moves.
const prop = (await booked(x, u3, s, 't7', '20:00'))!;
await change(prop, { table_id: 't2', reason: 'wrong_arrangement' });
check('trong lúc chờ khách, người khác vẫn đặt được T2', (await call('POST', '/bookings', { shop_id: s.id, date: D, time: '20:00', guests: 2, table_id: 't2' }, u2.T)).status === 201);
const tooLate = await answer(prop, true, u3);
check('khách đồng ý khi T2 đã bị đặt → từ chối, vẫn ở T7, còn chờ trả lời', tooLate.status === 409 && bk(prop).table_id === 't7' && !bk(prop).table_change?.response, tooLate.data);

console.log('\n[đổi bàn lúc khách tới / sau khi nhận bàn]');
tick(x, '17:55');
const w = await seat(s, 't8');
check('bàn đang có phiên → TABLE_IN_SESSION khi giờ đặt là bây giờ', (await change(a, { table_id: 't8', reason: 'guest_request' })).data.code === 'TABLE_IN_SESSION', w.data);
await endVisit(s, w.data.session.id);
tick(x, '18:00');
await scan(s, a);
check('đã nhận bàn → không đổi bằng đường này (BOOKING_BAD_TRANSITION)', (await change(a, { table_id: 't3', reason: 'other' })).data.code === 'BOOKING_BAD_TRANSITION');

console.log('\n[BKG-32: booking chưa có bàn]');
const legacy = (await booked(x, u2, s, 't8', '20:30', { guests: 6 }))!;
db.updateBooking(legacy, { table_id: undefined, table_name: undefined }); // dữ liệu cũ
tick(x, '20:30');
const bare = await scan(s, legacy);
check('nhận bàn không chọn bàn → TABLE_REQUIRED, không mở phiên', bare.data.code === 'TABLE_REQUIRED' && bk(legacy).status === 'confirmed' && !sessions().some((z: any) => z.booking_ids.includes(legacy)));
const picked = await scan(s, legacy, 't8', s.M);
check('chọn bàn T8 → nhận bàn, phiên ở T8, tên bàn đúng', picked.status === 200 && bk(legacy).table_id === 't8' && bk(legacy).table_name === 'T8');

console.log('\n[BKG-31: gỡ không đến có nhật ký]');
const late = (await booked(x, u3, s, 't4', '21:00'))!;
tick(x, '21:25');
check('quá hạn → hệ thống ghi không đến', bk(late).status === 'no_show');
const undo = await call('PUT', `/merchant/bookings/${late}/status`, { status: 'confirmed', note: 'Khách có tới' }, s.T, s.M);
check('gỡ được → confirmed', undo.status === 200 && bk(late).status === 'confirmed');
check('nhật ký booking.no_show_revert: người làm, lý do, trước/sau',
  audits(s).some((e: any) => e.action === 'booking.no_show_revert' && e.entity_id === late && e.staff_name && e.reason === 'Khách có tới' && e.before.status === 'no_show' && e.after.status === 'confirmed'));

console.log('\n[#27: bàn bấm tay "đã giữ"]');
await setTable(s, 't2', 'reserved');
const ask = await seat(s, 't2', { as: s.W });
check('xếp vào bàn "đã giữ" chưa chấp nhận → TABLE_RESERVED, không mở phiên',
  ask.data.code === 'TABLE_RESERVED' && (db.getTable(s.id, 't2') as any).operational_status === 'reserved' && !sessions().some((z: any) => z.status === 'open' && z.table_ids.includes('t2')), ask.data);
const yesSeat = await call('POST', `/merchant/shops/${s.id}/sessions`, { table_id: 't2', guest_count: 2, accept_reserved: true }, s.T, s.W);
check('phục vụ chấp nhận → xếp được, bàn có khách', yesSeat.status === 201 && (db.getTable(s.id, 't2') as any).operational_status === 'occupied', yesSeat.data);
check('nhật ký ghi đã chấp nhận bàn giữ', audits(s).some((e: any) => e.action === 'session.open' && e.after?.table === 'T2' && e.after?.reserved_accepted === true && e.staff_name));
await setTable(s, 't7', 'reserved');
const sid = yesSeat.data.session.id;
const mv = await call('POST', `/merchant/shops/${s.id}/sessions/${sid}/move`, { to_table_id: 't7' }, s.T, s.C);
check('chuyển vào bàn "đã giữ" chưa chấp nhận → TABLE_RESERVED, phiên ở yên', mv.data.code === 'TABLE_RESERVED' && sessions().find((z: any) => z.id === sid).table_ids.join() === 't2');
const mvOk = await call('POST', `/merchant/shops/${s.id}/sessions/${sid}/move`, { to_table_id: 't7', accept_reserved: true }, s.T, s.C);
check('thu ngân chấp nhận → chuyển được', mvOk.status === 200 && sessions().find((z: any) => z.id === sid).table_ids.join() === 't7', mvOk.data);

console.log('\n[bàn đang giữ: chỉ hỏi khi còn ≤ 90 phút, tính qua nửa đêm]');
const night = await makeShop(x, 'Quán khuya', '18:00 - 02:00');
const u5 = await makeCustomer(x);
tick(x, '21:00');
const late1 = (await booked(x, u5, night, 't3', '00:30', { date: D1 }))!;
tick(x, '22:59');
const far = await seat(night, 't3', { as: night.W });
check('còn 91 phút (qua nửa đêm): xếp luôn, không hỏi', far.status === 201, far.data);
await endVisit(night, far.data.session.id);
tick(x, '23:00');
const q = await seat(night, 't3', { as: night.W });
check('còn 90 phút (qua nửa đêm): hỏi, kèm số phút và giờ đặt', q.status === 409 && q.data.code === 'TABLE_HELD' && q.data.detail?.minutes === 90 && q.data.detail?.time === '00:30', q.data);
const agreed = await seat(night, 't3', { as: night.W, accept: true });
check('phục vụ đồng ý → mở bàn, nhật ký ghi booking và số phút', agreed.status === 201 &&
  audits(night).some((e: any) => e.action === 'session.open_on_held_table' && e.after?.held_for === late1 && e.after?.minutes_until_booking === 90 && e.staff_name));

console.log('\n[BKG-15: khách sửa lượt đặt, quán duyệt]');
const ed = await makeShop(x, 'Sửa lượt đặt');
const [e1, e2, e3] = await Promise.all([1, 2, 3].map(() => makeCustomer(x)));
tick(x, '10:00');
db.setShopCollection(ed.id, 'vouchers', [{ id: 'v-min', code: 'GIAM20', title: 'Giảm 20k', status: 'active', discountType: 'fixed', discountValue: 20000, minOrderValue: 100000 }]);
// Pre-orders are priced from the menu (RWD-38): one menu item per price used below.
await rawCall('PUT', `/merchant/shops/${ed.id}/menu`, { items: [{ id: 'm60', name: 'Trà sữa', price: 60000, isAvailable: true }, { id: 'm50', name: 'Trà sữa nhỏ', price: 50000, isAvailable: true }] }, ed.T);
const item = (price: number, quantity = 1) => ({ id: price === 50000 ? 'm50' : 'm60', name: 'Trà sữa', price, quantity });
const made = await call('POST', '/bookings', { shop_id: ed.id, date: D, time: '18:00', guests: 2, table_id: 't1',
  order: { items: [item(60000, 2)], subtotal: 120000, total: 100000 }, voucher_applied: { code: 'GIAM20' } }, e1.T);
const eb = made.data.booking.id as string;
check('đặt 2 người T1, có món và mã giảm 20k', made.status === 201 && bk(eb).discount_amount === 20000 && bk(eb).grand_total === 100000, made.data);
await call('PUT', `/merchant/bookings/${eb}/status`, { status: 'confirmed' }, ed.T);
const askEdit = (body: Record<string, unknown>, c = e1) => call('POST', `/bookings/${eb}/change-request`, body, c.T);
const answerEdit = (accept: boolean, as = ed.W) => call('PUT', `/merchant/bookings/${eb}/change-request`, { accept }, ed.T, as);
const other2 = (await booked(x, e2, ed, 't3', '18:30'))!;

check('khách khác không sửa được → 404', (await askEdit({ table_id: 't5', guests: 5 }, e2)).status === 404);
check('bàn đã có người đặt trùng giờ → TABLE_HELD', (await askEdit({ table_id: 't3', guests: 3 })).data.code === 'TABLE_HELD');
check('5 người vào bàn 4 chỗ → TABLE_PARTY_SIZE', (await askEdit({ table_id: 't6', guests: 5 })).data.code === 'TABLE_PARTY_SIZE');
const under = { table_id: 't5', guests: 5, order: { items: [item(60000)], subtotal: 60000, total: 60000 } };
const warn = await askEdit(under);
check('món mới dưới mức tối thiểu của mã → VOUCHER_DROPPED, chưa gửi', warn.data.code === 'VOUCHER_DROPPED' && warn.data.detail?.code === 'GIAM20' && !bk(eb).change_request, warn.data);
const sent = await askEdit({ ...under, accept_voucher_drop: true });
check('khách đồng ý bỏ mã → gửi yêu cầu, lượt đặt vẫn như cũ', sent.status === 201 && bk(eb).change_request?.status === 'pending' &&
  bk(eb).change_request?.voucher_dropped === true && bk(eb).change_request?.grand_total === 60000 && bk(eb).table_id === 't1' && bk(eb).guests === 2, sent.data);
check('đang chờ thì không gửi thêm → BOOKING_EDIT_PENDING', (await askEdit(under)).data.code === 'BOOKING_EDIT_PENDING');
check('quán nhận thông báo xin sửa', (await notes(ed.T)).some(n => n.event === 'shop_booking_change_requested' && n.params?.to === 'T5' && n.params?.guests === 5));

// The new table is not held while waiting: someone books it, and accepting is refused.
const grab = await call('POST', '/bookings', { shop_id: ed.id, date: D, time: '18:00', guests: 4, table_id: 't5' }, e3.T);
check('trong lúc chờ, người khác vẫn đặt được T5', grab.status === 201);
check('quán chấp nhận khi T5 đã bị đặt → TABLE_HELD, không đổi gì', (await answerEdit(true)).data.code === 'TABLE_HELD' && bk(eb).table_id === 't1' && bk(eb).change_request?.status === 'pending');
const no2 = await answerEdit(false);
check('quán từ chối → giữ nguyên lượt đặt, khách được báo', no2.status === 200 && bk(eb).change_request?.status === 'declined' && bk(eb).table_id === 't1' &&
  (await notes(e1.T)).some(n => n.event === 'booking_change_declined' && n.booking_id === eb));
check('nhật ký: booking.change_declined', audits(ed).some((e: any) => e.action === 'booking.change_declined' && e.entity_id === eb && e.staff_name));
check('trả lời lần hai → BOOKING_EDIT_NOT_PENDING', (await answerEdit(true)).data.code === 'BOOKING_EDIT_NOT_PENDING');

const again = await askEdit({ table_id: 't8', guests: 7, order: { items: [item(60000), item(50000)], subtotal: 110000, total: 90000 } });
check('gửi lại: T8, 7 người, đủ mức mã', again.status === 201 && bk(eb).change_request?.discount_amount === 20000 && !bk(eb).change_request?.voucher_dropped, again.data);
tick(x, '11:00'); // a new minute: frozen-clock order ids are ms-based
const oldOrder = db.getOrdersByShopId(ed.id).find((o: any) => o.booking_id === eb && o.status === 'pending');
const yes2 = await answerEdit(true);
check('quán chấp nhận → lượt đặt sang T8, 7 người, món và tiền mới', yes2.status === 200 && bk(eb).table_id === 't8' && bk(eb).table_name === 'T8' &&
  bk(eb).guests === 7 && bk(eb).grand_total === 90000 && bk(eb).order?.items.length === 2 && bk(eb).time === '18:00' && bk(eb).change_request?.status === 'accepted', yes2.data);
const orders = db.getOrdersByShopId(ed.id).filter((o: any) => o.booking_id === eb);
check('đơn cũ huỷ, đơn mới thay thế (giữ lịch sử)', orders.find((o: any) => o.id === oldOrder?.id)?.status === 'cancelled' &&
  orders.some((o: any) => o.status === 'pending' && o.table_id === 't8' && o.total === 90000 && o.items.length === 2), orders);
check('khách tự xin đổi bàn → không bị hỏi lại "đồng ý đổi bàn?"', !bk(eb).table_change && !(await notes(e1.T)).some(n => n.event === 'booking_table_changed' && n.booking_id === eb));
check('khách nhận thông báo đã nhận thay đổi', (await notes(e1.T)).some(n => n.event === 'booking_change_accepted' && n.params?.to === 'T8'));
check('T1 trống lại cho 18:00', (await call('POST', '/bookings', { shop_id: ed.id, date: D, time: '18:00', guests: 2, table_id: 't1' }, e2.T)).status === 201);
tick(x, '18:00');
check('tới giờ hẹn thì không sửa nữa → BOOKING_EDIT_CLOSED', (await askEdit({ table_id: 't8', guests: 6 })).data.code === 'BOOKING_EDIT_CLOSED');
void other2;

console.log('\n[BKG-15 biến thể: các cách sửa khác]');
const vs = await makeShop(x, 'Sửa biến thể');
await rawCall('PUT', `/merchant/shops/${vs.id}/menu`, { items: [{ id: 'tra', name: 'Trà', price: 30000, isAvailable: true }, { id: 'banh', name: 'Bánh', price: 20000, isAvailable: true }] }, vs.T);
const [v1, v2, v3, v4] = await Promise.all([1, 2, 3, 4].map(() => makeCustomer(x)));
tick(x, '10:00');
const req = (id: string, body: Record<string, unknown>, c = v1) => call('POST', `/bookings/${id}/change-request`, body, c.T);
const ans = (id: string, accept: boolean, as: Record<string, string> | undefined = vs.C, token = vs.T) => call('PUT', `/merchant/bookings/${id}/change-request`, { accept }, token, as);

// 1. Booking the shop has not confirmed yet: the edit is answered first, then the booking itself.
const pend = (await booked(x, v1, vs, 't3', '15:00', { pending: true }))!;
check('lượt đặt chưa xác nhận vẫn sửa được', (await req(pend, { table_id: 't6', guests: 3 })).status === 201);
const pa = await ans(pend, true);
check('quán nhận thay đổi: sang T6, lượt đặt vẫn chờ xác nhận', pa.status === 200 && bk(pend).table_id === 't6' && bk(pend).status === 'pending', pa.data);

// 2. Only the pre-order changes, same table.
const same = await call('POST', '/bookings', { shop_id: vs.id, date: D, time: '19:00', guests: 2, table_id: 't7',
  order: { items: [{ name: 'Trà', price: 30000, quantity: 1 }], subtotal: 30000, total: 30000 } }, v2.T);
const sid2 = same.data.booking.id as string;
await call('PUT', `/merchant/bookings/${sid2}/status`, { status: 'confirmed' }, vs.T);
const onlyItems = await req(sid2, { table_id: 't7', guests: 2, order: { items: [{ name: 'Trà', price: 30000, quantity: 3 }, { name: 'Bánh', price: 20000, quantity: 1 }], subtotal: 110000, total: 110000 } }, v2);
check('chỉ sửa món, giữ bàn → gửi được', onlyItems.status === 201, onlyItems.data);
await ans(sid2, true, vs.W);
check('phục vụ chấp nhận: bàn giữ nguyên, món và tiền mới', bk(sid2).table_id === 't7' && bk(sid2).order?.items.length === 2 && bk(sid2).grand_total === 110000);
check('đơn món mới thay đơn cũ', db.getOrdersByShopId(vs.id).filter((o: any) => o.booking_id === sid2 && o.status === 'pending').length === 1 &&
  db.getOrdersByShopId(vs.id).some((o: any) => o.booking_id === sid2 && o.status === 'cancelled'));
// 2b. Removing every item cancels the till order and leaves none.
await req(sid2, { table_id: 't7', guests: 2 }, v2);
await ans(sid2, true);
check('bỏ hết món: không còn đơn món chờ, tổng về 0', !bk(sid2).order && bk(sid2).grand_total === 0 &&
  !db.getOrdersByShopId(vs.id).some((o: any) => o.booking_id === sid2 && o.status === 'pending'));

// 3. Never onto a table where a party sits right now.
const soon = (await booked(x, v3, vs, 't1', '11:00'))!;
const walk = await seat(vs, 't2', { as: vs.W });
const onSitting = await req(soon, { table_id: 't2', guests: 2 }, v3);
check('bàn đang có khách ngồi (trong giờ) → TABLE_IN_SESSION', onSitting.data.code === 'TABLE_IN_SESSION', onSitting.data);
await setTable(vs, 't4', 'locked');
check('bàn đang khoá → TABLE_LOCKED', (await req(soon, { table_id: 't4', guests: 2 }, v3)).data.code === 'TABLE_LOCKED');
check('bàn không tồn tại → TABLE_NOT_FOUND', (await req(soon, { table_id: 'zz', guests: 2 }, v3)).data.code === 'TABLE_NOT_FOUND');
check('1 người vào bàn tối thiểu 2 → TABLE_PARTY_SIZE', (await req(soon, { table_id: 't3', guests: 1 }, v3)).data.code === 'TABLE_PARTY_SIZE');
// A party sits down on the requested table while the shop is still deciding.
check('gửi sang T5 lúc còn trống', (await req(soon, { table_id: 't5', guests: 4 }, v3)).status === 201);
const walk2 = await seat(vs, 't5', { as: vs.W });
check('quán chấp nhận khi T5 vừa có khách ngồi → từ chối, không đổi gì', (await ans(soon, true)).data.code === 'TABLE_IN_SESSION' && bk(soon).table_id === 't1');

// 4. Who may answer.
const kit = (await rawCall('POST', `/merchant/shops/${vs.id}/staff`, { name: 'Bếp', role: 'kitchen', pin: '4444' }, vs.T)).data.staff;
const kitSession = (await rawCall('POST', `/merchant/shops/${vs.id}/staff/${kit.id}/login`, { pin: '4444' }, vs.T)).data.session;
check('nhân viên bếp không trả lời được → 403', (await ans(soon, false, { 'X-Staff-Session': kitSession })).status === 403);
const otherShop = await makeShop(x, 'Quán khác');
check('quán khác không trả lời được → 404', (await ans(soon, false, undefined, otherShop.T)).status === 404);
check('khách tự duyệt yêu cầu của mình → bị chặn', [401, 403, 404].includes((await call('PUT', `/merchant/bookings/${soon}/change-request`, { accept: true }, v3.T)).status));
await ans(soon, false);
check('từ chối rồi gửi lại bàn khác → được', (await req(soon, { table_id: 't3', guests: 3 }, v3)).status === 201);
await ans(soon, true);
check('lần sau quán nhận: T3, 3 người', bk(soon).table_id === 't3' && bk(soon).guests === 3);

// 5. After the change, the 90-minute question protects the new table.
tick(x, '10:31');
const intoNew = await seat(vs, 't3', { as: vs.W });
check('xếp khách vãng lai vào bàn mới lúc còn 29 phút → hỏi (TABLE_HELD)', intoNew.data.code === 'TABLE_HELD' && intoNew.data.detail?.minutes === 29, intoNew.data);
check('bàn cũ T1 không còn giữ cho khách này', (await seat(vs, 't1', { as: vs.W })).status === 201);

// 6. Bookings that are over cannot be edited.
const gone = (await booked(x, v4, vs, 't8', '20:00', { guests: 6 }))!;
await call('PUT', `/bookings/${gone}/cancel`, {}, v4.T);
check('lượt đặt đã huỷ → BOOKING_EDIT_CLOSED', bk(gone).status === 'cancelled' && (await req(gone, { table_id: 't8', guests: 6 }, v4)).data.code === 'BOOKING_EDIT_CLOSED', bk(gone)?.status);
void walk; void walk2;

setCurrent(null);
for (const r of x.reasons) check(`không lỗi khi chạy: ${r}`, false);
for (const [k, v] of x.broken) check(`bất biến ${k}`, false, v);
stopServer();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
