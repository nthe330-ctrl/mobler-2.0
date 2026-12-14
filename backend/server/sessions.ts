import crypto from 'crypto';
import { Express, Response } from 'express';
import { BookingRecord, db, OrderRecord, ServiceSession, StaffRecord } from './db';
import { AuthRequest, authenticateToken, requireAccount, requireShopAccess } from './auth';
import { publish, topics } from './realtime';
import { audit, staffAllowed } from './staff';
import { clockForShop } from './clock';
import { slotsOverlap } from '../../shared/booking';

/**
 * Service sessions (POS F01–F04): one party at the table, from sitting down to leaving.
 *
 * A session opens when a booking checks in (in the same step as `arrived`), when staff seat
 * a walk-in, or when the till rings up an order on a free table. Orders carry its id. A table
 * is occupied exactly while an open session holds it (rule 1: never two open parties on one
 * table, never one booking in two), and `table_states` is kept in step for existing readers.
 *
 * "End visit" closes the session and completes every booking in it, purchase or not; that is
 * the only way a checked-in booking becomes `completed` (founding rule 1). Paying never
 * touches a booking.
 *
 * Merging or splitting ORDERS moves lines; it never creates or loses money (rule 2).
 * Only open orders can be merged or split (rule 3). shortcut: "open" means not paid or
 * cancelled; once the payment ledger exists (step B1.5), "has a payment line" joins the check.
 */

const sessions = () => (db.getRawDb().service_sessions ||= []);
const now = () => new Date().toISOString();
const OPEN_ORDER: OrderRecord['status'][] = ['pending', 'preparing', 'served'];
const isOpenOrder = (o: OrderRecord) => OPEN_ORDER.includes(o.status);

/** Set by coreRoutes, which owns booking notifications, progress and slot length. */
let hooks: { completeBooking: (b: BookingRecord) => void; slotMinutes: (shopId: string) => number } = {
  completeBooking: () => {},
  slotMinutes: () => 120
};

export const sessionAtTable = (shopId: string, tableId: string) =>
  sessions().find(s => s.shop_id === shopId && s.status === 'open' && s.table_ids.includes(tableId));
export const sessionOfBooking = (bookingId: string) =>
  sessions().find(s => s.status === 'open' && s.booking_ids.includes(bookingId));
const sessionOrders = (s: ServiceSession) => db.getOrdersByShopId(s.shop_id).filter(o => o.session_id === s.id);
const orderTotal = (orders: OrderRecord[]) => orders.reduce((sum, o) => sum + (o.total || 0), 0);

/** A booking still waiting for this table right now (its slot covers the shop's current time). */
function heldFor(shopId: string, tableId: string, except: string[] = []): BookingRecord | undefined {
  const clock = clockForShop(shopId);
  const slot = hooks.slotMinutes(shopId);
  return db.getRawDb().bookings.find(b =>
    b.shop_id === shopId && b.table_id === tableId && !except.includes(b.id) && (b.status === 'pending' || b.status === 'confirmed') &&
    b.date === clock.today && slotsOverlap(b.time, clock.now, slot));
}

function setTables(shopId: string, tableIds: string[], status: 'occupied' | 'available') {
  for (const id of tableIds) {
    const table = db.updateTable(shopId, id, { operational_status: status });
    if (table) publish([topics.shop(shopId)], 'table', { action: 'updated', table });
  }
  publish([topics.availability(shopId)], 'availability', { shop_id: shopId });
}

function announce(s: ServiceSession, action: string) {
  db.saveDatabase();
  publish([topics.shop(s.shop_id)], 'session', { action, session: s });
}

type Refusal = { status: number; error: string; code: string; detail?: Record<string, unknown> };

/** Why a table cannot take a party now, or null when it can. Writes nothing. */
function tableRefusal(shopId: string, tableId: unknown): Refusal | null {
  const table = typeof tableId === 'string' ? db.getTable(shopId, tableId) : undefined;
  if (!table || table.status !== 'active') return { status: 404, error: 'Không tìm thấy bàn', code: 'TABLE_NOT_FOUND' };
  if (table.operational_status === 'locked') return { status: 409, error: 'Bàn đang khoá', code: 'TABLE_LOCKED', detail: { table: table.code } };
  if (sessionAtTable(shopId, table.id)) return { status: 409, error: 'Bàn đang có khách', code: 'TABLE_IN_SESSION', detail: { table: table.code } };
  return null;
}

