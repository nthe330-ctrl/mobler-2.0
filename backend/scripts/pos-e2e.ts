/**
 * POS (shop till) end-to-end check.   npm run test:pos
 *
 * Pins down: the server prices every line from the shop's own menu (a client-sent price
 * is ignored), size prices are full prices, disabled/unknown items and bad quantities are
 * refused, another shop cannot ring up on this one, a paid sale counts as revenue at once,
 * an open sale only after it is collected, and walk-in sales never appear as customers.
 * Runs against a throwaway data directory.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Server } from 'http';

const PORT = 3994;
const BASE = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-pos-'));
process.env.DATA_DIR = dataDir;
process.env.JWT_SECRET = 'pos-e2e';
process.env.NODE_ENV = 'test';
process.env.LOCALITY_WORKER_ENABLED = 'false';

const express = (await import('express')).default;
const { registerCoreRoutes } = await import('../server/coreRoutes');

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}
async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
}

const app = express();
app.use(express.json());
registerCoreRoutes(app);
const server: Server = await new Promise(r => { const s = app.listen(PORT, () => r(s)); });

try {
  const s1 = await call('POST', '/shop/auth/register', { owner_name: 'Chủ', phone: '0904000091', email: 'pos1@shop.vn', password: 'shoppass', shop: { name: 'Quán POS', address: '12 Lê Lợi, Quận 1, TP.HCM' } });
  const s2 = await call('POST', '/shop/auth/register', { owner_name: 'Chủ 2', phone: '0904000092', email: 'pos2@shop.vn', password: 'shoppass', shop: { name: 'Quán Khác', address: '30 Nguyễn Huệ, Quận 1, TP.HCM' } });
  const S = s1.data.token, S2 = s2.data.token, shopId = s1.data.shop.id;

  await call('PUT', `/merchant/shops/${shopId}/menu`, { items: [
    { id: 'tea', name: 'Trà', price: 30000, isAvailable: true, allowSizeCustomization: true, sizeOptions: [{ sizeCode: 'M', name: 'Vừa', price: 30000 }, { sizeCode: 'L', name: 'Lớn', price: 40000 }] },
    { id: 'cake', name: 'Bánh', price: 25000, isAvailable: true },
    { id: 'off', name: 'Hết', price: 10000, isAvailable: false }
  ] }, S);

  const url = `/merchant/shops/${shopId}/pos-orders`;
  const paid = await call('POST', url, { items: [{ product_id: 'tea', size: 'L', quantity: 2, price: 1 }, { product_id: 'cake', quantity: 1 }], payment_method: 'cash', paid: true }, S);
  check('paid sale created', paid.status === 201, paid.data);
  check('server prices from menu, size = full price', paid.data.order?.total === 2 * 40000 + 25000, paid.data.order);
  check('sale is marked walk-in', paid.data.order?.source === 'walk_in' && paid.data.order?.user_id === '');
  check('paid sale is settled', paid.data.order?.status === 'paid' && paid.data.order?.payment_status === 'paid');

  check('disabled item refused', (await call('POST', url, { items: [{ product_id: 'off', quantity: 1 }] }, S)).status === 400);
  check('unknown item refused', (await call('POST', url, { items: [{ product_id: 'nope', quantity: 1 }] }, S)).status === 400);
  check('bad quantity refused', (await call('POST', url, { items: [{ product_id: 'cake', quantity: 0 }] }, S)).status === 400);
  check('empty sale refused', (await call('POST', url, { items: [] }, S)).status === 400);
  check('other shop forbidden', [403, 404].includes((await call('POST', url, { items: [{ product_id: 'cake', quantity: 1 }] }, S2)).status));
  check('anonymous refused', (await call('POST', url, { items: [{ product_id: 'cake', quantity: 1 }] })).status === 401);

  const open = await call('POST', url, { items: [{ product_id: 'cake', quantity: 2 }] }, S);
  check('open sale stays unpaid', open.data.order?.status === 'pending' && open.data.order?.payment_status === 'pending');
  let a = await call('GET', `/merchant/shops/${shopId}/analytics`, undefined, S);
  check('only the paid sale counts as revenue', a.data.metrics?.totalRevenue === 105000, a.data.metrics);
  await call('PUT', `/merchant/orders/${open.data.order.id}/status`, { status: 'paid' }, S);
  a = await call('GET', `/merchant/shops/${shopId}/analytics`, undefined, S);
  check('collected sale now counts', a.data.metrics?.totalRevenue === 155000, a.data.metrics);
  check('walk-ins are not counted as customers', a.data.metrics?.totalCustomers === 0, a.data.metrics);
  const cust = await call('GET', `/merchant/shops/${shopId}/customers`, undefined, S);
  check('walk-ins absent from customer list', cust.data.customers?.length === 0, cust.data);
  check('walk-ins kept as one aggregate, no points or tier',
    cust.data.walkIn?.orders === 2 && cust.data.walkIn?.totalSpent === 155000 && !('points' in cust.data.walkIn), cust.data.walkIn);
  const ins = (await call('GET', `/merchant/shops/${shopId}/insights`, undefined, S)).data;
  check('statistics count walk-in orders and revenue',
    ins.series.reduce((s: number, d: any) => s + d.walkInOrders, 0) === 2 && ins.series.reduce((s: number, d: any) => s + d.walkInRevenue, 0) === 155000);
  const promo = await call('POST', url, { items: [{ product_id: 'cake', quantity: 1 }], voucher_code: 'ANYCODE', discount: 25000 }, S);
  check('walk-in sale ignores vouchers and discounts', promo.data.order?.discount === 0 && promo.data.order?.total === 25000, promo.data.order);

  // A paid sale is final: no status edit may erase revenue (refunds will be their own record).
  const st = (id: string, body: any) => call('PUT', `/merchant/orders/${id}/status`, body, S);
  const paidId = open.data.order.id;
  check('paid → cancelled refused', (await st(paidId, { status: 'cancelled', reason: 'x' })).status === 409);
  check('paid → pending refused', (await st(paidId, { status: 'pending' })).status === 409);
  const again = await st(paidId, { status: 'paid' });
  check('paying twice is a no-op', again.status === 200 && again.data.unchanged === true);
  a = await call('GET', `/merchant/shops/${shopId}/analytics`, undefined, S);
  check('revenue unchanged after refused edits', a.data.metrics?.totalRevenue === 155000, a.data.metrics);

  const toCancel = await call('POST', url, { items: [{ product_id: 'cake', quantity: 1 }] }, S);
  const cid = toCancel.data.order.id;
  check('cancel without reason refused', (await st(cid, { status: 'cancelled' })).status === 400);
  const cancelled = await st(cid, { status: 'cancelled', reason: 'Khách đổi ý' });
  const h = cancelled.data.order?.status_history?.at(-1);
  check('cancel with reason recorded', cancelled.status === 200 && h?.reason === 'Khách đổi ý' && h?.from === 'pending' && h?.by?.startsWith('shop:'));
  check('other shop cannot change order', [403, 404].includes((await call('PUT', `/merchant/orders/${cid}/status`, { status: 'served' }, S2)).status));

  const orders = (await call('GET', `/merchant/shops/${shopId}/orders`, undefined, S)).data.orders as any[];
  const codes = orders.map(o => o.order_code);
  check('order codes are unique', new Set(codes).size === codes.length && codes.length >= 3, codes);
} catch (e) {
  failed++;
  console.error(e);
} finally {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
