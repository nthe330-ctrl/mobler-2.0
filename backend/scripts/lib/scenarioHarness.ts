/**
 * TEST ONLY. Shared harness for the scenario suites (booking-scenarios-e2e, booking-bkg-e2e):
 * a fixed clock (the global Date is replaced before the server modules load), the real server
 * running in this process, fixture builders, actions and invariant checks.
 * Import this module FIRST in a suite, then call startServer().
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Server } from 'http';

// ---------- fixed clock (must be in place before the server modules load) ----------
const RealDate = Date;
let fakeNow = RealDate.UTC(2027, 2, 10, 6, 0); // D 14:00 in Taipei (UTC+8)
class FakeDate extends RealDate {
  constructor(...args: any[]) {
    if (args.length === 0) super(fakeNow);
    else super(...(args as [number]));
  }
  static now() { return fakeNow; }
}
(globalThis as any).Date = FakeDate;

export const D = '2027-03-10', D1 = '2027-03-11';
/** Set the clock to a Taipei wall time (no DST in Taipei). */
export const setClock = (date: string, hhmm: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  // A different millisecond on every set (never past the minute): ids the server derives from
  // Date.now() (shop ids) would otherwise repeat across scenarios that all start at 14:00.
  fakeNow = RealDate.UTC(y, m - 1, d, h - 8, mi) + (++clockSets % 60_000);
};
let clockSets = 0;

let BASE = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-scenarios-'));
process.env.DATA_DIR = dataDir;
process.env.JWT_SECRET = 'scenarios-e2e';
process.env.NODE_ENV = 'test';
process.env.LOCALITY_WORKER_ENABLED = 'false';

const express = (await import('express')).default;
const { registerCoreRoutes } = await import('../../server/coreRoutes');
const { db } = await import('../../server/db');
const { releaseExpiredHolds, expirePendingRequests } = await import('../../server/noShow');
const { bookingQrPayload } = await import('../../../shared/booking');

