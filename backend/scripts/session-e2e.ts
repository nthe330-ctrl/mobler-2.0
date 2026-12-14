/**
 * Service sessions (POS F01–F04) end-to-end.   npm run test:session
 *
 * Founding rules (2.1) and rules 1–3, 14, 16–18 of the POS task. Rule 1: one open party per table. Rule 2: moving, merging and splitting never loses or
 * doubles a line, and the money before equals the money after. Rule 3: only open orders
 * change. Plus: check-in opens the party's session, the till joins it, completion frees it.
 */
import { check, newCustomer, newShop, run } from './lib/e2e';
import { publishTestFloorPlan } from './lib/testFloorPlan';
import { bookingQrPayload } from '../../shared/booking';

const isoInDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

await run(3990, async call => {
  const a = await newShop(call, 'Quán Phiên');
  const b = await newShop(call, 'Quán Khác');
  const S = a.token;
  await publishTestFloorPlan(call, a.shopId, S);
  await call('PUT', `/merchant/shops/${a.shopId}/menu`, { items: [
    { id: 'tea', name: 'Trà', price: 30000, isAvailable: true },
    { id: 'cake', name: 'Bánh', price: 45000, isAvailable: true }
  ] }, S);
  const base = `/merchant/shops/${a.shopId}`;
  const seat = (table_id: string, guest_count = 2, token = S) => call('POST', `${base}/sessions`, { table_id, guest_count }, token);
  const ring = (table_id: string | undefined, items: any[]) => call('POST', `${base}/pos-orders`, { table_id, items }, S);
  const open = async () => (await call('GET', `${base}/sessions`, undefined, S)).data.sessions as any[];
  const tableState = async (id: string) =>
    (await call('GET', `${base}/tables`, undefined, S)).data.tables.find((t: any) => t.id === id)?.operational_status;
  const orders = async () => (await call('GET', `${base}/orders`, undefined, S)).data.orders as any[];
  const liveTotal = (list: any[], sid: string) => list.filter(o => o.session_id === sid && o.status !== 'cancelled').reduce((s, o) => s + o.total, 0);
  const lineCount = (list: any[], sid: string) =>
    list.filter(o => o.session_id === sid && o.status !== 'cancelled').reduce((s, o) => s + o.items.reduce((n: number, i: any) => n + i.quantity, 0), 0);

  console.log('\nSeating a walk-in (F01)');
  check('guests must be 1–99', (await seat('t1', 0)).data.code === 'SESSION_GUESTS_INVALID');
  check('unknown table → 404', (await seat('nope')).data.code === 'TABLE_NOT_FOUND');
  check('another shop cannot seat here', (await seat('t1', 2, b.token)).status === 403);
  const s1 = (await seat('t1', 2)).data.session;
  check('walk-in seated', !!s1?.id && s1.table_ids[0] === 't1' && s1.guest_count === 2, s1);
  check('the table shows occupied', (await tableState('t1')) === 'occupied');
  check('rule 1: a second party on the same table → 409', (await seat('t1')).data.code === 'TABLE_IN_SESSION');
  check('the table cannot be freed by hand while seated', (await call('PUT', `${base}/tables/t1/status`, { operational_status: 'available' }, S)).data.code === 'TABLE_IN_SESSION');
  await call('PUT', `${base}/tables/t8/status`, { operational_status: 'locked' }, S);
  check('a locked table cannot be seated', (await seat('t8')).data.code === 'TABLE_LOCKED');

  console.log('\nThe till joins the party');
  const o1 = (await ring('t1', [{ product_id: 'tea', quantity: 2 }, { product_id: 'cake', quantity: 1 }])).data.order;
  check('an order on a seated table joins its session', o1?.session_id === s1.id, o1);
  const o2 = (await ring('t2', [{ product_id: 'tea', quantity: 1 }])).data.order;
  const s2 = (await open()).find(s => s.table_ids.includes('t2'));
  check('an order on a free table seats a walk-in', !!s2 && o2.session_id === s2.id);
  check('a takeaway order has no session', !(await ring(undefined, [{ product_id: 'tea', quantity: 1 }])).data.order.session_id);
  check('a locked table cannot take an order', (await ring('t8', [{ product_id: 'tea', quantity: 1 }])).data.code === 'TABLE_LOCKED');

  console.log('\nMoving a party (F02)');
  check('cannot move onto an occupied table', (await call('POST', `${base}/sessions/${s1.id}/move`, { to_table_id: 't2' }, S)).data.code === 'TABLE_IN_SESSION');
  const moved = (await call('POST', `${base}/sessions/${s1.id}/move`, { to_table_id: 't3' }, S)).data.session;
  check('party moved to t3', moved?.table_ids.join() === 't3' && moved.table_log.length === 2 && !!moved.table_log[0].left_at, moved);
  check('t1 is free again, t3 occupied', (await tableState('t1')) === 'available' && (await tableState('t3')) === 'occupied');
  check('its open order followed it', (await orders()).find(o => o.id === o1.id)?.table_id === 't3');

  console.log('\nMerging parties and orders (F03, rule 2)');
  const before = await orders();
  const total = liveTotal(before, s1.id) + liveTotal(before, s2.id);
  const lines = lineCount(before, s1.id) + lineCount(before, s2.id);
  const merged = (await call('POST', `${base}/sessions/${s1.id}/merge`, { session_id: s2.id }, S)).data.session;
  check('tables joined', merged?.table_ids.sort().join() === 't2,t3' && merged.guest_count === 2 + 0, merged);
  check('the other party is gone from the open list', !(await open()).some(s => s.id === s2.id));
  const afterSessions = await orders();
  check('money and lines unchanged after merging parties', liveTotal(afterSessions, s1.id) === total && lineCount(afterSessions, s1.id) === lines);
  const om = await call('POST', `${base}/orders/${o2.id}/merge`, { into_order_id: o1.id }, S);
  check('orders merged into one', om.status === 200 && om.data.merged.status === 'cancelled' && om.data.merged.merged_into === o1.id, om.data);
  const afterMerge = await orders();
  check('rule 2: money and lines unchanged after merging orders', liveTotal(afterMerge, s1.id) === total && lineCount(afterMerge, s1.id) === lines);

  console.log('\nSplitting the bill by item (F04, rule 2)');
  const big = afterMerge.find(o => o.id === o1.id);
  check('cannot split off everything', (await call('POST', `${base}/orders/${o1.id}/split`, { lines: big.items.map((i: any, index: number) => ({ index, quantity: i.quantity })) }, S)).data.code === 'SPLIT_INVALID');
  check('cannot split more than is there', (await call('POST', `${base}/orders/${o1.id}/split`, { lines: [{ index: 0, quantity: 99 }] }, S)).data.code === 'SPLIT_INVALID');
  const sp = await call('POST', `${base}/orders/${o1.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, S);
  check('one tea split into its own order', sp.status === 201 && sp.data.split.items[0].quantity === 1 && sp.data.split.session_id === s1.id, sp.data);
  const afterSplit = await orders();
  check('rule 2: money and lines unchanged after splitting', liveTotal(afterSplit, s1.id) === total && lineCount(afterSplit, s1.id) === lines);

  console.log('\nOnly open orders change (rule 3)');
  const paid = (await call('PUT', `/merchant/orders/${sp.data.split.id}/status`, { status: 'paid' }, S)).data.order;
  check('split order paid', paid?.status === 'paid');
  check('a paid order cannot be split', (await call('POST', `${base}/orders/${paid.id}/split`, { lines: [{ index: 0, quantity: 1 }] }, S)).data.code === 'ORDER_NOT_OPEN');
  check('a paid order cannot be merged', (await call('POST', `${base}/orders/${paid.id}/merge`, { into_order_id: o1.id }, S)).data.code === 'ORDER_NOT_OPEN');
  const takeaway = (await orders()).find(o => !o.session_id && o.status === 'pending');
  check('orders of different parties cannot merge', (await call('POST', `${base}/orders/${takeaway.id}/merge`, { into_order_id: o1.id }, S)).data.code === 'ORDER_SESSION_MISMATCH');
  const takeaway2 = (await ring(undefined, [{ product_id: 'cake', quantity: 1 }])).data.order;
  const noParty = await call('POST', `${base}/orders/${takeaway.id}/merge`, { into_order_id: takeaway2.id }, S);
  check('two orders with no party at all cannot merge either', noParty.status === 409 && noParty.data.code === 'ORDER_SESSION_MISMATCH', noParty.data);

  console.log('\nLeaving');
  check('cannot close with an unpaid order', (await call('POST', `${base}/sessions/${s1.id}/close`, {}, S)).data.code === 'SESSION_HAS_OPEN_ORDERS');
  await call('PUT', `/merchant/orders/${o1.id}/status`, { status: 'paid' }, S);
  check('closed once everything is paid', (await call('POST', `${base}/sessions/${s1.id}/close`, {}, S)).status === 200);
  check('both tables free again', (await tableState('t2')) === 'available' && (await tableState('t3')) === 'available');
  const log = (await call('GET', `/merchant/shops/${a.shopId}/audit`, undefined, S)).data;
  const actions = new Set((log.entries || []).map((e: any) => e.action));
  check('every step is in the audit log', ['session.open', 'session.move', 'session.merge', 'order.merge', 'order.split', 'session.close'].every(x => actions.has(x)), [...actions]);

  console.log('\nCheck-in is one step: booking, table, session, arrived (rules 2, 16)');
  const cust = await newCustomer(call, 'Khách Phiên');
  const day = isoInDays(2);
  const book = async (table_id: string, time: string, date = day, guests = 3) => {
    const bk = (await call('POST', '/bookings', { shop_id: a.shopId, date, time, guests, table_id }, cust.token)).data.booking;
    await call('PUT', `/merchant/bookings/${bk.id}/status`, { status: 'confirmed' }, S);
    return bk;
  };
  const checkIn = (id: string) => call('POST', '/merchant/bookings/check-in', { code: bookingQrPayload(id) }, S);
  const bookingStatus = async (id: string) => (await call('GET', '/me/bookings', undefined, cust.token)).data.bookings.find((b: any) => b.id === id)?.status;

  const walkIn6 = (await seat('t6', 2)).data.session;
  const blocked = await book('t6', '12:00');
  const refused = await checkIn(blocked.id);
  check('check-in onto a table another party holds → 409', refused.status === 409 && refused.data.code === 'TABLE_IN_SESSION', refused.data);
  check('…and nothing was written: still confirmed, no session', (await bookingStatus(blocked.id)) === 'confirmed' && !(await open()).some(s => s.booking_ids.includes(blocked.id)));
  console.log('   …or at another table, when theirs is still taken');
  const walkIn5 = (await seat('t5', 2)).data.session;
  const elsewhere = await book('t5', '13:00');
  const altIn = (table_id: string) => call('POST', '/merchant/bookings/check-in', { code: bookingQrPayload(elsewhere.id), table_id }, S);
  check('another table must be free', (await altIn('t6')).data.code === 'TABLE_IN_SESSION');
  check('another table must seat the whole party', (await altIn('t1')).data.code === 'TABLE_PARTY_SIZE');
  check('a refused alternative writes nothing', (await bookingStatus(elsewhere.id)) === 'confirmed');
  const moved3 = await altIn('t3');
  check('checked in at t3 instead', moved3.status === 200 && moved3.data.booking.table_id === 't3', moved3.data);
  const altParty = (await open()).find(x => x.booking_ids.includes(elsewhere.id));
  check('…the party sits at t3, the booking now holds t3', altParty?.table_ids.join() === 't3' && (await tableState('t3')) === 'occupied');
  const altAudit = (await call('GET', `/merchant/shops/${a.shopId}/audit`, undefined, S)).data.entries as any[];
  check('…and the table change is in the audit log', altAudit.some(e => e.action === 'booking.check_in_other_table' && e.entity_id === elsewhere.id && e.before?.table_id === 't5' && e.after?.table_id === 't3'));
  await call('POST', `${base}/sessions/${altParty.id}/close`, {}, S);
  await call('POST', `${base}/sessions/${walkIn5.id}/close`, {}, S);
  await call('POST', `${base}/sessions/${walkIn6.id}/close`, {}, S);
  check('once the table is free the same code checks in', (await checkIn(blocked.id)).status === 200);
  const bs = (await open()).find(s => s.booking_ids.includes(blocked.id));
  check('check-in opened the party’s session', !!bs && bs.table_ids.join() === 't6' && bs.guest_count === 3 && bs.customer_id === cust.id, bs);
  check('a second scan opens nothing more', (await checkIn(blocked.id)).data.code === 'CHECKIN_ALREADY_DONE' && (await open()).filter(s => s.booking_ids.includes(blocked.id)).length === 1);

  console.log('\nMoving a booked party moves its hold');
  await call('POST', `${base}/sessions/${bs.id}/move`, { to_table_id: 't4' }, S);
  const avail = (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data;
  check('the booking now holds t4, not t6', avail.reservations.some((r: any) => r.table_id === 't4') && !avail.reservations.some((r: any) => r.table_id === 't6'), avail.reservations);

  console.log('\nOnly "End visit" completes a booking, purchase or not (rules 14, 18)');
  const bo = (await ring('t4', [{ product_id: 'cake', quantity: 1 }])).data.order;
  check('the till joins the booking’s session', bo.session_id === bs.id);
  const early = await call('PUT', `/merchant/bookings/${blocked.id}/status`, { status: 'completed' }, S);
  check('completing with an unpaid order is refused', early.data.code === 'SESSION_HAS_OPEN_ORDERS' && (await bookingStatus(blocked.id)) === 'arrived', early.data);
  await call('PUT', `/merchant/orders/${bo.id}/status`, { status: 'paid' }, S);
  check('paying does not complete the booking', (await bookingStatus(blocked.id)) === 'arrived');
  check('End visit closes the party', (await call('POST', `${base}/sessions/${bs.id}/close`, {}, S)).status === 200);
  check('…and completes the booking', (await bookingStatus(blocked.id)) === 'completed');
  const after = (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data;
  check('the rest of the hold is released at once', !after.reservations.some((r: any) => r.table_id === 't4') && (await tableState('t4')) === 'available');

  const noBuy = await book('t5', '18:00');
  await checkIn(noBuy.id);
  const nb = (await open()).find(s => s.booking_ids.includes(noBuy.id));
  check('the booking card’s "completed" is the same End visit', (await call('PUT', `/merchant/bookings/${noBuy.id}/status`, { status: 'completed' }, S)).status === 200);
  check('a booking that bought nothing still completes, its party closed', (await bookingStatus(noBuy.id)) === 'completed' && !(await open()).some(s => s.id === nb.id) && (await tableState('t5')) === 'available');

  console.log('\nMerging two booked parties keeps both bookings (rule 2)');
  const m1 = await book('t3', '19:00'), m2 = await book('t6', '19:00');
  await checkIn(m1.id); await checkIn(m2.id);
  const p1 = (await open()).find(s => s.booking_ids.includes(m1.id)), p2 = (await open()).find(s => s.booking_ids.includes(m2.id));
  const joined = (await call('POST', `${base}/sessions/${p1.id}/merge`, { session_id: p2.id }, S)).data.session;
  check('one party, both bookings', joined?.booking_ids.sort().join() === [m1.id, m2.id].sort().join(), joined);
  await call('POST', `${base}/sessions/${p1.id}/close`, {}, S);
  check('End visit completes both', (await bookingStatus(m1.id)) === 'completed' && (await bookingStatus(m2.id)) === 'completed');

  console.log('\nA table held for a booking right now (rule 17)');
  // The shop's clock is pinned to mid-day, so a 14:30 booking today is ahead of now and its slot covers now.
  await call('PUT', `/merchant/shops/${a.shopId}`, { timezone: middayTimezone() }, S);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: middayTimezone() }).format(new Date());
  const soon = await book('t7', '14:30', today, 2);
  check('booking for later today made', !!soon?.id, soon);
  const plain = await seat('t7', 2);
  check('a walk-in is refused on the held table', plain.status === 409 && plain.data.code === 'TABLE_HELD' && plain.data.detail?.time === '14:30', plain.data);
  check('the till cannot seat one there either', (await ring('t7', [{ product_id: 'tea', quantity: 1 }])).data.code === 'TABLE_HELD');
  const allowed = await call('POST', `${base}/sessions`, { table_id: 't7', guest_count: 2, override_reason: 'Khách quen, ngồi 30 phút' }, S);
  check('a manager (the owner account here) may seat them with a reason', allowed.status === 201);
  const entries = (await call('GET', `/merchant/shops/${a.shopId}/audit`, undefined, S)).data.entries as any[];
  check('…recorded in the audit log with the reason', entries.some(e => e.action === 'session.open_on_held_table' && e.reason === 'Khách quen, ngồi 30 phút'));

  const soon2 = await book('t2', '14:30', today, 2);
  const late = await book('t5', '20:00', day, 2);
  await seat('t5', 1);
  check('check-in elsewhere cannot take a table held for another booking now',
    (await call('POST', '/merchant/bookings/check-in', { code: bookingQrPayload(late.id), table_id: 't2' }, S)).data.code === 'TABLE_HELD');

  console.log('\nMoving a party onto a held table needs a manager and a reason');
  const mover = (await seat('t1', 2)).data.session;
  const moveTo2 = (body: any, headers?: Record<string, string>) => call('POST', `${base}/sessions/${mover.id}/move`, { to_table_id: 't2', ...body }, S, headers);
  check('without a reason → 409 TABLE_HELD', (await moveTo2({})).data.code === 'TABLE_HELD');
  const cashier = (await call('POST', `${base}/staff`, { name: 'Thu Ngân', role: 'cashier', pin: '1111' }, S)).data.staff;
  const cs = (await call('POST', `${base}/staff/${cashier.id}/login`, { pin: '1111' }, S)).data.session;
  const asCashier = await moveTo2({ override_reason: 'Khách xin' }, { 'X-Staff-Session': cs });
  check('a cashier cannot, even with a reason → 403', asCashier.status === 403 && asCashier.data.code === 'STAFF_FORBIDDEN', asCashier.data);
  const manager = (await call('POST', `${base}/staff`, { name: 'Quản Lý', role: 'manager', pin: '3333' }, S)).data.staff;
  const ms = (await call('POST', `${base}/staff/${manager.id}/login`, { pin: '3333' }, S)).data.session;
  const asManager = await moveTo2({ override_reason: 'Khách đặt báo đến muộn' }, { 'X-Staff-Session': ms });
  check('a manager can, with a reason', asManager.status === 200 && asManager.data.session.table_ids.join() === 't2', asManager.data);
  const moveLog = (await call('GET', `/merchant/shops/${a.shopId}/audit`, undefined, S)).data.entries as any[];
  check('…logged with the reason, the manager and the held booking', moveLog.some(e =>
    e.action === 'session.move_to_held_table' && e.reason === 'Khách đặt báo đến muộn' && e.staff_id === manager.id && e.after?.held_for === soon2.id));
});

/** A fixed-offset zone where it is about 13:00 now (same trick as sweeper-e2e). Etc/GMT signs are inverted. */
function middayTimezone(): string {
  let offset = 13 - new Date().getUTCHours();
  if (offset > 14) offset -= 24;
  if (offset < -11) offset += 24;
  return offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