/**
 * Check-in, step 1 of 2: everything that could fail, before anything is written (rule 16).
 * `altTableId` seats the party elsewhere when their own table is still taken: it must be
 * free, not held for another booking right now, and seat them all.
 */
export function checkInRefusal(b: BookingRecord, altTableId?: unknown): Refusal | null {
  if (sessionOfBooking(b.id)) return { status: 409, error: 'Đơn đặt bàn đã có lượt khách', code: 'TABLE_IN_SESSION' };
  if (altTableId === undefined) return b.table_id ? tableRefusal(b.shop_id, b.table_id) : null;
  const no = tableRefusal(b.shop_id, altTableId);
  if (no) return no;
  const held = heldFor(b.shop_id, altTableId as string, [b.id]);
  if (held) return { status: 409, error: 'Bàn đang giữ cho khách đặt', code: 'TABLE_HELD', detail: { time: held.time } };
  if (db.getTable(b.shop_id, altTableId as string)!.seats_max < b.guests) {
    return { status: 400, error: 'Bàn không đủ chỗ', code: 'TABLE_PARTY_SIZE' };
  }
  return null;
}

/** Opens a session on a table the caller has checked; a booking without a table opens one with none. */
export function openSession(shopId: string, tableId: string | undefined, opts: { by: string; guest_count?: number; booking?: BookingRecord }): ServiceSession {
  const at = now();
  const s: ServiceSession = {
    id: `ses-${crypto.randomUUID()}`,
    shop_id: shopId,
    status: 'open',
    kind: 'dine_in',
    table_ids: tableId ? [tableId] : [],
    table_log: tableId ? [{ table_id: tableId, joined_at: at }] : [],
    booking_ids: opts.booking ? [opts.booking.id] : [],
    ...(opts.booking ? { customer_id: opts.booking.user_id } : {}),
    guest_count: opts.guest_count ?? opts.booking?.guests ?? 0,
    opened_at: at,
    opened_by: opts.by
  };
  sessions().push(s);
  if (tableId) setTables(shopId, [tableId], 'occupied');
  announce(s, 'opened');
  return s;
}

/**
 * End visit: closes the party and completes each of its bookings, which frees the rest of
 * their hold at once (rule 18). Refused while an order is unpaid; returns those order codes.
 */
export function endVisit(req: AuthRequest, staff: StaffRecord | null, s: ServiceSession): string[] | null {
  const open = sessionOrders(s).filter(isOpenOrder);
  if (open.length) return open.map(o => o.order_code);
  const at = now();
  s.status = 'closed';
  s.closed_at = at;
  for (const entry of s.table_log) if (!entry.left_at) entry.left_at = at;
  setTables(s.shop_id, s.table_ids, 'available');
  announce(s, 'closed');
  audit(req, s.shop_id, staff, { action: 'session.close', entity: 'session', entity_id: s.id, after: { bookings: s.booking_ids } });
  for (const id of s.booking_ids) {
    const b = db.getBookingById(id);
    if (b?.status === 'arrived') hooks.completeBooking(b);
  }
  return null;
}

/**
 * The till rings up an order on a table: join the party sitting there, or seat a walk-in.
 * A table held for a booking right now is refused: seat the walk-in from the table board,
 * where a manager can allow it.
 */
export function sessionForTable(shopId: string, tableId: string, by: string): ServiceSession | Refusal {
  const sitting = sessionAtTable(shopId, tableId);
  if (sitting) return sitting;
  const held = heldFor(shopId, tableId);
  if (held) return { status: 409, error: 'Bàn đang giữ cho khách đặt', code: 'TABLE_HELD', detail: { time: held.time } };
  return openSession(shopId, tableId, { by });
}

/**
 * Rule 17: a table held for a booking right now takes another party only with a manager's
 * say-so and a reason. Returns the hold (or null when there is none), or false once refused.
 */