export { db };
let server: Server | null = null;
export async function startServer(port: number) {
  BASE = `http://127.0.0.1:${port}/api`;
  const app = express();
  app.set('trust proxy', true); // test harness only: lets each registration come from its own address past the auth rate limit
  app.use(express.json());
  registerCoreRoutes(app);
  server = await new Promise<Server>(r => { const x = app.listen(port, () => r(x)); });
}
export function stopServer() {
  server?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

// ---------- scenario bookkeeping ----------
export type Res = { status: number; data: any };
export interface Scenario { n: number; name: string; run: (x: Ctx) => Promise<void> }
export interface Outcome { n: number; name: string; ok: boolean; reasons: string[]; broken: string[]; notes: string[] }

let ipSeq = 0;
let seq = 0;
let current: Ctx | null = null;
export const setCurrent = (x: Ctx | null) => { current = x; };

export async function rawCall(method: string, url: string, body?: unknown, token?: string, headers: Record<string, string> = {}): Promise<Res> {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
}
/** Every write is followed by the invariant check (section 2: "after EVERY step"). */
export async function call(method: string, url: string, body?: unknown, token?: string, headers?: Record<string, string>): Promise<Res> {
  const r = await rawCall(method, url, body, token, headers);
  if (method !== 'GET') current?.checkInvariants(`${method} ${url}`);
  return r;
}

export const sessions = () => (db.getRawDb() as any).service_sessions as any[] || [];
const absMin = (date: string, time: string) => Math.round(RealDate.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 60000) + +time.slice(0, 2) * 60 + +time.slice(3, 5);

export class Ctx {
  /** The BKG suite's general assertions on top of I1–I5 (arrived ⇒ one session, booking table = session table). */
  constructor(public bkg = false) {}
  reasons: string[] = [];
  broken = new Map<string, string>();
  notes: string[] = [];
  shops: string[] = [];
  fail(msg: string) { this.reasons.push(msg); }
  expect(cond: unknown, msg: string, extra?: unknown) {
    if (!cond) this.fail(extra === undefined ? msg : `${msg} — ${JSON.stringify(extra).slice(0, 160)}`);
    return !!cond;
  }
  note(msg: string) { this.notes.push(msg); }
  /** Keeps the FIRST time an invariant broke: that is the step that broke it. */
  flag(code: string, detail: string) { if (!this.broken.has(code)) this.broken.set(code, detail); }

  checkInvariants(after: string) {
    for (const shopId of this.shops) {
      const open = sessions().filter(s => s.shop_id === shopId && s.status === 'open');
      // I1: one open session per table
      const perTable = new Map<string, number>();
      for (const s of open) for (const t of s.table_ids) perTable.set(t, (perTable.get(t) || 0) + 1);
      for (const [t, k] of perTable) if (k > 1) this.flag('I1', `${t} có ${k} phiên mở (sau ${after})`);
      // I2: a booking in at most one session
      const perBooking = new Map<string, number>();
      for (const s of sessions().filter(x => x.shop_id === shopId)) for (const b of s.booking_ids || []) perBooking.set(b, (perBooking.get(b) || 0) + 1);
      for (const [b, k] of perBooking) if (k > 1) this.flag('I2', `${b} nằm trong ${k} phiên (sau ${after})`);
      // I3: occupied ⇔ held by an open session
      for (const t of db.getTablesByShopId(shopId) as any[]) {
        const held = perTable.has(t.id);
        if (t.operational_status === 'occupied' && !held) this.flag('I3', `${t.id} occupied mà không có phiên (sau ${after})`);
        if (held && t.operational_status !== 'occupied') this.flag('I3', `${t.id} có phiên mở nhưng là ${t.operational_status} (sau ${after})`);
      }
      // I4: no two live bookings on one table closer than the slot
      const slot = db.getShopById(shopId)?.bookingSettings?.slotDurationMin || 120;
      const live = db.getRawDb().bookings.filter(b => b.shop_id === shopId && b.table_id && ['pending', 'confirmed', 'arrived'].includes(b.status));
      for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        if (a.table_id === b.table_id && Math.abs(absMin(a.date, a.time) - absMin(b.date, b.time)) < slot) {
          this.flag('I4', `${a.id} và ${b.id} cùng ${a.table_id} cách < ${slot}′ (sau ${after})`);
        }
      }
      // I5: confirmed never jumps to completed; a seated booking completes only through End visit
      const seated = new Set(sessions().filter(s => s.shop_id === shopId).flatMap(s => s.booking_ids || []));
      for (const b of db.getRawDb().bookings.filter(x => x.shop_id === shopId)) {
        const h = b.status_history || [];
        for (let i = 1; i < h.length; i++) if (h[i].status === 'completed' && h[i - 1].status === 'confirmed') this.flag('I5', `${b.id} confirmed → completed (sau ${after})`);
        if (b.status === 'completed' && seated.has(b.id) && h[h.length - 1]?.note !== 'Kết thúc lượt ghé') this.flag('I5', `${b.id} completed không qua Kết thúc lượt ghé (sau ${after})`);
        if (!this.bkg || b.status !== 'arrived') continue;
        const mine = sessions().filter(s => (s.booking_ids || []).includes(b.id));
        if (mine.length !== 1) this.flag('A2', `${b.id} arrived nhưng nằm trong ${mine.length} phiên (sau ${after})`);
        else if (mine[0].status === 'open' && !(b.table_id && mine[0].table_ids.includes(b.table_id))) this.flag('A4', `${b.id} table_id=${b.table_id ?? '∅'} không thuộc bàn của phiên [${mine[0].table_ids}] (sau ${after})`);
      }
    }
  }
}

