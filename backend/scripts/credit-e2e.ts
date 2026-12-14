/**
 * Credit score v3 end-to-end check.   npm run test:credit
 *
 * One block per acceptance line of the spec: start at 100, the per-event deltas, the
 * sweeper never deducting, shop confirmation −25 and its 24h refund, shop/system faults
 * costing nothing, clamping to [0, 100], thresholds and the 30-day lock, lazy recovery,
 * the CREDIT_SCORE_ENFORCE flag, prepaid bookings untouched, discovery points untouched,
 * and the score never reaching the customer. Runs against a throwaway data directory.
 */
import { publishTestFloorPlan } from './lib/testFloorPlan';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Server } from 'http';

const PORT = 3993;
const BASE = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-credit-'));
process.env.DATA_DIR = dataDir;
process.env.JWT_SECRET = 'credit-e2e';
process.env.NODE_ENV = 'test';
process.env.LOCALITY_WORKER_ENABLED = 'false';
delete process.env.CREDIT_SCORE_ENFORCE;

const express = (await import('express')).default;
const { registerCoreRoutes } = await import('../server/coreRoutes');
const { db, migrateDatabase, SCHEMA_VERSION } = await import('../server/db');
const { clockForShop } = await import('../server/clock');
const { releaseExpiredHolds } = await import('../server/noShow');
const C = await import('../../shared/creditScore');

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
const DAY = 86_400_000;
const isoInDays = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// ---------- pure rules (no server) ----------
console.log('\nPure rules');
const t0 = Date.parse('2026-01-01T00:00:00Z');
const at = (score: number, startMs = t0) => ({ score, period_start: new Date(startMs).toISOString(), locked_until: null });
check('new customer starts at 100', C.initialCredit(t0).score === 100);
check('on time +1, late −2', C.arrivalDelta(0) === 1 && C.arrivalDelta(-10) === 1 && C.arrivalDelta(5) === -2);
check('cancel ≥ 2h before: 0; inside 2h: −1', C.cancelDelta(120) === 0 && C.cancelDelta(119) === -1 && C.cancelDelta(-5) === -1);
check('never above 100', C.applyDelta(at(100), 1, t0).state.score === 100 && C.applyDelta(at(100), 1, t0).applied === 0);
check('never below 0', C.applyDelta(at(10), -25, t0).state.score === 0 && C.applyDelta(at(10), -25, t0).applied === -10);
let s: any = at(100);
for (let i = 0; i < 4; i++) s = C.applyDelta(s, C.CREDIT.NO_SHOW, t0, { resetPeriod: true }).state;
check('4 no-shows: 0 and locked 30 days', s.score === 0 && Date.parse(s.locked_until) === t0 + 30 * DAY, s);
check('from 50: +20 per clean 30 days', C.recover(at(50), t0 + 30 * DAY).state.score === 70);
check('from 75: +10 per clean 30 days', C.recover(at(75), t0 + 30 * DAY).state.score === 85);
check('0 → 20 → 40 → 60 in 3 periods', [1, 2, 3].map(n => C.recover(at(0), t0 + n * 30 * DAY).state.score).join() === '20,40,60');
check('no recovery before 30 days', C.recover(at(50), t0 + 29 * DAY).state.score === 50);
check('periods at 100 bank nothing', C.recover(at(100), t0 + 90 * DAY).state.score === 100 && C.recover(at(100), t0 + 90 * DAY).state.period_start === new Date(t0 + 90 * DAY).toISOString());
check('recovery runs during lock; score kept after lock', C.recover({ ...s, period_start: new Date(t0).toISOString() }, t0 + 31 * DAY).state.score === 20);
const off = { enforce: false, lockScope: 'all' as const }, on = { enforce: true, lockScope: 'all' as const };
check('flag off: a low score never blocks', C.creditBlock(at(10), 'free', t0, off) === null && C.creditBlock(at(0), 'free', t0, off) === null);
check('flag off: a lock still blocks (decided 14/12/2026)', C.creditBlock(s, 'free', t0, off) === 'CREDIT_LOCKED');
check('flag on: > 50 free ok, ≤ 50 free blocked, prepaid ok', C.creditBlock(at(51), 'free', t0, on) === null && C.creditBlock(at(50), 'free', t0, on) === 'CREDIT_FREE_BLOCKED' && C.creditBlock(at(50), 'prepaid', t0, on) === null);
check('flag on: lock blocks all by default', C.creditBlock(s, 'prepaid', t0, on) === 'CREDIT_LOCKED');
check('lock scope "free" lets prepaid through', C.creditBlock(s, 'prepaid', t0, { enforce: true, lockScope: 'free' }) === null);
check('lock expires', C.creditBlock({ ...s, score: 60 }, 'free', t0 + 31 * DAY, on) === null);
check('prepaid / deposit never scored', !C.creditApplies('prepaid') && !C.creditApplies('deposit_light') && C.creditApplies('free'));
const mig = migrateDatabase({ schema_version: 8, users: [{ id: 'u', account_type: 'customer' }, { id: 's', account_type: 'shop' }], shops: [], bookings: [] }).db as any;
check('migration v9: existing customers start at 100, shops untouched', mig.users[0].credit?.score === 100 && !mig.users[1].credit && mig.schema_version === SCHEMA_VERSION);

