/**
 * "Bạn còn tới không?" — the shop asking one waiting guest.
 *
 * The rule has three halves and all three are refused server-side, not merely hidden in
 * the shop app: before the agreed time there is nothing to ask; after the table stops
 * being held there is nothing left to ask ABOUT; and each booking may be asked once.
 *
 * The window follows `holdExpiresAtMin` — the shop's own grace setting, shortened at
 * peak hours — NOT a fixed thirty minutes. A shop on the default 20-minute grace would
 * otherwise have the button lit for ten minutes after the sweeper had already put the
 * table back on the floor.
 *
 * The shops' clock is pinned to mid-day through SHOP_TIMEZONE, so every case below is
 * reachable whatever hour this suite is run at.
 *
 *   npm run test:nudge
 */
import { publishTestFloorPlan } from './lib/testFloorPlan';
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PORT = 3992;
const BASE = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-nudge-'));
const DB_FILE = path.join(dataDir, 'database.json');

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

/** Put the shops' clock at 13:00 whatever time this runs. Etc/GMT has its sign inverted. */
function middayTimezone(): string {
  const utcHour = new Date().getUTCHours();
  let offset = 13 - utcHour;
  if (offset > 14) offset -= 24;
  if (offset < -11) offset += 24;
  return offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
const SHOP_TZ = middayTimezone();

function shopNow(): { today: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHOP_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const get = (t: string) => parts.find(p => p.type === t)?.value || '00';
  return {
    today: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute'))
  };
}
const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

async function startServer(extraEnv: Record<string, string> = {}): Promise<ChildProcess> {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: dataDir,
      JWT_SECRET: 'nudge-secret',
      NODE_ENV: 'test',
      SHOP_TIMEZONE: SHOP_TZ,
      IP_LOOKUP: 'off',
      // Off, so a booking parked in the past stays `confirmed` for the "too late" case
      // instead of being swept to no_show before the request lands.
      NO_SHOW_SWEEP_INTERVAL_MS: '86400000',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (r.ok) return server;
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('server did not start');
}

async function stopServer(server: ChildProcess) {
  server.kill();
  await new Promise(r => setTimeout(r, 2500));
}

async function main() {
  let server: ChildProcess | null = null;
  console.log(`\n(giờ quán: ${SHOP_TZ})`);
  try {
    server = await startServer();

    const cust = await call('POST', '/customer/auth/register', { name: 'Khách Chờ', phone: '0906000001', password: 'secret1' });
    check('customer registers', cust.status === 201, cust.data);
    const custToken = cust.data.token;

    const shopReg = await call('POST', '/shop/auth/register', {
      owner_name: 'Chủ Chờ', phone: '0906000002', email: 'nudge@shop.vn', password: 'shoppass1',
      shop: { name: 'Quán Chờ Khách', address: '5 Lê Lợi' }
    });
    check('shop registers', shopReg.status === 201, shopReg.data);
    const shopId = shopReg.data.shop.id;
    const shopToken = shopReg.data.token;
    await publishTestFloorPlan(call, shopId, shopToken);
    // A new shop gets its own zone from its location, which beats SHOP_TIMEZONE: pin it too.
    await call('PUT', `/merchant/shops/${shopId}`, { timezone: SHOP_TZ }, shopToken);

    // A second shop, to prove one shop cannot reach another's bookings.
    const other = await call('POST', '/shop/auth/register', {
      owner_name: 'Chủ Khác', phone: '0906000003', email: 'other@shop.vn', password: 'shoppass1',
      shop: { name: 'Quán Khác', address: '6 Lê Lợi' }
    });
    const otherToken = other.data.token;

    // Five bookings, all legal when created; phase 2 moves them on disk.
    const ids: Record<string, string> = {};
    const plan: [string, string][] = [
      ['pending', 't1'], ['early', 't2'], ['inWindow', 't3'], ['late', 't4'], ['once', 't5'], ['tooLate', 't6']
    ];
    for (const [key, table] of plan) {
      const made = await call('POST', '/bookings',
        { shop_id: shopId, date: isoInDays(2), time: '12:00', guests: 2, table_id: table }, custToken);
      ids[key] = made.data.booking.id;
      // `pending` stays unconfirmed on purpose.
      if (key !== 'pending') {
        await call('PUT', `/merchant/bookings/${ids[key]}/status`, { status: 'confirmed' }, shopToken);
      }
    }
    check('six bookings exist', Object.keys(ids).length === 6, ids);

    const beforeAnything = await call('POST', `/merchant/bookings/${ids.inWindow}/nudge`, {}, shopToken);
    check('a booking on a future date cannot be asked about yet',
      beforeAnything.status === 409 && beforeAnything.data.code === 'NUDGE_TOO_EARLY', beforeAnything.data);

    await stopServer(server);
    server = null;

    console.log('\nMoving the bookings around the shops’ clock');
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    const clock = shopNow();
    const at = (id: string, offsetMin: number) => {
      const b = db.bookings.find((x: any) => x.id === id);
      b.date = clock.today;
      b.time = hhmm(clock.minutes + offsetMin);
    };
    at(ids.pending, -5);     // past its time, but never confirmed
    at(ids.early, +90);      // today, not due yet
    at(ids.inWindow, -5);    // five minutes in
    at(ids.late, -30);       // thirty minutes in
    at(ids.once, -5);        // inside the window, for the one-per-booking case
    at(ids.tooLate, -20);    // twenty minutes in, never asked about — for the short grace

    // The grace starts at its maximum so NOTHING here is past its hold when the server
    // boots — the sweeper runs one pass on startup, and a booking it sweeps to `no_show`
    // would come back NUDGE_NOT_CONFIRMED and tell us nothing about the window. The
    // grace is shortened later, through the API, with no further sweep in between.
    const shop = db.shops.find((x: any) => x.id === shopId);
    shop.bookingSettings = { ...(shop.bookingSettings || {}), noShowGraceMin: 45 };
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

    server = await startServer();

    console.log('\nThe window');
    const early = await call('POST', `/merchant/bookings/${ids.early}/nudge`, {}, shopToken);
    check('before the agreed time: refused as too early',
      early.status === 409 && early.data.code === 'NUDGE_TOO_EARLY', early.data);


    const pending = await call('POST', `/merchant/bookings/${ids.pending}/nudge`, {}, shopToken);
    check('an unconfirmed request cannot be asked about',
      pending.status === 409 && pending.data.code === 'NUDGE_NOT_CONFIRMED', pending.data);

    const ok = await call('POST', `/merchant/bookings/${ids.inWindow}/nudge`, {}, shopToken);
    check('inside the window: the question goes out', ok.status === 200, ok.data);
    check('and the booking records that it was asked', !!ok.data.booking?.nudged_at, ok.data.booking);
    check('asking does NOT change the booking status',
      ok.data.booking?.status === 'confirmed', ok.data.booking?.status);

    console.log('\nWhat the guest gets');
    const notes = await call('GET', '/me/notifications', undefined, custToken);
    const asked = (notes.data.notifications || []).find((n: any) => /đang chờ bạn/i.test(n.title));
    check('the guest is told the shop is waiting', !!asked,
      (notes.data.notifications || []).map((n: any) => n.title));
    // Every notification now carries an `event` — it is the key notificationText.ts renders
    // the message from, in the reader's language. So "not the full-screen reminder" is no
    // longer "no event at all": it is specifically not one of the two the call screen opens on
    // (BookingReminderCall.tsx:95).
    check('it is an ordinary unread note, not the full-screen reminder',
      !!asked && asked.is_read === false
        && asked.event !== 'booking_reminder' && asked.event !== 'booking_due', asked);

    console.log('\nOnce per booking, and only your own');
    const twice = await call('POST', `/merchant/bookings/${ids.inWindow}/nudge`, {}, shopToken);
    check('the same booking cannot be asked about twice',
      twice.status === 409 && twice.data.code === 'NUDGE_ALREADY_SENT', twice.data);

    const notesAfter = await call('GET', '/me/notifications', undefined, custToken);
    const askedCount = (notesAfter.data.notifications || []).filter((n: any) => /đang chờ bạn/i.test(n.title)).length;
    check('so the guest got exactly one of them', askedCount === 1, askedCount);

    const stranger = await call('POST', `/merchant/bookings/${ids.once}/nudge`, {}, otherToken);
    check('another shop cannot ask about this shop’s booking',
      stranger.status === 404 && stranger.data.code === 'BOOKING_NOT_FOUND', stranger.data);

    const asCustomer = await call('POST', `/merchant/bookings/${ids.once}/nudge`, {}, custToken);
    check('a customer account cannot use the shop route',
      asCustomer.status === 403 || asCustomer.status === 401, asCustomer.status);

    const anon = await call('POST', `/merchant/bookings/${ids.once}/nudge`, {});
    check('and neither can a stranger with no session',
      anon.status === 401, anon.status);

    const untouched = await call('GET', '/me/bookings', undefined, custToken);
    check('every refusal left its booking alone',
      (untouched.data.bookings || []).filter((b: any) => b.nudged_at).length === 1,
      (untouched.data.bookings || []).map((b: any) => `${b.id}:${b.nudged_at || '-'}`));

    console.log('\nThe window follows the shop’s own grace setting, not a fixed 30 minutes');
    // `late` sits 30 minutes in. With a 45-minute grace the table is still held, so the
    // shop may still ask.
    const stillHeld = await call('POST', `/merchant/bookings/${ids.late}/nudge`, {}, shopToken);
    check('30 minutes in, with a 45-minute grace: still allowed', stillHeld.status === 200, stillHeld.data);

    // Same booking, same minute, shorter grace: now the table has gone back to the floor.
    // Nothing else changed — only the shop's own setting — and the answer flips.
    const shortened = await call('PUT', `/merchant/shops/${shopId}`,
      { bookingSettings: { autoConfirm: false, slotDurationMin: 90, acceptingBookings: true, noShowGraceMin: 10 } }, shopToken);
    check('the shop shortens its grace to 10 minutes',
      shortened.status === 200 && shortened.data.shop?.bookingSettings?.noShowGraceMin === 10,
      shortened.data.shop?.bookingSettings);

    const nowTooLate = await call('POST', `/merchant/bookings/${ids.once}/nudge`, {}, shopToken);
    check('a booking 5 minutes in is fine either way', nowTooLate.status === 200, nowTooLate.data);

    // Never asked about, so the window — not the one-per-booking rule — is what answers.
    // Twenty minutes in: past a 10-minute grace, but INSIDE a fixed 30-minute window, so
    // this is precisely the case a fixed window would wave through while the table was
    // already back on the floor.
    const nope = await call('POST', `/merchant/bookings/${ids.tooLate}/nudge`, {}, shopToken);
    check('20 minutes in, with a 10-minute grace: refused as too late',
      nope.status === 409 && nope.data.code === 'NUDGE_TOO_LATE', nope.data);

    const afterShorten = await call('POST', `/merchant/bookings/${ids.pending}/nudge`, {}, shopToken);
    check('and the unconfirmed one is still refused for being unconfirmed',
      afterShorten.status === 409 && afterShorten.data.code === 'NUDGE_NOT_CONFIRMED', afterShorten.data);
  } catch (err) {
    failed++;
    console.error(err);
  } finally {
    if (server) await stopServer(server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  console.log(`\nnudge: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