// ---------- fixture ----------
export type TableSpec = [id: string, seatsMin: number, seatsMax: number];
export const FIXTURE_TABLES: TableSpec[] = [
  ['t1', 1, 2], ['t2', 1, 2], ['t3', 2, 4], ['t4', 2, 4], ['t5', 4, 6], ['t6', 2, 4], ['t7', 1, 2], ['t8', 6, 8]
];
export interface Shop { id: string; T: string; M: Record<string, string>; C: Record<string, string>; W: Record<string, string>; staff: Record<string, string> }
export const STAFF = (session: string) => ({ 'X-Staff-Session': session });

export async function makeShop(x: Ctx, name: string, hours = '08:00 - 22:00', spec: TableSpec[] = FIXTURE_TABLES): Promise<Shop> {
  const n = ++seq;
  const r = await rawCall('POST', '/shop/auth/register', {
    owner_name: `Chủ ${name}`, phone: `0907${String(n).padStart(6, '0')}`, email: `s${n}@scen.vn`, password: 'shoppass',
    shop: { name: `${name} #${n}`, address: `${n} Lê Lợi, Quận 1, TP.HCM` }
  }, undefined, { 'X-Forwarded-For': `10.0.${++ipSeq >> 8}.${ipSeq & 255}` });
  if (r.status !== 201 && r.status !== 200) throw new Error('shop register failed ' + JSON.stringify(r.data));
  const T = r.data.token, id = r.data.shop.id;
  x.shops.push(id);
  await rawCall('PUT', `/merchant/shops/${id}`, { timezone: 'Asia/Taipei', openingHours: [{ day: 'Hằng ngày', time: hours }] }, T);
  const floors = [
    { id: 'f1', name: 'Tầng 1', sort: 0, grid_cols: 40, grid_rows: 30 },
    { id: 'f2', name: 'Tầng 2', sort: 1, grid_cols: 40, grid_rows: 30 }
  ];
  const tables = spec.map(([tid, lo, hi], i) => ({
    id: tid, floor_id: i < 5 ? 'f1' : 'f2', code: tid.toUpperCase(), seats_min: lo, seats_max: hi,
    zone_tags: [], bookable_online: true, status: 'active'
  }));
  const layouts = tables.map((t, i) => ({ table_id: t.id, x: (i < 5 ? i : i - 5) * 7, y: 2, w: 6, h: 6, rotation: 0, shape: 'rect' }));
  const fp = (await rawCall('GET', `/merchant/shops/${id}/floorplan`, undefined, T)).data.floorplan;
  const saved = await rawCall('PUT', `/merchant/shops/${id}/floorplan/draft`, { version: fp.version, plan: { floors, tables, layouts, fixtures: [] } }, T);
  const pub = await rawCall('POST', `/merchant/shops/${id}/floorplan/publish`, {}, T);
  const set = await rawCall('PUT', `/merchant/shops/${id}`, {
    bookingSettings: { acceptingBookings: true, autoConfirm: false, slotDurationMin: 120, noShowGraceMin: 20 }
  }, T);
  if (saved.status !== 200 || pub.status !== 200 || set.status !== 200) throw new Error('fixture failed ' + JSON.stringify([saved.data, pub.data, set.data]).slice(0, 300));
  await rawCall('PUT', `/merchant/shops/${id}/menu`, { items: [
    { id: 'tea', name: 'Trà', price: 120, isAvailable: true },
    { id: 'cake', name: 'Bánh', price: 150, isAvailable: true },
    { id: 'juice', name: 'Nước ép', price: 180, isAvailable: true }
  ] }, T);
  const staff: Record<string, string> = {};
  const roles: Record<string, string> = {};
  for (const [k, role, pin] of [['M', 'manager', '3333'], ['C', 'cashier', '1111'], ['W', 'server', '2222']]) {
    const s = (await rawCall('POST', `/merchant/shops/${id}/staff`, { name: k, role, pin }, T)).data.staff;
    staff[k] = s.id;
    roles[k] = (await rawCall('POST', `/merchant/shops/${id}/staff/${s.id}/login`, { pin }, T)).data.session;
  }
  x.checkInvariants('dựng quán');
  return { id, T, M: STAFF(roles.M), C: STAFF(roles.C), W: STAFF(roles.W), staff };
}

