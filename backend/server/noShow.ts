/**
 * Releasing holds that nobody turned up for.
 *
 * A confirmed booking is not a permanent claim on a table, it is priority inside a
 * window. When the window closes with no check-in, the table goes back to the floor.
 *
 * The one thing this module deliberately does NOT do is decide whose fault it was.
 * The system can only observe one signal — whether the shop pressed check-in — and
 * silence has two opposite causes: the customer never came, or the customer came and
 * the staff were too busy to press anything. Releasing the table is safe under both
 * readings (worst case a free table is sold again). Blaming the customer is not, so
 * `no_show_count` is only raised when a human at the shop says so, never by this
 * sweeper.
 */

import { BookingRecord, db } from './db';
import { publish, topics } from './realtime';
import { creditOf } from './credit';
import { notify, notifyShopStaff } from './notifications';
import { ShopClock, clockForShop } from './clock';
import { REMINDER_LEAD_MIN, holdExpiresAtMin, timeToMinutes } from '../../shared/booking';

const SWEEP_INTERVAL_MS = Number(process.env.NO_SHOW_SWEEP_INTERVAL_MS || 120_000);

/**
 * Bookings older than this are swept without notifying anyone. After downtime the
 * first sweep can find a whole backlog at once, and firing a notification for each
 * would land as a burst of stale alarms.
 */
const SILENT_AFTER_MIN = 180;

function graceOf(booking: BookingRecord): number | undefined {
  return db.getShopById(booking.shop_id)?.bookingSettings?.noShowGraceMin;
}

