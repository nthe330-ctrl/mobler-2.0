/**
 * Admin API end-to-end check.   npm run test:admin
 *
 * Pins down: only an admin account reaches /api/admin (customer, shop and a shop account
 * carrying the admin role all get 403); no response or audit entry carries a password or a
 * hash; lock / unlock / edit / reset / credit actions each leave an audit entry with actor,
 * time, reason and before/after; a locked account cannot sign in and its live token stops
 * working; a reset link works once and expires after 30 minutes and ends old sessions; shop
 * suspension blocks booking; booking history is in time order; viewing a customer's history
 * is logged; credit correction is super_admin-only, from a fixed reason list, once per
 * booking, rate-limited, clamped; and the v10 migration splits an admin that owned shops.
 */
import fs from 'fs';
import { publishTestFloorPlan } from './lib/testFloorPlan';
import os from 'os';
import path from 'path';
import type { Server } from 'http';

const PORT = 3992;
const BASE = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-admin-'));
process.env.DATA_DIR = dataDir;
process.env.JWT_SECRET = 'admin-e2e';
process.env.NODE_ENV = 'test';
process.env.LOCALITY_WORKER_ENABLED = 'false';
process.env.ADMIN_CREDIT_CORRECTIONS_PER_DAY = '2';

const express = (await import('express')).default;
const { registerCoreRoutes } = await import('../server/coreRoutes');
const { registerLocalityRoutes } = await import('../server/locality/routes');
const { registerAdminRoutes, setResetDeliverer } = await import('../server/adminRoutes');
const { db, migrateDatabase } = await import('../server/db');
const { hashPassword, generateToken } = await import('../server/auth');

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}
const bodies: string[] = [];
async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  bodies.push(text);
  let data: any = {};
  try { data = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, data };
}
const isoInDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

const app = express();
app.use(express.json());
registerCoreRoutes(app);
registerLocalityRoutes(app);
registerAdminRoutes(app);
const server: Server = await new Promise(r => { const x = app.listen(PORT, () => r(x)); });