export async function makeCustomer(x: Ctx, credit?: { score: number; locked_days?: number }) {
  const n = ++seq;
  const r = await rawCall('POST', '/customer/auth/register', { name: `Khách ${n}`, phone: `0908${String(n).padStart(6, '0')}`, email: `c${n}@scen.vn`, password: 'custpass' },
    undefined, { 'X-Forwarded-For': `10.1.${++ipSeq >> 8}.${ipSeq & 255}` });
  if (r.status !== 201 && r.status !== 200) throw new Error('customer register failed ' + JSON.stringify(r.data));
  const id = r.data.user.id as string;
  if (credit) {
    // Fixture: UL / UZ start with a given credit (written straight into the store, as seed data).
    db.updateUser(id, { credit: {
      score: credit.score, period_start: new Date().toISOString(),
      locked_until: credit.locked_days ? new Date(Date.now() + credit.locked_days * 86_400_000).toISOString() : null, events: []
    } } as any);
  }
  return { id, T: r.data.token as string };
}
export type Cust = Awaited<ReturnType<typeof makeCustomer>>;

// ---------- actions ----------
export const book = (c: Cust, s: Shop, table: string | null, time: string, o: { date?: string; guests?: number } = {}) =>
  call('POST', '/bookings', { shop_id: s.id, date: o.date || D, time, guests: o.guests ?? 2, ...(table ? { table_id: table } : {}) }, c.T);
export const confirm = (s: Shop, id: string) => call('PUT', `/merchant/bookings/${id}/status`, { status: 'confirmed' }, s.T);
export async function booked(x: Ctx, c: Cust, s: Shop, table: string, time: string, o: { date?: string; guests?: number; pending?: boolean } = {}) {
  const r = await book(c, s, table, time, o);
  if (!x.expect(r.status === 201, `đặt ${table} ${time} phải thành công`, r.data)) return null;
  if (!o.pending) await confirm(s, r.data.booking.id);
  return r.data.booking.id as string;
}
export const scan = (s: Shop, id: string, table_id?: string, headers?: Record<string, string>) =>
  call('POST', '/merchant/bookings/check-in', { code: bookingQrPayload(id), ...(table_id ? { table_id } : {}) }, s.T, headers);
/** `accept`: staff answered "Agree" to "the booked guest is due in N minutes, open anyway?". */
export const seat = (s: Shop, table: string, o: { guests?: number; accept?: boolean; as?: Record<string, string> } = {}) =>
  call('POST', `/merchant/shops/${s.id}/sessions`, { table_id: table, guest_count: o.guests ?? 2, ...(o.accept ? { accept_held: true } : {}) }, s.T, o.as);
export const move = (s: Shop, sid: string, to: string, o: { from?: string; accept?: boolean; as?: Record<string, string> } = {}) =>
  call('POST', `/merchant/shops/${s.id}/sessions/${sid}/move`, { to_table_id: to, ...(o.from ? { from_table_id: o.from } : {}), ...(o.accept ? { accept_held: true } : {}) }, s.T, o.as);
export const endVisit = (s: Shop, sid: string) => call('POST', `/merchant/shops/${s.id}/sessions/${sid}/close`, {}, s.T);
export const pos = (s: Shop, table: string | undefined, items: { product_id: string; quantity: number }[]) =>
  call('POST', `/merchant/shops/${s.id}/pos-orders`, { ...(table ? { table_id: table } : {}), items }, s.T);