/** Whole days from a booking's date to the shop's today. Both are plain YYYY-MM-DD. */
export function daysUntilToday(bookingDate: string, today: string): number {
  const from = Date.parse(`${bookingDate}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.round((to - from) / 86_400_000);
}

/** Minutes between a booking's hold expiry and the shop's clock. Negative = still held. */
export function minutesPastHold(booking: BookingRecord, clock: ShopClock = clockForShop(booking.shop_id)): number {
  const days = daysUntilToday(booking.date, clock.today);
  // A booking for a later day has not started its window yet.
  if (days < 0) return -Infinity;
  const expiresAt = holdExpiresAtMin(booking, graceOf(booking));
  return days * 24 * 60 + timeToMinutes(clock.now) - expiresAt;
}

function releaseTable(booking: BookingRecord): void {
  if (!booking.table_id) return;
  const table = db.updateTable(booking.shop_id, booking.table_id, {
    operational_status: 'available'
  });
  if (table) publish([topics.shop(booking.shop_id)], 'table', { action: 'updated', table });
}

/** Mark one confirmed booking as a no-show and free its table. Used by the sweeper and by the shop. */
export function recordNoShow(
  booking: BookingRecord,
  by: 'shop' | 'system',
  note?: string
): BookingRecord | null {
  const updated = db.setBookingStatus(booking.id, 'no_show', by, note);
  if (!updated) return null;
  db.updateBooking(updated.id, { no_show_at: new Date().toISOString() });
  releaseTable(updated);

  const fresh = db.getBookingById(updated.id) || updated;
  publish([topics.shop(fresh.shop_id)], 'booking', { action: 'updated', booking: fresh });
  publish([topics.user(fresh.user_id)], 'booking', { action: 'updated', booking: fresh });
  publish([topics.availability(fresh.shop_id)], 'availability', { shop_id: fresh.shop_id, date: fresh.date });
  return fresh;
}

/**
 * One pass over every confirmed booking whose hold has expired.
 * Returns the bookings it released, so tests and the admin view can see the effect.
 */
export function releaseExpiredHolds(): BookingRecord[] {
  // One clock per shop, read once per pass: a sweep spans shops in different timezones, so
  // there is no single "now" to measure them all against. Reading it once per shop also
  // stops the minute ticking over mid-pass and judging two of its bookings differently.
  const clocks = new Map<string, ShopClock>();
  const clockOf = (shopId: string): ShopClock => {
    let c = clocks.get(shopId);
    if (!c) {
      c = clockForShop(shopId);
      clocks.set(shopId, c);
    }
    return c;
  };

  const expired = db.getRawDb().bookings.filter(
    b => b.status === 'confirmed' && minutesPastHold(b, clockOf(b.shop_id)) >= 0
  );

  const released: BookingRecord[] = [];
  for (const booking of expired) {
    const late = minutesPastHold(booking, clockOf(booking.shop_id));
    const updated = recordNoShow(booking, 'system', 'Hết thời gian giữ bàn, hệ thống tự nhả bàn');
    if (!updated) continue;
    released.push(updated);

    // A backlog cleared after downtime is swept quietly; nobody needs an alarm about
    // a table that stopped mattering hours ago.
    if (late <= SILENT_AFTER_MIN) {
      notify({
        user_id: updated.user_id,
        shop_id: updated.shop_id,
        type: 'booking',
        event: 'booking_released',
        params: { shop: updated.shop_name }
      });
      notifyShopStaff(updated.shop_id, {
        type: 'booking',
        event: 'shop_booking_released',
        params: { guest: updated.user_name, time: updated.time }
      });
    }
  }
  return released;
}

/**
 * One pass over requests the shop never answered.
 *
 * `pending` had no expiry at all: a request the shop neither confirmed nor rejected stayed
 * pending for ever. That is not a cosmetic leak. A pending booking counts as active, so it
 * went on blocking its table's slot long after the time was gone, and the guest's bookings
 * list went on showing "waiting for the shop" for a visit that could no longer happen.
 *
 * The deadline is the same one a confirmed booking gets — the agreed time plus the shop's
 * grace window, via `minutesPastHold`. A shop that confirms late still keeps the booking,
 * and the slot is only given up once it has stopped meaning anything.
 *
 * The table's `operational_status` is deliberately NOT touched here, unlike the no-show
 * path: a pending request never took the table, it only occupied the slot through the
 * reservations list, and that clears by itself once the status is no longer active. Writing
 * "available" could free a table a different, confirmed guest is actually sitting at.
 */
export function expirePendingRequests(): BookingRecord[] {
  const clocks = new Map<string, ShopClock>();
  const clockOf = (shopId: string): ShopClock => {
    let c = clocks.get(shopId);
    if (!c) {
      c = clockForShop(shopId);
      clocks.set(shopId, c);
    }
    return c;
  };

  const stale = db.getRawDb().bookings.filter(
    b => b.status === 'pending' && minutesPastHold(b, clockOf(b.shop_id)) >= 0
  );

  const done: BookingRecord[] = [];
  for (const booking of stale) {
    const late = minutesPastHold(booking, clockOf(booking.shop_id));
    const updated = db.setBookingStatus(
      booking.id,
      'expired',
      'system',
      'Quán không phản hồi trước giờ hẹn, hệ thống tự đóng yêu cầu'
    );
    if (!updated) continue;

    const fresh = db.getBookingById(updated.id) || updated;
    publish([topics.shop(fresh.shop_id)], 'booking', { action: 'updated', booking: fresh });
    publish([topics.user(fresh.user_id)], 'booking', { action: 'updated', booking: fresh });
    publish([topics.availability(fresh.shop_id)], 'availability', { shop_id: fresh.shop_id, date: fresh.date });
    done.push(fresh);

    // Same quiet rule as the release pass: a backlog cleared after downtime is not news.
    if (late <= SILENT_AFTER_MIN) {
      notify({
        user_id: fresh.user_id,
        shop_id: fresh.shop_id,
        type: 'booking',
        event: 'booking_request_expired',
        params: { shop: fresh.shop_name, time: fresh.time }
      });
      notifyShopStaff(fresh.shop_id, {
        type: 'booking',
        event: 'shop_request_expired',
        params: { guest: fresh.user_name, time: fresh.time }
      });
    }
  }
  return done;
}

/**
 * Reliability, recorded but not yet enforced.
 *
 * Phase one deliberately imposes no penalty: with no real traffic yet, blocking
 * customers would cost more than the missed tables do. The shop simply gets to see
 * the history when a request comes in and decides for itself.
 */
export const RELIABILITY_WINDOW_DAYS = 90;

export function countNoShowAgainstCustomer(userId: string, bookingId = '', shopId = ''): void {
  const user = db.findUserById(userId);
  if (!user) return;
  const history = [...(user.no_show_history || []), { booking_id: bookingId, shop_id: shopId, at: new Date().toISOString() }];
  db.updateUser(userId, { no_show_history: history } as any);
}

/** Undo the most recent mark, used when a shop says it recorded one by mistake. */
export function releaseNoShowMark(userId: string, bookingId = ''): void {
  const user = db.findUserById(userId);
  if (!user?.no_show_history?.length) return;
  const history = [...user.no_show_history];
  const idx = bookingId
    ? history.map(h => h.booking_id).lastIndexOf(bookingId)
    : history.length - 1;
  if (idx === -1) return;
  history.splice(idx, 1);
  db.updateUser(userId, { no_show_history: history } as any);
}

/** What a shop sees about a customer when a booking request arrives. */
/** Owner 15/12/2026 (red-team E1): a guest who cancelled 2+ times in the account's first 5 days. */
export const SUSPECT_CANCELS = 2, SUSPECT_FIRST_DAYS = 5;
export function isSuspectedSaboteur(userId: string): boolean {
  const user = db.findUserById(userId);
  const born = Date.parse(user?.created_at || '');
  if (!Number.isFinite(born)) return false;
  const end = born + SUSPECT_FIRST_DAYS * 86_400_000;
  const early = db.getBookingsByUserId(userId).filter(b => (b.status_history || []).some(h =>
    h.status === 'cancelled' && h.by === 'customer' && Date.parse(h.at) <= end));
  return early.length >= SUSPECT_CANCELS;
}

export function reliabilityOf(userId: string): { noShows: number; completed: number; windowDays: number; creditScore: number | null; suspected: boolean } {
  const since = Date.now() - RELIABILITY_WINDOW_DAYS * 86_400_000;
  const user = db.findUserById(userId);
  const noShows = (user?.no_show_history || []).filter(h => Date.parse(h.at) >= since).length;
  const completed = db.getRawDb().bookings.filter(
    b => b.user_id === userId && b.status === 'completed' && Date.parse(b.updated_at || b.created_at) >= since
  ).length;
  return { noShows, completed, windowDays: RELIABILITY_WINDOW_DAYS, creditScore: creditOf(userId)?.score ?? null, suspected: isSuspectedSaboteur(userId) };
}

/**
 * One reminder per booking, shortly before the agreed time.
 *
 * This is the other half of releasing holds: a person who is simply about to forget
 * is far better served by a nudge than by losing the table. Sent once, and only
 * forwards in time — a booking already past its hour is handled by the sweeper, not
 * reminded about.
 */
export function sendDueReminders(): BookingRecord[] {
  // Same reason as the sweeper: "today" and "now" are each shop's own, not the server's.
  // Measured on one global clock, a Taipei booking at 22:37 was compared against a
  // Vietnam clock reading 21:37 — an hour out, so it fell outside the reminder window and
  // the guest was never told.
  const clocks = new Map<string, ShopClock>();
  const clockOf = (shopId: string): ShopClock => {
    let c = clocks.get(shopId);
    if (!c) {
      c = clockForShop(shopId);
      clocks.set(shopId, c);
    }
    return c;
  };
  const sent: BookingRecord[] = [];

  for (const b of db.getRawDb().bookings) {
    if (b.status !== 'confirmed' || b.reminded_at) continue;
    const clock = clockOf(b.shop_id);
    if (b.date !== clock.today) continue;
    const startsIn = timeToMinutes(b.time) - timeToMinutes(clock.now);
    if (startsIn > REMINDER_LEAD_MIN || startsIn < 0) continue;

    db.updateBooking(b.id, { reminded_at: new Date().toISOString() });
    notify({
      user_id: b.user_id,
      shop_id: b.shop_id,
      type: 'booking',
      // The app shows this one full-screen, so it carries the booking its two buttons
      // act on. Everything else about it is an ordinary notification.
      event: 'booking_reminder',
      booking_id: b.id,
      params: { shop: b.shop_name, time: b.time }
    });
    sent.push(b);
  }
  return sent;
}

/**
 * How long after the agreed time the "you're due now" note may still be sent. Past this
 * the moment has gone and the sweeper's own release notice is the honest message instead.
 * Kept under the smallest grace window so the two can never contradict each other.
 */
const ARRIVAL_ALERT_WINDOW_MIN = 5;

/**
 * "It's time." Sent once, when the clock reaches the agreed hour.
 *
 * The 30-minute reminder above answers "don't forget"; this answers "it's now", which is
 * the thing a guest standing on the street actually wants to see. Until this existed a
 * booking went quiet at exactly the moment it mattered: the last word a guest heard was
 * half an hour early, and the next one was the table being given away.
 *
 * Measured on the SHOP's clock, like every other deadline, and skipped entirely once the
 * guest has checked in — someone already sitting at the table does not need telling.
 */
export function sendArrivalAlerts(): BookingRecord[] {
  const clocks = new Map<string, ShopClock>();
  const clockOf = (shopId: string): ShopClock => {
    let c = clocks.get(shopId);
    if (!c) {
      c = clockForShop(shopId);
      clocks.set(shopId, c);
    }
    return c;
  };
  const sent: BookingRecord[] = [];

  for (const b of db.getRawDb().bookings) {
    if (b.status !== 'confirmed' || b.arrival_alert_at) continue;
    const clock = clockOf(b.shop_id);
    if (b.date !== clock.today) continue;
    const pastDue = timeToMinutes(clock.now) - timeToMinutes(b.time);
    if (pastDue < 0 || pastDue > ARRIVAL_ALERT_WINDOW_MIN) continue;

    db.updateBooking(b.id, { arrival_alert_at: new Date().toISOString() });
    notify({
      user_id: b.user_id,
      shop_id: b.shop_id,
      type: 'booking',
      event: 'booking_due',
      booking_id: b.id,
      params: { shop: b.shop_name, time: b.time }
    });
    sent.push(b);
  }
  return sent;
}

let timer: NodeJS.Timeout | null = null;

export function startNoShowSweeper(): void {
  if (timer) return;
  const run = () => {
    try {
      const reminded = sendDueReminders();
      if (reminded.length) console.log(`[noShow] đã nhắc ${reminded.length} khách sắp tới giờ hẹn`);
      // Runs before the release pass: a guest who is exactly on time should hear "it's
      // now", not find out from the table being given away in the same sweep.
      const arrived = sendArrivalAlerts();
      if (arrived.length) console.log(`[noShow] đã báo ${arrived.length} khách đã đến giờ hẹn`);
      const released = releaseExpiredHolds();
      if (released.length) console.log(`[noShow] đã nhả ${released.length} bàn quá giờ giữ`);
      // Last: the other passes only look at `confirmed` bookings, so closing the unanswered
      // ones cannot steal a request out from under a reminder or an arrival alert.
      const closed = expirePendingRequests();
      if (closed.length) console.log(`[noShow] đã đóng ${closed.length} yêu cầu quán không phản hồi`);
    } catch (err) {
      console.error('[noShow] lần quét thất bại:', err);
    }
  };
  run();
  timer = setInterval(run, SWEEP_INTERVAL_MS);
  // Never hold the process open just for the sweeper.
  timer.unref?.();
}

export function stopNoShowSweeper(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
