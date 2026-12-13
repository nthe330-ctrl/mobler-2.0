/**
 * Till staff end-to-end check.   npm run test:staff
 *
 * Staff are created by the owner, sign in with a PIN, and their role decides what the till
 * lets them do. Every payment/cancel and every staff change lands in the audit log.
 */
import { check, newShop, run } from './lib/e2e';

await run(3986, async call => {
  const a = await newShop(call, 'Quán Nhân Viên');
  const b = await newShop(call, 'Quán Khác');
  const S = a.token;
  const base = `/merchant/shops/${a.shopId}`;
  await call('PUT', `${base}/menu`, { items: [{ id: 'cake', name: 'Bánh', price: 25000, isAvailable: true }] }, S);

  console.log('\nCreating staff');
  check('bad PIN refused', (await call('POST', `${base}/staff`, { name: 'An', role: 'cashier', pin: '12' }, S)).data.code === 'STAFF_PIN_INVALID');
  check('bad role refused', (await call('POST', `${base}/staff`, { name: 'An', role: 'boss', pin: '1234' }, S)).data.code === 'STAFF_ROLE_INVALID');
  check('empty name refused', (await call('POST', `${base}/staff`, { name: ' ', role: 'cashier', pin: '1234' }, S)).data.code === 'STAFF_NAME_REQUIRED');
  const mk = async (name: string, role: string, pin: string) => (await call('POST', `${base}/staff`, { name, role, pin }, S)).data.staff;
  const cashier = await mk('Thu Ngân', 'cashier', '1111');
  const server = await mk('Phục Vụ', 'server', '2222');
  const manager = await mk('Quản Lý', 'manager', '3333');
  check('staff created', cashier?.id && server?.id && manager?.id);
  check('PIN hash never returned', cashier && !('pin_hash' in cashier));
  check('other shop cannot list staff', [403, 404].includes((await call('GET', `${base}/staff`, undefined, b.token)).status));

  console.log('\nPIN sign-in');
  const login = (id: string, pin: string) => call('POST', `${base}/staff/${id}/login`, { pin }, S);
  check('wrong PIN refused', (await login(cashier.id, '9999')).data.code === 'STAFF_PIN_WRONG');
  const cs = (await login(cashier.id, '1111')).data.session as string;
  const ss = (await login(server.id, '2222')).data.session as string;
  const ms = (await login(manager.id, '3333')).data.session as string;
  check('right PIN gives a session', !!cs && !!ss && !!ms);
  for (let i = 0; i < 5; i++) await login(server.id, '0000');
  check('5 wrong PINs lock the staff member', (await login(server.id, '2222')).data.code === 'STAFF_LOCKED');
  check('another shop account cannot sign staff in', [403, 404].includes((await call('POST', `${base}/staff/${cashier.id}/login`, { pin: '1111' }, b.token)).status));

  const as = (session: string) => ({ 'X-Staff-Session': session });
  const sale = (session: string | null, paid: boolean) =>
    call('POST', `${base}/pos-orders`, { items: [{ product_id: 'cake', quantity: 1 }], paid }, S, session ? as(session) : undefined);

  console.log('\nRoles at the till');
  const cashierSale = await sale(cs, true);
  check('cashier can take a paid sale', cashierSale.status === 201 && cashierSale.data.order?.staff_name === 'Thu Ngân');
  check('server cannot take payment', (await sale(ss, true)).data.code === 'STAFF_FORBIDDEN');
  const open = await sale(ss, false);
  check('server can open an order', open.status === 201);
  const status = (id: string, body: any, session?: string) => call('PUT', `/merchant/orders/${id}/status`, body, S, session ? as(session) : undefined);
  check('cashier cannot cancel', (await status(open.data.order.id, { status: 'cancelled', reason: 'x' }, cs)).data.code === 'STAFF_FORBIDDEN');
  check('manager can cancel', (await status(open.data.order.id, { status: 'cancelled', reason: 'Khách đi' }, ms)).status === 200);
  check('garbage session refused', (await sale('not-a-token', false)).data.code === 'STAFF_SESSION_INVALID');
  check('no session = owner, still allowed', (await sale(null, true)).status === 201);

  const bShopStaff = (await call('POST', `/merchant/shops/${b.shopId}/staff`, { name: 'B', role: 'manager', pin: '4444' }, b.token)).data.staff;
  const bs = (await call('POST', `/merchant/shops/${b.shopId}/staff/${bShopStaff.id}/login`, { pin: '4444' }, b.token)).data.session;
  check('session from another shop refused here', (await sale(bs, false)).data.code === 'STAFF_SESSION_INVALID');

  console.log('\nRevocation and owner-only screens');
  check('a till session cannot add staff', (await call('POST', `${base}/staff`, { name: 'X', role: 'manager', pin: '5555' }, S, as(ms))).data.code === 'STAFF_FORBIDDEN');
  check('a till session cannot read the audit log', (await call('GET', `${base}/audit`, undefined, S, as(ms))).data.code === 'STAFF_FORBIDDEN');
  await new Promise(r => setTimeout(r, 1100)); // sessions carry whole-second timestamps
  await call('PATCH', `${base}/staff/${cashier.id}`, { pin: '7777' }, S);
  check('changing the PIN ends old sessions', (await sale(cs, true)).data.code === 'STAFF_SESSION_INVALID');
  await call('PATCH', `${base}/staff/${manager.id}`, { active: false }, S);
  check('deactivating ends sessions', (await sale(ms, true)).data.code === 'STAFF_SESSION_INVALID');
  check('deactivated staff cannot sign in', (await login(manager.id, '3333')).status === 404);

  console.log('\nAudit log');
  const log = (await call('GET', `${base}/audit`, undefined, S)).data.entries as any[];
  const actions = log.map(e => e.action);
  check('staff changes logged', actions.filter(x => x === 'staff.create').length === 3 && actions.includes('staff.update_pin') && actions.includes('staff.update'));
  check('lockout logged', actions.includes('staff.pin_locked'));
  const paidEntry = log.find(e => e.action === 'order.paid' && e.entity_id === cashierSale.data.order.id);
  check('payment logged with the cashier', paidEntry?.staff_name === 'Thu Ngân');
  const cancelEntry = log.find(e => e.action === 'order.cancelled');
  check('cancel logged with manager and reason', cancelEntry?.staff_name === 'Quản Lý' && cancelEntry?.reason === 'Khách đi');
  check('no PIN hash in the log', !JSON.stringify(log).includes('pin_hash'));
  check('other shop cannot read this log', [403, 404].includes((await call('GET', `${base}/audit`, undefined, b.token)).status));
});