export const setTable = (s: Shop, t: string, status: string) => call('PUT', `/merchant/shops/${s.id}/tables/${t}/status`, { operational_status: status }, s.T);
export const sessionAt = (s: Shop, t: string) => sessions().find(x => x.shop_id === s.id && x.status === 'open' && x.table_ids.includes(t));
export const sessionsOf = (bookingId: string) => sessions().filter(x => (x.booking_ids || []).includes(bookingId));
export const bk = (id: string) => db.getBookingById(id)!;
export const tableState = (s: Shop, t: string) => (db.getTable(s.id, t) as any)?.operational_status;
export const score = (c: Cust) => (db.findUserById(c.id) as any)?.credit?.score;
export const creditEvents = (c: Cust, bookingId: string) => ((db.findUserById(c.id) as any)?.credit?.events || []).filter((e: any) => e.booking_id === bookingId);
export const points = async (c: Cust) => (await rawCall('GET', '/me/achievements', undefined, c.T)).data.points ?? 0;
export const audits = (s: Shop) => ((db.getRawDb() as any).audit_logs || []).filter((e: any) => e.shop_id === s.id);
/** The clock moves: the sweeper runs as its interval would have. */
export function tick(x: Ctx, hhmm: string, date = D) {
  setClock(date, hhmm);
  releaseExpiredHolds();
  expirePendingRequests();
  x.checkInvariants(`đồng hồ ${date} ${hhmm}`);
}
/** I6: paying changes no booking. */
export async function pay(x: Ctx, s: Shop, orderId: string) {
  const before = JSON.stringify(db.getRawDb().bookings.filter(b => b.shop_id === s.id).map(b => [b.id, b.status]));
  const r = await call('PUT', `/merchant/orders/${orderId}/status`, { status: 'paid' }, s.T);
  const after = JSON.stringify(db.getRawDb().bookings.filter(b => b.shop_id === s.id).map(b => [b.id, b.status]));
  if (before !== after) x.broken.set('I6', `thanh toán ${orderId} đổi trạng thái booking`);
  return r;
}
export const sessionTotal = (sid: string) => db.getRawDb().orders.filter(o => o.session_id === sid && o.status !== 'cancelled').reduce((t, o) => t + o.total, 0);
export const sessionLines = (sid: string) => db.getRawDb().orders.filter(o => o.session_id === sid && o.status !== 'cancelled').reduce((t, o) => t + o.items.reduce((k, i) => k + i.quantity, 0), 0);


/** Runs the scenarios on clean fixtures at D 14:00 and prints the report table. Returns the outcomes. */
export async function runScenarios(list: Scenario[], opts: { bkg?: boolean; label?: (n: number) => string; okWord?: string; failWord?: string } = {}) {
  const label = opts.label || ((n: number) => String(n));
  const ok = opts.okWord || 'PASS', bad = opts.failWord || 'ERROR';
  const outcomes: Outcome[] = [];
  for (const s of list) {
    setClock(D, '14:00');
    const x = new Ctx(!!opts.bkg);
    setCurrent(x);
    try {
      await s.run(x);
      x.checkInvariants('cuối tình huống');
    } catch (e: any) {
      x.fail(`lỗi khi chạy: ${e?.message || e}`);
    }
    setCurrent(null);
    const broken = [...x.broken.entries()].map(([k, v]) => `${k}: ${v}`);
    outcomes.push({ n: s.n, name: s.name, ok: !x.reasons.length && !broken.length, reasons: x.reasons, broken, notes: x.notes });
  }
  const cell = (t: string) => t.replace(/\|/g, '/').replace(/\n/g, ' ');
  console.log(`\n# | Tên | ${ok}/${bad} | Lý do (ngắn) | Bất biến bị vi phạm`);
  console.log('---|---|---|---|---');
  for (const o of outcomes) {
    const why = o.ok ? (o.notes.join('; ') || 'đúng luật') : o.reasons.join('; ') || '—';
    console.log(`${label(o.n)} | ${cell(o.name)} | ${o.ok ? ok : bad} | ${cell(why)} | ${cell(o.broken.join('; ') || '—')}`);
  }
  const errs = outcomes.filter(o => !o.ok);
  console.log(`\nscenarios: ${outcomes.length - errs.length} ${ok}, ${errs.length} ${bad}`);
  for (const o of errs) if (o.notes.length) console.log(`  ${label(o.n)} ghi chú: ${o.notes.join('; ')}`);
  return outcomes;
}