function holdGate(req: AuthRequest, res: Response, staff: StaffRecord | null, tableId: string, except: string[] = []) {
  const held = heldFor(req.params.id, tableId, except);
  if (!held) return { held: null, reason: '' };
  const reason = typeof req.body?.override_reason === 'string' ? req.body.override_reason.trim().slice(0, 300) : '';
  if (!reason) {
    res.status(409).json({ error: 'Bàn đang giữ cho khách đặt', code: 'TABLE_HELD', detail: { time: held.time } });
    return false;
  }
  // shortcut: the manager's PIN is the till session they signed in with (or the owner account); a PIN prompt over another person's session comes with B1.4 device pairing.
  if (staff && staff.role !== 'manager') {
    res.status(403).json({ error: 'Chỉ quản lý mới cho xếp vào bàn đang giữ', code: 'STAFF_FORBIDDEN', detail: { action: 'session.override_hold' } });
    return false;
  }
  return { held, reason };
}

export function registerSessionRoutes(app: Express, h: typeof hooks) {
  hooks = h;
  const shopOnly = [authenticateToken, requireAccount('shop'), requireShopAccess()] as const;
  const by = (req: AuthRequest) => `shop:${req.user!.userId}`;

  /** A free, unlocked table of this shop, or an answer already sent. */
  const freeTable = (req: AuthRequest, res: Response, tableId: unknown) => {
    const no = tableRefusal(req.params.id, tableId);
    if (no) {
      res.status(no.status).json(no);
      return null;
    }
    return db.getTable(req.params.id, tableId as string)!;
  };
  const openSessionOf = (req: AuthRequest, res: Response, sid: string) => {
    const s = sessions().find(x => x.id === sid && x.shop_id === req.params.id && x.status === 'open');
    if (!s) res.status(404).json({ error: 'Không tìm thấy lượt khách đang ngồi', code: 'SESSION_NOT_FOUND' });
    return s;
  };
  const view = (s: ServiceSession) => {
    const orders = sessionOrders(s);
    const booking = s.booking_ids[0] ? db.getBookingById(s.booking_ids[0]) : undefined;
    return {
      ...s,
      order_ids: orders.filter(o => o.status !== 'cancelled').map(o => o.id),
      open_total: orderTotal(orders.filter(isOpenOrder)),
      ...(booking ? { guest_name: booking.user_name } : {})
    };
  };

  app.get('/api/merchant/shops/:id/sessions', ...shopOnly, (req: AuthRequest, res: Response) => {
    res.json({ sessions: sessions().filter(s => s.shop_id === req.params.id && s.status === 'open').map(view) });
  });

  /**
   * Seat a walk-in (F01). Bookings are seated by their QR check-in, never here. A table held
   * for a booking right now takes a walk-in only with a manager's say-so and a reason (rule 17).
   */
  app.post('/api/merchant/shops/:id/sessions', ...shopOnly, (req: AuthRequest, res: Response) => {
    const staff = staffAllowed(req, res, req.params.id, 'session.manage');
    if (staff === false) return;
    const guests = Number(req.body?.guest_count);
    if (!Number.isInteger(guests) || guests < 1 || guests > 99) {
      return res.status(400).json({ error: 'Số khách không hợp lệ', code: 'SESSION_GUESTS_INVALID' });
    }
    const table = freeTable(req, res, req.body?.table_id);
    if (!table) return;
    const gate = holdGate(req, res, staff, table.id);
    if (!gate) return;
    const { held, reason } = gate;
    const s = openSession(req.params.id, table.id, { by: by(req), guest_count: guests });
    audit(req, req.params.id, staff, {
      action: held ? 'session.open_on_held_table' : 'session.open', entity: 'session', entity_id: s.id,
      ...(held ? { reason } : {}), after: { table: table.code, guests, ...(held ? { held_for: held.id } : {}) }
    });
    res.status(201).json({ session: view(s) });
  });

  /** Move the party to another table (F02); its bookings' hold moves with it. */
  app.post('/api/merchant/shops/:id/sessions/:sid/move', ...shopOnly, (req: AuthRequest, res: Response) => {
    const staff = staffAllowed(req, res, req.params.id, 'session.manage');
    if (staff === false) return;
    const s = openSessionOf(req, res, req.params.sid);
    if (!s) return;
    const from = req.body?.from_table_id ?? (s.table_ids.length === 1 ? s.table_ids[0] : undefined);
    if (typeof from !== 'string' || !s.table_ids.includes(from)) {
      return res.status(400).json({ error: 'Chọn bàn cần chuyển đi', code: 'SESSION_TABLE_INVALID' });
    }
    const to = freeTable(req, res, req.body?.to_table_id);
    if (!to) return;
    const gate = holdGate(req, res, staff, to.id, s.booking_ids);
    if (!gate) return;
    const at = now();
    s.table_ids = s.table_ids.map(t => (t === from ? to.id : t));
    for (const entry of s.table_log) if (entry.table_id === from && !entry.left_at) entry.left_at = at;
    s.table_log.push({ table_id: to.id, joined_at: at });
    for (const o of sessionOrders(s)) if (isOpenOrder(o) && o.table_id === from) o.table_id = to.id;
    for (const id of s.booking_ids) if (db.getBookingById(id)?.table_id === from) db.updateBooking(id, { table_id: to.id });
    setTables(s.shop_id, [from], 'available');
    setTables(s.shop_id, [to.id], 'occupied');
    audit(req, s.shop_id, staff, {
      action: gate.held ? 'session.move_to_held_table' : 'session.move', entity: 'session', entity_id: s.id,
      ...(gate.held ? { reason: gate.reason } : {}), before: { table_id: from }, after: { table_id: to.id, ...(gate.held ? { held_for: gate.held.id } : {}) }
    });
    announce(s, 'updated');
    for (const id of s.booking_ids) publish([topics.shop(s.shop_id), topics.user(db.getBookingById(id)!.user_id)], 'booking', { action: 'updated', booking: db.getBookingById(id) });
    res.json({ session: view(s) });
  });

  /** Merge another party into this one (F03): its tables, bookings and orders come along. */
  app.post('/api/merchant/shops/:id/sessions/:sid/merge', ...shopOnly, (req: AuthRequest, res: Response) => {
    const staff = staffAllowed(req, res, req.params.id, 'session.manage');
    if (staff === false) return;
    const s = openSessionOf(req, res, req.params.sid);
    if (!s) return;
    if (req.body?.session_id === s.id) return res.status(400).json({ error: 'Không thể gộp với chính nó', code: 'SESSION_TABLE_INVALID' });
    const other = openSessionOf(req, res, String(req.body?.session_id));
    if (!other) return;
    const at = now();
    s.table_ids = [...s.table_ids, ...other.table_ids];
    s.table_log.push(...other.table_ids.map(table_id => ({ table_id, joined_at: at })));
    s.booking_ids = [...s.booking_ids, ...other.booking_ids];
    s.guest_count += other.guest_count;
    if (!s.customer_id && other.customer_id) s.customer_id = other.customer_id;
    for (const o of sessionOrders(other)) o.session_id = s.id;
    other.status = 'closed';
    other.closed_at = at;
    other.merged_into = s.id;
    other.booking_ids = [];
    for (const entry of other.table_log) if (!entry.left_at) entry.left_at = at;
    audit(req, s.shop_id, staff, { action: 'session.merge', entity: 'session', entity_id: s.id, after: { merged: other.id, tables: s.table_ids, bookings: s.booking_ids } });
    announce(other, 'merged');
    announce(s, 'updated');
    res.json({ session: view(s) });
  });

  /** End visit: the party leaves, every booking in it is completed (founding rule 1). */
  app.post('/api/merchant/shops/:id/sessions/:sid/close', ...shopOnly, (req: AuthRequest, res: Response) => {
    const staff = staffAllowed(req, res, req.params.id, 'session.manage');
    if (staff === false) return;
    const s = openSessionOf(req, res, req.params.sid);
    if (!s) return;
    const unpaid = endVisit(req, staff, s);
    if (unpaid) return res.status(409).json({ error: 'Còn đơn chưa thanh toán', code: 'SESSION_HAS_OPEN_ORDERS', detail: { orders: unpaid } });
    res.json({ session: view(s) });
  });

  /** An order of this shop that can still change, or an answer already sent. */
  const changeableOrder = (req: AuthRequest, res: Response, id: unknown) => {
    const o = db.getOrdersByShopId(req.params.id).find(x => x.id === id);
    if (!o) {
      res.status(404).json({ error: 'Không tìm thấy đơn', code: 'ORDER_NOT_FOUND' });
      return null;
    }
    if (!isOpenOrder(o)) {
      res.status(409).json({ error: 'Đơn đã thanh toán hoặc đã huỷ', code: 'ORDER_NOT_OPEN', detail: { order: o.order_code } });
      return null;
    }
    // Booking pre-orders are settled through the booking (deposit, payment status); keep them whole.
    if (o.booking_id) {
      res.status(409).json({ error: 'Đơn gọi trước của đặt bàn không tách/gộp được', code: 'ORDER_IS_PREORDER', detail: { order: o.order_code } });
      return null;
    }
    return o;
  };

  /** Merge two orders of the same party into one (F03). The emptied order is cancelled. */
  app.post('/api/merchant/shops/:id/orders/:oid/merge', ...shopOnly, (req: AuthRequest, res: Response) => {
    const staff = staffAllowed(req, res, req.params.id, 'session.manage');
    if (staff === false) return;
    if (req.params.oid === req.body?.into_order_id) return res.status(400).json({ error: 'Không thể gộp với chính nó', code: 'SPLIT_INVALID' });
    const from = changeableOrder(req, res, req.params.oid);
    if (!from) return;
    const into = changeableOrder(req, res, req.body?.into_order_id);
    if (!into) return;
    if (!from.session_id || from.session_id !== into.session_id || from.currency_code !== into.currency_code) {
      return res.status(409).json({ error: 'Hai đơn không cùng lượt khách', code: 'ORDER_SESSION_MISMATCH' });
    }
    const before = { from: from.total, into: into.total };
    into.items = [...into.items, ...from.items.map(i => ({ ...i }))];
    into.subtotal += from.subtotal;
    into.discount += from.discount;
    into.total += from.total;
    from.merged_into = into.id;
    db.updateOrderStatus(from.id, 'cancelled', by(req), `merged into ${into.order_code}`);
    audit(req, req.params.id, staff, { action: 'order.merge', entity: 'order', entity_id: into.id, before, after: { total: into.total, merged: from.id } });
    publish([topics.shop(req.params.id)], 'order', { action: 'updated', order: into });
    publish([topics.shop(req.params.id)], 'order', { action: 'updated', order: from });
    res.json({ order: into, merged: from });
  });

  /** Split lines off into a new order of the same party (F04, by item). */
  app.post('/api/merchant/shops/:id/orders/:oid/split', ...shopOnly, (req: AuthRequest, res: Response) => {
    const staff = staffAllowed(req, res, req.params.id, 'session.manage');
    if (staff === false) return;
    const o = changeableOrder(req, res, req.params.oid);
    if (!o) return;
    // shortcut: a discount has no per-line owner yet, so splitting it is refused; lift once lines carry their discount.
    if (o.discount) return res.status(409).json({ error: 'Đơn có giảm giá không tách được', code: 'ORDER_HAS_DISCOUNT' });
    const lines = req.body?.lines;
    const take = new Map<number, number>();
    const valid = Array.isArray(lines) && lines.length > 0 && lines.every((l: any) => {
      const i = l?.index, q = l?.quantity;
      if (!Number.isInteger(i) || !Number.isInteger(q) || i < 0 || i >= o.items.length || q < 1 || q > o.items[i].quantity || take.has(i)) return false;
      take.set(i, q);
      return true;
    });
    const leavesSomething = o.items.some((it, i) => it.quantity - (take.get(i) || 0) > 0);
    if (!valid || !leavesSomething) return res.status(400).json({ error: 'Chọn món cần tách (không tách hết cả đơn)', code: 'SPLIT_INVALID' });

    const moved = o.items.flatMap((it, i) => (take.has(i) ? [{ ...it, quantity: take.get(i)! }] : []));
    const before = o.total;
    o.items = o.items.map((it, i) => ({ ...it, quantity: it.quantity - (take.get(i) || 0) })).filter(it => it.quantity > 0);
    const sum = (items: OrderRecord['items']) => items.reduce((s, i) => s + i.price * i.quantity, 0);
    o.subtotal = sum(o.items);
    o.total = o.subtotal;
    const part: OrderRecord = {
      ...o,
      id: `ord-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      order_code: db.nextOrderCode(o.shop_id, 'MOBLER-POS'),
      items: moved,
      subtotal: sum(moved),
      total: sum(moved),
      split_from: o.id,
      status_history: [],
      created_at: now()
    };
    db.createOrder(part);
    audit(req, req.params.id, staff, { action: 'order.split', entity: 'order', entity_id: o.id, before: { total: before }, after: { total: o.total, new_order: part.id, new_total: part.total } });
    publish([topics.shop(req.params.id)], 'order', { action: 'updated', order: o });
    publish([topics.shop(req.params.id)], 'order', { action: 'created', order: part });
    res.status(201).json({ order: o, split: part });
  });
}