// ---------- through the server ----------
const app = express();
app.use(express.json());
registerCoreRoutes(app);
const server: Server = await new Promise(r => { const x = app.listen(PORT, () => r(x)); });

try {
  console.log('\nServer');
  const shop = await call('POST', '/shop/auth/register', { owner_name: 'Chủ', phone: '0905000091', email: 'cr@shop.vn', password: 'shoppass', shop: { name: 'Quán Tín Nhiệm', address: '12 Lê Lợi, Quận 1, TP.HCM' } });
  const S = shop.data.token, shopId = shop.data.shop.id;
  await publishTestFloorPlan(call, shopId, S);
  let n = 0;
  const newGuest = async () => {
    n++;
    const r = await call('POST', '/customer/auth/register', { name: `Khách ${n}`, phone: `09050010${String(n).padStart(2, '0')}`, password: 'secret1' });
    return { T: r.data.token as string, id: r.data.user.id as string, me: r.data.user };
  };
  const score = (userId: string) => (db.findUserById(userId) as any)?.credit?.score;
  let day = 1;
  const book = async (T: string, confirm = true) => {
    const r = await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(day++), time: '10:00', guests: 2 }, T);
    if (r.status !== 201) throw new Error('booking failed ' + JSON.stringify(r.data));
    if (confirm) await call('PUT', `/merchant/bookings/${r.data.booking.id}/status`, { status: 'confirmed' }, S);
    return r.data.booking.id as string;
  };
  /** Move a booking onto the shop's clock: `offset` minutes from now (negative = past). */
  const moveTo = (id: string, offset: number) => {
    const c = clockForShop(shopId);
    const [h, m] = c.now.split(':').map(Number);
    // Cross midnight instead of clamping: near 00:00 a clamped "2h ago" was not in the past at all.
    const t = h * 60 + m + offset, days = Math.floor(t / 1440);
    const date = new Date(Date.parse(c.today + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
    db.updateBooking(id, { date, time: hhmm(t - days * 1440) });
  };
  // Each party ends its visit, so the next booking on the same auto-assigned table can be seated (one open party per table).
  const checkIn = async (id: string) => {
    const r = await call('POST', '/merchant/bookings/check-in', { code: `MOBLER-BOOKING:${id}` }, S);
    if (r.status === 200) await call('PUT', `/merchant/bookings/${id}/status`, { status: 'completed' }, S);
    return r;
  };
  const markNoShow = (id: string) => call('PUT', `/merchant/bookings/${id}/status`, { status: 'no_show' }, S);

  const g = await newGuest();
  check('new customer has 100', score(g.id) === 100);
  check('customer never sees the score (/auth/me, register)', !('credit' in g.me) && !('credit' in (await call('GET', '/auth/me', undefined, g.T)).data.user));
  const pointsBefore = db.findUserById(g.id)!.points;

  // on time / late
  let a = await newGuest();
  const b1 = await book(a.T);
  check('arrive before G: +1 (capped at 100)', (await checkIn(b1)).status === 200 && score(a.id) === 100);
  const b2 = await book(a.T); await markNoShow(b2);
  const b3 = await book(a.T); moveTo(b3, -2);
  await checkIn(b3);
  check('late within grace: −2 (shop still checks in)', score(a.id) === 75 - 2, score(a.id));
  const b4 = await book(a.T); moveTo(b4, 1); await checkIn(b4);
  check('on time: +1', score(a.id) === 74, score(a.id));

  // One open party per table: the next booking on that table cannot check in until the visit ends.
  const q = await newGuest();
  const q1 = await book(q.T), q2 = await book(q.T);
  const rawIn = (id: string) => call('POST', '/merchant/bookings/check-in', { code: `MOBLER-BOOKING:${id}` }, S);
  await rawIn(q1);
  const scoreBefore = score(q.id);
  const refusedIn = await rawIn(q2);
  check('same table, visit not ended: next check-in refused (409 TABLE_IN_SESSION)',
    db.getBookingById(q1)?.table_id === db.getBookingById(q2)?.table_id && refusedIn.status === 409 && refusedIn.data.code === 'TABLE_IN_SESSION', refusedIn.data);
  check('…the refused booking stays confirmed and credit does not move', db.getBookingById(q2)?.status === 'confirmed' && score(q.id) === scoreBefore);
  await call('PUT', `/merchant/bookings/${q1}/status`, { status: 'completed' }, S);
  check('…after End visit it checks in', (await rawIn(q2)).status === 200);

  // cancellations
  const c = await newGuest();
  const c1 = await book(c.T);
  await call('PUT', `/bookings/${c1}/cancel`, {}, c.T);
  check('cancel ≥ 2h before: 0', score(c.id) === 100);
  const c2 = await book(c.T); moveTo(c2, 60);
  await call('PUT', `/bookings/${c2}/cancel`, {}, c.T);
  check('cancel inside 2h: −1', score(c.id) === 99, score(c.id));

  // shop / system faults
  const f = await newGuest();
  const f1 = await book(f.T, false); await call('PUT', `/merchant/bookings/${f1}/status`, { status: 'rejected' }, S);
  const f2 = await book(f.T); moveTo(f2, 30); await call('PUT', `/merchant/bookings/${f2}/status`, { status: 'cancelled' }, S);
  check('shop rejects / shop cancels: 0', score(f.id) === 100, score(f.id));

  // sweeper vs shop confirmation, and the 24h refund
  const w = await newGuest();
  const w1 = await book(w.T); moveTo(w1, -120);
  releaseExpiredHolds();
  check('sweeper no-show: no deduction', db.getBookingById(w1)?.status === 'no_show' && score(w.id) === 100);
  const conf = await call('POST', `/merchant/bookings/${w1}/confirm-no-show`, {}, S);
  check('shop confirms sweeper no-show: −25', conf.status === 200 && score(w.id) === 75, conf.data);
  await call('POST', `/merchant/bookings/${w1}/confirm-no-show`, {}, S);
  check('confirming twice deducts once', score(w.id) === 75);
  check('shop-marked no-show cannot be "confirmed" again', (await call('POST', `/merchant/bookings/${b2}/confirm-no-show`, {}, S)).status === 409);
  await call('PUT', `/merchant/bookings/${w1}/status`, { status: 'confirmed' }, S);
  check('undo within 24h: −25 refunded', score(w.id) === 100, score(w.id));
  const w2 = await book(w.T); await markNoShow(w2);
  db.updateBooking(w2, { no_show_at: new Date(Date.now() - 25 * 3600_000).toISOString() });
  check('undo after 24h refused, score kept', (await call('PUT', `/merchant/bookings/${w2}/status`, { status: 'confirmed' }, S)).status === 409 && score(w.id) === 75);

  // thresholds, lock, flag
  const t = await newGuest();
  await markNoShow(await book(t.T));
  check('1 no-show: 75', score(t.id) === 75);
  await markNoShow(await book(t.T));
  check('2 no-shows: 50', score(t.id) === 50);
  check('flag off: 50 may still book', (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(day++), time: '10:00', guests: 2 }, t.T)).status === 201);
  process.env.CREDIT_SCORE_ENFORCE = 'true';
  const blocked = await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(day++), time: '10:00', guests: 2 }, t.T);
  check('flag on: 50 loses free booking', blocked.status === 403 && blocked.data.code === 'CREDIT_FREE_BLOCKED', blocked.data);
  check('the refusal does not state the score', !/\b50\b/.test(JSON.stringify(blocked.data)));
  delete process.env.CREDIT_SCORE_ENFORCE;
  await markNoShow(await book(t.T)); await markNoShow(await book(t.T));
  const locked = (db.findUserById(t.id) as any).credit;
  check('4 no-shows: 0 and locked ~30 days', locked.score === 0 && Math.abs(Date.parse(locked.locked_until) - (Date.now() + 30 * DAY)) < 60_000, locked);
  const lockedOff = await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(day++), time: '10:00', guests: 2 }, t.T);
  check('flag off: locked guest refused anyway (decided 14/12/2026)', lockedOff.status === 403 && lockedOff.data.code === 'CREDIT_LOCKED', lockedOff.data);
  process.env.CREDIT_SCORE_ENFORCE = 'true';
  check('flag on: locked guest refused', (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(day++), time: '10:00', guests: 2 }, t.T)).data.code === 'CREDIT_LOCKED');
  check('flag on: healthy guest unaffected', (await call('POST', '/bookings', { shop_id: shopId, date: isoInDays(day++), time: '10:00', guests: 2 }, g.T)).status === 201);
  delete process.env.CREDIT_SCORE_ENFORCE;

  // lazy recovery, seen by the shop
  const r = await newGuest();
  db.updateUser(r.id, { credit: { score: 50, period_start: new Date(Date.now() - 61 * DAY).toISOString(), locked_until: null, events: [] } } as any);
  const rb = await book(r.T);
  const board = await call('GET', `/merchant/shops/${shopId}/bookings?date=${db.getBookingById(rb)!.date}`, undefined, S);
  check('recovery applied on read: 50 → 70 → 80, shown to shop', board.data.reliability?.[r.id]?.creditScore === 80, board.data.reliability?.[r.id]);

  // prepaid
  const p = await newGuest();
  const p1 = await book(p.T); db.updateBooking(p1, { payment_tier: 'prepaid' });
  await markNoShow(p1);
  const p2 = await book(p.T); db.updateBooking(p2, { payment_tier: 'prepaid' }); moveTo(p2, 60);
  await call('PUT', `/bookings/${p2}/cancel`, {}, p.T);
  check('prepaid booking: no-show and late cancel change nothing', score(p.id) === 100, score(p.id));

  // discovery points untouched by credit-only events
  const gb = await book(g.T); await markNoShow(gb); await call('PUT', `/merchant/bookings/${gb}/status`, { status: 'confirmed' }, S);
  const gc = await book(g.T); moveTo(gc, 30); await call('PUT', `/bookings/${gc}/cancel`, {}, g.T);
  check('discovery points unchanged by no-show, refund, cancel', db.findUserById(g.id)!.points === pointsBefore && score(g.id) === 99);
} catch (e) {
  failed++;
  console.error(e);
} finally {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