try {
  console.log('\nAccess');
  // Seeded admin (0999999999 / 123456) is an `admin` account with super_admin in a fresh DB.
  const login = await call('POST', '/admin/auth/login', { identifier: '0999999999', password: '123456' });
  const A = login.data.token;
  check('admin signs in', login.status === 200 && !!A && login.data.user?.account_type === 'admin', login.data);
  const cust = await call('POST', '/customer/auth/register', { name: 'Khách A', phone: '0906000001', email: 'a@x.vn', password: 'secret1' });
  const CT = cust.data.token, custId = cust.data.user.id;
  const shop = await call('POST', '/shop/auth/register', { owner_name: 'Chủ', phone: '0906000091', email: 'ad@shop.vn', password: 'shoppass', shop: { name: 'Quán Admin', address: '1 Lê Lợi, Quận 1, TP.HCM' } });
  const ST = shop.data.token, shopId = shop.data.shop.id, ownerId = shop.data.user.id;
  await publishTestFloorPlan(call, shopId, ST);
  check('customer token → 403 on admin API', (await call('GET', '/admin/users', undefined, CT)).status === 403);
  check('shop token → 403 on admin API', (await call('GET', '/admin/users', undefined, ST)).status === 403);
  // A shop account that still carries the admin role (the pre-v10 shape) is not an admin.
  db.updateUser(ownerId, { roles: ['shop_owner', 'admin'] as any });
  check('shop account with admin role → 403', (await call('GET', '/admin/users', undefined, generateToken(db.findUserById(ownerId)!))).status === 403);
  db.updateUser(ownerId, { roles: ['shop_owner'] as any });
  check('shop owner cannot sign in to admin', (await call('POST', '/admin/auth/login', { identifier: '0906000091', password: 'shoppass' })).status === 401);
  check('no token → 401', (await call('GET', '/admin/users')).status === 401);
  check('admin token cannot use the shop API', (await call('GET', `/merchant/shops/${shopId}/bookings`, undefined, A)).status === 403);

  console.log('\nLists and privacy');
  const list = await call('GET', '/admin/users?type=customer&q=0906000001', undefined, A);
  check('search by phone finds the customer', list.data.items?.some((u: any) => u.id === custId), list.data);
  check('list rows carry no phone or email', list.data.items?.every((u: any) => !('phone' in u) && !('email' in u)));
  check('pagination fields', list.data.page === 1 && typeof list.data.total === 'number');
  const shops = await call('GET', '/admin/shops?q=Quán Admin', undefined, A);
  check('shop list search', shops.data.items?.some((s: any) => s.id === shopId));

  console.log('\nLock / unlock');
  check('lock without reason refused', (await call('POST', `/admin/users/${custId}/disable`, {}, A)).status === 400);
  check('lock', (await call('POST', `/admin/users/${custId}/disable`, { reason: 'Gian lận' }, A)).status === 200);
  check('locked: live token refused', (await call('GET', '/auth/me', undefined, CT)).data.code === 'ACCOUNT_DISABLED');
  check('locked: cannot sign in', (await call('POST', '/customer/auth/login', { identifier: '0906000001', password: 'secret1' })).data.code === 'ACCOUNT_DISABLED');
  check('locked: wrong password still says wrong password', (await call('POST', '/customer/auth/login', { identifier: '0906000001', password: 'nope00' })).status === 401);
  check('filter status=disabled', (await call('GET', '/admin/users?status=disabled', undefined, A)).data.items?.some((u: any) => u.id === custId));
  check('unlock', (await call('POST', `/admin/users/${custId}/enable`, { reason: 'Đã xác minh' }, A)).status === 200);
  check('unlocked: token works again', (await call('GET', '/auth/me', undefined, CT)).status === 200);

  console.log('\nEdit');
  check('edit name + email', (await call('PATCH', `/admin/users/${custId}`, { name: 'Khách A2', email: 'a2@x.vn', reason: 'Khách yêu cầu' }, A)).status === 200);
  await call('POST', '/customer/auth/register', { name: 'Khách B', phone: '0906000002', password: 'secret1' });
  check('duplicate phone within customers refused', (await call('PATCH', `/admin/users/${custId}`, { phone: '0906000002' }, A)).status === 409);

  console.log('\nPassword reset');
  check('no channel configured → 503, no link created', (await call('POST', `/admin/users/${custId}/password-reset`, {}, A)).data.code === 'RESET_CHANNEL_UNCONFIGURED' && !(db.getRawDb().password_resets || []).length);
  let sentLink = '';
  setResetDeliverer((_u, link) => { sentLink = link; return 'email'; });
  const issued = await call('POST', `/admin/users/${custId}/password-reset`, {}, A);
  check('link sent to the holder, not returned to the admin', issued.status === 200 && !!sentLink && !JSON.stringify(issued.data).includes('token'), issued.data);
  check('link expires 30 minutes after issue', Math.abs(Date.parse(issued.data.expires_at) - Date.now() - 30 * 60_000) < 60_000, issued.data.expires_at);
  const token = new URL(sentLink).searchParams.get('token')!;
  check('only the token hash is stored', !JSON.stringify(db.getRawDb().password_resets).includes(token));
  await new Promise(r => setTimeout(r, 1100)); // so the old token's iat is strictly earlier
  check('reset with the link', (await call('POST', '/auth/password-reset', { token, password: 'newpass1' })).status === 200);
  check('the link works only once', (await call('POST', '/auth/password-reset', { token, password: 'another1' })).data.code === 'RESET_TOKEN_INVALID');
  check('old session ends after reset', (await call('GET', '/auth/me', undefined, CT)).status === 401);
  const np = await call('POST', '/customer/auth/login', { identifier: '0906000001', password: 'newpass1' });
  check('new password signs in', np.status === 200, np);
  await call('POST', `/admin/users/${custId}/password-reset`, {}, A);
  const t2 = new URL(sentLink).searchParams.get('token')!;
  const entry = db.getRawDb().password_resets!.at(-1)!;
  entry.expires_at = new Date(Date.now() - 1000).toISOString();
  check('expired after 30 minutes', (await call('POST', '/auth/password-reset', { token: t2, password: 'newpass2' })).data.code === 'RESET_TOKEN_INVALID');

  console.log('\nShop suspension and booking history');
  const CT2 = (await call('POST', '/customer/auth/login', { identifier: '0906000001', password: 'newpass1' })).data.token;
  const b1 = (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(3), time: '10:00', guests: 2 }, CT2)).data.booking.id;
  const b0 = (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(2), time: '18:00', guests: 2 }, CT2)).data.booking.id;
  await call('PUT', `/merchant/bookings/${b0}/status`, { status: 'confirmed' }, ST);
  await call('PUT', `/merchant/bookings/${b0}/status`, { status: 'no_show' }, ST);
  check('suspend without reason refused', (await call('POST', `/admin/shops/${shopId}/suspend`, {}, A)).status === 400);
  check('suspend', (await call('POST', `/admin/shops/${shopId}/suspend`, { reason: 'Vi phạm' }, A)).status === 200);
  check('suspended shop refuses bookings', (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(5), time: '10:00', guests: 2 }, CT2)).status === 404);
  check('reopen', (await call('POST', `/admin/shops/${shopId}/reopen`, {}, A)).status === 200 && db.getShopById(shopId)!.isPartner === true);
  const hist = await call('GET', `/admin/shops/${shopId}/bookings`, undefined, A);
  check('shop history in time order with status_history', hist.data.items?.[0]?.id === b0 && hist.data.items?.[1]?.id === b1 && hist.data.items[0].status_history.length >= 2, hist.data.items?.map((b: any) => b.id));
  check('shop history filter by status', (await call('GET', `/admin/shops/${shopId}/bookings?status=no_show`, undefined, A)).data.items?.length === 1);
  const beforeViews = (db.getRawDb().admin_audit || []).filter(e => e.action === 'view_customer_history').length;
  const detail = await call('GET', `/admin/users/${custId}`, undefined, A);
  check('customer detail shows phone, credit and per-booking delta', detail.data.user?.phone === '0906000001' && detail.data.credit?.score === 75 && detail.data.bookings?.find((b: any) => b.id === b0)?.credit_delta === -25, detail.data);
  check('customer bookings newest first', detail.data.bookings?.[0]?.id === b1);
  check('viewing a customer history is logged', (db.getRawDb().admin_audit || []).filter(e => e.action === 'view_customer_history').length === beforeViews + 1);

  console.log('\nCredit correction (2a)');
  const plainAdminId = 'usr-admin-plain';
  db.getRawDb().users.push({ ...db.findUserById('usr-admin-1')!, id: plainAdminId, phone: '0999999998', email: 'p@mobler.vn', roles: ['admin'] as any, password_hash: await hashPassword('plainpass') });
  const P = (await call('POST', '/admin/auth/login', { identifier: '0999999998', password: 'plainpass' })).data.token;
  check('plain admin cannot correct', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: b0, reason_code: 'SYSTEM_ERROR' }, P)).status === 403);
  check('free-text reason refused', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: b0, reason_code: 'vì tôi thích' }, A)).status === 400);
  check('OTHER without description refused', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: b0, reason_code: 'OTHER' }, A)).status === 400);
  check('booking of another customer refused', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: 'BK-NOPE', reason_code: 'SYSTEM_ERROR' }, A)).status === 404);
  const corr = await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: b0, reason_code: 'SHOP_WRONG_CONFIRM' }, A);
  check('correction restores exactly the −25 (clamped at 100)', corr.status === 200 && corr.data.score === 100, corr.data);
  check('once per booking', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: b0, reason_code: 'SYSTEM_ERROR' }, A)).data.code === 'NOTHING_TO_REVERT');
  check('booking with no penalty: nothing to revert', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: b1, reason_code: 'SYSTEM_ERROR' }, A)).data.code === 'NOTHING_TO_REVERT');
  check('shop undo after admin correction does not refund twice', (await call('PUT', `/merchant/bookings/${b0}/status`, { status: 'confirmed' }, ST)).status === 200 && (db.findUserById(custId) as any).credit.score === 100);
  const inbox = await call('GET', '/me/notifications', undefined, CT2);
  const note = (inbox.data.notifications || []).find((n: any) => n.title === 'Ghi nhận đơn đặt bàn đã được điều chỉnh');
  check('customer told, without a score or the admin name', !!note && !/điểm|\d{2,3}\b|Mobler System Admin/.test(note.message.replace(b0, '')), note);
  // rate limit: 2 per day in this run (one used). Make two more penalties and try.
  const mk = async () => {
    const id = (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(10 + Math.floor(Math.random() * 50)), time: '11:00', guests: 2 }, CT2)).data.booking.id;
    await call('PUT', `/merchant/bookings/${id}/status`, { status: 'confirmed' }, ST);
    await call('PUT', `/merchant/bookings/${id}/status`, { status: 'no_show' }, ST);
    return id;
  };
  const x1 = await mk(), x2 = await mk();
  check('second correction today allowed', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: x1, reason_code: 'OTHER', description: 'Máy quét hỏng' }, A)).status === 200);
  check('third correction today refused (N=2)', (await call('POST', `/admin/users/${custId}/credit-correction`, { booking_id: x2, reason_code: 'SYSTEM_ERROR' }, A)).data.code === 'CORRECTION_LIMIT');

  console.log('\nCredit unlock');
  check('unlock without lock → 409', (await call('POST', `/admin/users/${custId}/credit-unlock`, { reason: 'x' }, A)).status === 409);
  const c = (db.findUserById(custId) as any).credit;
  db.updateUser(custId, { credit: { ...c, locked_until: new Date(Date.now() + 86_400_000).toISOString() } } as any);
  check('unlock without reason refused', (await call('POST', `/admin/users/${custId}/credit-unlock`, {}, A)).status === 400);
  check('unlock with reason; score untouched', (await call('POST', `/admin/users/${custId}/credit-unlock`, { reason: 'Khiếu nại hợp lệ' }, A)).status === 200 && !(db.findUserById(custId) as any).credit.locked_until && (db.findUserById(custId) as any).credit.score === c.score);

  console.log('\nAudit log');
  const log = (await call('GET', `/admin/audit?target_id=${custId}&page_size=100`, undefined, A)).data.items as any[];
  const by = (a: string) => log.find(e => e.action === a);
  for (const a of ['disable_account', 'enable_account', 'edit_account', 'password_reset_requested', 'credit_correction', 'credit_unlock']) {
    const e = by(a);
    check(`audit ${a}: actor, time${a === 'enable_account' || a === 'password_reset_requested' ? '' : ', reason'}`, e && e.admin_id === 'usr-admin-1' && e.at && (a === 'enable_account' || a === 'password_reset_requested' || e.reason), e);
  }
  check('edit audit has before/after', by('edit_account')?.before?.name === 'Khách A' && by('edit_account')?.after?.name === 'Khách A2');
  check('correction audit has booking, score before/after', by('credit_correction') && by('credit_correction').before.score != null && by('credit_correction').after.score != null);
  check('suspend audit', (await call('GET', `/admin/audit?target_id=${shopId}`, undefined, A)).data.items?.some((e: any) => e.action === 'suspend_shop' && e.reason === 'Vi phạm'));

  console.log('\nNo password leaks');
  const all = bodies.join('\n') + JSON.stringify(db.getRawDb().admin_audit);
  check('no response or audit entry contains a password or hash', !/password_hash|\$2[aby]\$|secret1|newpass1|shoppass|plainpass/.test(all));

  console.log('\nMigration v10');
  const m = migrateDatabase({ schema_version: 9, users: [
    { id: 'a1', account_type: 'shop', roles: ['admin', 'shop_owner'], owned_shops: ['s1'], phone: '1', email: 'x', password_hash: 'h' },
    { id: 'a2', account_type: 'shop', roles: ['admin'], owned_shops: [], phone: '2', email: 'y', password_hash: 'h' },
    { id: 'c1', account_type: 'customer', roles: ['customer'], points: 42, achievements: { unlocked: { m1: 'x' } }, badges: ['b'] }
  ], shops: [], bookings: [] }).db as any;
  const byId = (id: string) => m.users.find((u: any) => u.id === id);
  check('admin owning shops is split: shop account keeps its shops', byId('a1').account_type === 'shop' && !byId('a1').roles.includes('admin') && byId('a1').owned_shops[0] === 's1');
  check('…and an admin account keeps the sign-in', byId('a1-admin')?.account_type === 'admin' && byId('a1-admin').password_hash === 'h' && !byId('a1-admin').owned_shops.length);
  check('admin with no shops becomes an admin account in place', byId('a2').account_type === 'admin');
  check('migration no longer wipes customer progress', byId('c1').points === 42 && byId('c1').badges.length === 1 && byId('c1').achievements.unlocked.m1 === 'x');
} catch (e) {
  failed++;
  console.error(e);
} finally {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
