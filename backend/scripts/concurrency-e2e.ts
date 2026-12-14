/**
 * Many guests, one shop, the same moment. Ten separate customer accounts fire their
 * bookings in parallel and the suite checks what a shop owner would lose sleep over:
 * two guests holding the same table, an order lost or attached to the wrong booking,
 * two bookings or orders sharing an id, and a confirmed booking that changed someone else's.
 *
 *   npm run test:concurrency
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { publishTestFloorPlan } from './lib/testFloorPlan';

const PORT = 3988;
const BASE = `http://127.0.0.1:${PORT}/api`;
const GUESTS = 10;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-conc-'));

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}
async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
}
const isoInDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const dupes = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
const ACTIVE = new Set(['pending', 'confirmed', 'arrived']);

async function main() {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, JWT_SECRET: 'conc-secret', NODE_ENV: 'test', IP_LOOKUP: 'off' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  server.stdout.on('data', d => (log += d));
  server.stderr.on('data', d => (log += d));
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 200));
    }

    console.log(`\nSetup: one shop, ${GUESTS} separate customer accounts`);
    const shopReg = await call('POST', '/shop/auth/register', {
      owner_name: 'Chủ Quán', phone: '0908880001', email: 'conc@test.vn', password: 'shoppass',
      shop: { name: 'Quán Đông Khách', address: '1 Lê Lợi, Q1', openingHours: '07:00 - 22:00' }
    });
    const shopId = shopReg.data.shop?.id;
    const shopToken = shopReg.data.token;
    check('the shop registers', shopReg.status === 201 && shopId, shopReg.data);

    /* Since the floor-plan editor shipped, a shop starts with no tables and bookings
       switched off, so it has to publish a plan before any of this is possible. */
    await publishTestFloorPlan(call, shopId, shopToken);
    const guests: { name: string; token: string }[] = [];
    for (let i = 0; i < GUESTS; i++) {
      const r = await call('POST', '/customer/auth/register', { name: `Khách ${i + 1}`, phone: `0908881${String(i).padStart(3, '0')}`, password: 'secret1' });
      guests.push({ name: `Khách ${i + 1}`, token: r.data.token });
    }
    check(`all ${GUESTS} customer accounts exist`, guests.every(g => g.token), guests.filter(g => !g.token).map(g => g.name));
    const tables = (await call('GET', `/shops/${shopId}/availability?date=${isoInDays(3)}`)).data.tables || [];
    check('the shop has a floor plan', tables.length > 0, tables.length);

    // ------------------------------------------------------------------------------------
    console.log(`\n1. ${GUESTS} guests grab the SAME table at the SAME time, all at once`);
    const d1 = isoInDays(3);
    const same = await Promise.all(guests.map(g => call('POST', '/bookings',
      { shop_id: shopId, date: d1, time: '10:00', guests: 2, table_id: 't1' }, g.token)));
    const won = same.filter(r => r.status === 201);
    const lost = same.filter(r => r.status === 409);
    check('exactly one guest gets the table', won.length === 1, same.map(r => r.status));
    check('every other guest is told it is taken (409), none crash', lost.length === GUESTS - 1 && same.every(r => r.status < 500),
      same.map(r => `${r.status}:${r.data?.code}`));
    const onT1 = (await call('GET', `/merchant/shops/${shopId}/bookings?date=${d1}`, undefined, shopToken)).data.bookings
      .filter((b: any) => b.table_id === 't1' && b.time === '10:00' && ACTIVE.has(b.status));
    check('the shop sees one booking on that table, not several', onT1.length === 1, onT1.map((b: any) => b.user_name));

    // ------------------------------------------------------------------------------------
    console.log(`\n2. ${GUESTS} guests at the same time with no table chosen (the shop assigns one)`);
    const d2 = isoInDays(4);
    const auto = await Promise.all(guests.map(g => call('POST', '/bookings',
      { shop_id: shopId, date: d2, time: '15:00', guests: 2 }, g.token)));
    const seated = auto.filter(r => r.status === 201).map(r => r.data.booking);
    const full = auto.filter(r => r.status === 409 && r.data?.code === 'FULLY_BOOKED');
    // Availability now reports a seat RANGE per table, not a single `seats` count.
    const usable = tables.filter((t: any) => (t.seats_max ?? t.seats ?? 0) >= 2).length;
    check(`as many guests are seated as there are tables (${Math.min(usable, GUESTS)})`, seated.length === Math.min(usable, GUESTS),
      auto.map(r => `${r.status}:${r.data?.code ?? r.data?.booking?.table_id}`));
    check('the rest are told the shop is full', seated.length + full.length === GUESTS, auto.map(r => r.status));
    check('no two seated guests share a table', dupes(seated.map((b: any) => b.table_id)).length === 0, seated.map((b: any) => b.table_id));

    // ------------------------------------------------------------------------------------
    console.log(`\n3. ${GUESTS} guests each pre-order drinks, all at once, different tables`);
    const d3 = isoInDays(5);
    const withOrder = await Promise.all(guests.map((g, i) => call('POST', '/bookings', {
      shop_id: shopId, date: d3, time: `${10 + 6 * Math.floor(i / tables.length)}:00`, guests: 2, table_id: tables[i % tables.length].id,
      order: { items: [{ name: `Món của ${g.name}`, quantity: i + 1, price: 30000, ice: 'Ít đá (30%)', sugar: '70% (Chuẩn)' }], subtotal: 30000 * (i + 1), total: 30000 * (i + 1) }
    }, g.token)));
    check(`all ${GUESTS} bookings with orders succeed`, withOrder.every(r => r.status === 201), withOrder.map(r => `${r.status}:${r.data?.code}`));
    const booked = withOrder.map(r => r.data.booking).filter(Boolean);
    check('every booking id is unique', dupes(booked.map((b: any) => b.id)).length === 0);
    check('every guest got their OWN order back (item and quantity)', booked.every((b: any, i: number) =>
      b.order?.items?.[0]?.name === `Món của ${guests[i].name}` && b.order.items[0].quantity === i + 1 && b.user_name === guests[i].name),
      booked.map((b: any) => `${b.user_name} → ${b.order?.items?.[0]?.name} x${b.order?.items?.[0]?.quantity}`));

    const orders = (await call('GET', `/merchant/shops/${shopId}/orders`, undefined, shopToken)).data.orders || [];
    const these = orders.filter((o: any) => booked.some((b: any) => b.id === o.booking_id));
    check(`the shop has one order per booking (${GUESTS})`, these.length === GUESTS, these.length);
    check('every order id is unique', dupes(orders.map((o: any) => o.id)).length === 0, dupes(orders.map((o: any) => o.id)));
    check('every order code is unique', dupes(orders.map((o: any) => o.order_code)).length === 0, dupes(orders.map((o: any) => o.order_code)));
    check('each order belongs to the guest who placed it', these.every((o: any) =>
      booked.find((b: any) => b.id === o.booking_id)?.user_id === o.user_id && o.items?.[0]?.name === booked.find((b: any) => b.id === o.booking_id)?.order?.items?.[0]?.name));

    // ------------------------------------------------------------------------------------
    console.log('\n4. One guest double-taps "book" five times');
    const d4 = isoInDays(6);
    const taps = await Promise.all(Array.from({ length: 5 }, () => call('POST', '/bookings',
      { shop_id: shopId, date: d4, time: '11:00', guests: 2, table_id: 't2' }, guests[0].token)));
    const ids = new Set(taps.filter(r => r.status < 300).map(r => r.data.booking?.id));
    check('five taps make one booking, not five', ids.size === 1 && taps.every(r => r.status < 300), taps.map(r => `${r.status}:${r.data?.duplicate ?? ''}`));

    // ------------------------------------------------------------------------------------
    console.log('\n5. The shop confirms everything at once, and one order changes status');
    const pendingNow = (await call('GET', `/merchant/shops/${shopId}/bookings`, undefined, shopToken)).data.bookings
      .filter((b: any) => b.status === 'pending');
    const conf = await Promise.all(pendingNow.map((b: any) => call('PUT', `/merchant/bookings/${b.id}/status`, { status: 'confirmed' }, shopToken)));
    check(`all ${pendingNow.length} confirmations succeed`, conf.every(r => r.status === 200), conf.map(r => r.status));
    const after = (await call('GET', `/merchant/shops/${shopId}/bookings`, undefined, shopToken)).data.bookings;
    check('nothing is left pending', after.every((b: any) => b.status !== 'pending'), after.filter((b: any) => b.status === 'pending').length);

    const target = these[3];
    await call('PUT', `/merchant/orders/${target.id}/status`, { status: 'preparing' }, shopToken);
    const ordersAfter = (await call('GET', `/merchant/shops/${shopId}/orders`, undefined, shopToken)).data.orders;
    check('only the chosen order changed status', ordersAfter.filter((o: any) => o.status === 'preparing').map((o: any) => o.id).join() === target.id,
      ordersAfter.filter((o: any) => o.status === 'preparing').map((o: any) => `${o.id} ${o.user_name}`));

    console.log('\n6. Each guest sees only their own bookings');
    const mine = await Promise.all(guests.map(g => call('GET', '/bookings/my', undefined, g.token)));
    check('no guest sees another guest\'s booking', mine.every((r, i) =>
      (r.data.bookings || []).every((b: any) => b.user_name === guests[i].name)), mine.map(r => r.status));
    check('the server logged no crash', !/TypeError|ReferenceError|Unhandled/.test(log), log.slice(-500));
  } catch (err) {
    failed++;
    console.error(err);
    console.error(log.slice(-3000));
  } finally {
    server.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(`\nconcurrency: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main();
