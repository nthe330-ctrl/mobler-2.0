/**
 * Credit score v3: storage and event hooks. Rules live in shared/creditScore.ts.
 *
 * Recovery is computed lazily — whenever a score is read or changed — rather than by a
 * timer: the store is one JSON file in one process, and a lazy step needs no scheduler,
 * cannot be missed while the server is down, and gives the same answer whenever it runs.
 *
 * Never sent to the customer: safeUser() strips `credit`, and score changes are published
 * only to the shop's topic.
 */
import { BookingRecord, db } from './db';
import { publish, topics } from './realtime';
import { clockForShop } from './clock';
import { daysUntilToday } from './noShow';
import { timeToMinutes } from '../../shared/booking';
import type { PaymentTier } from '../../shared/booking';
import {
  CREDIT,
  CreditEventKind,
  CreditLockScope,
  StoredCredit,
  applyDelta,
  arrivalDelta,
  cancelDelta,
  creditApplies,
  creditBlock,
  initialCredit,
  recover
} from '../../shared/creditScore';

/** Read per call so a test (or an operator) can flip it without a restart. Default: off. */
export const creditEnforced = () => process.env.CREDIT_SCORE_ENFORCE === 'true';
// TODO(credit, mục 6.2): phạm vi khóa 30 ngày chưa chốt. Mặc định khóa TOÀN BỘ đặt bàn;
// đặt CREDIT_LOCK_SCOPE=free để chỉ khóa đặt miễn phí.
const lockScope = (): CreditLockScope => (process.env.CREDIT_LOCK_SCOPE === 'free' ? 'free' : 'all');

export const newCustomerCredit = (nowMs = Date.now()): StoredCredit => ({ ...initialCredit(nowMs), events: [] });

function save(userId: string, credit: StoredCredit, shopId?: string) {
  db.updateUser(userId, { credit } as any);
  if (shopId) publish([topics.shop(shopId)], 'credit', { user_id: userId, score: credit.score });
}

/** The customer's credit as of now, with any due recovery applied and stored. */
export function creditOf(userId: string, nowMs = Date.now()): StoredCredit | null {
  const user = db.findUserById(userId);
  if (!user || user.account_type !== 'customer') return null;
  const current: StoredCredit = (user as any).credit ?? newCustomerCredit(Date.parse(user.created_at) || nowMs);
  const { state, gained } = recover(current, nowMs);
  if (state.period_start === current.period_start && (user as any).credit) return current;
  const next: StoredCredit = {
    ...current,
    ...state,
    events: gained > 0
      ? [...current.events, { booking_id: '', kind: 'recovery', delta: gained, at: new Date(nowMs).toISOString() }]
      : current.events
  };
  save(userId, next);
  return next;
}

/** Minutes from the booked time G to the shop's clock now (positive = after G). */
function minutesFromStart(booking: BookingRecord): number {
  const clock = clockForShop(booking.shop_id);
  return daysUntilToday(booking.date, clock.today) * 1440 + timeToMinutes(clock.now) - timeToMinutes(booking.time);
}

function record(booking: BookingRecord, kind: CreditEventKind, delta: number, opts: { resetPeriod?: boolean } = {}) {
  if (!creditApplies(booking.payment_tier)) return;
  const nowMs = Date.now();
  const current = creditOf(booking.user_id, nowMs);
  if (!current) return;
  const mine = current.events.filter(e => e.booking_id === booking.id);
  // Once per booking and kind; a no-show may recur only after it was taken back.
  const done = kind === 'no_show'
    ? mine.filter(e => e.kind === 'no_show').length > mine.filter(e => e.kind === 'no_show_revert').length
    : mine.some(e => e.kind === kind);
  if (done) return;
  const { events, ...prev } = current;
  const { state, applied } = applyDelta(prev, delta, nowMs, opts);
  save(booking.user_id, {
    ...state,
    events: [...events, { booking_id: booking.id, kind, delta: applied, at: new Date(nowMs).toISOString(), prev }]
  }, booking.shop_id);
}

/** A real QR check-in. On time (≤ G) +1, later (still inside grace, or the table would be gone) −2. */
export function creditOnArrival(booking: BookingRecord) {
  const late = minutesFromStart(booking);
  record(booking, late <= 0 ? 'on_time' : 'late', arrivalDelta(late));
}

/** The CUSTOMER cancelled. Shop cancellations never reach here: a shop's choice costs the guest nothing. */
export function creditOnCustomerCancel(booking: BookingRecord) {
  const before = -minutesFromStart(booking);
  // The shop moved their table and they said no: leaving is the shop's doing, not theirs.
  const delta = booking.table_change?.response === 'declined' ? 0 : cancelDelta(before);
  record(booking, delta === 0 ? 'cancel_early' : 'cancel_late', delta);
}

/** Only a no-show a person at the shop confirmed. The sweeper's automatic release never calls this. */
export function creditOnConfirmedNoShow(booking: BookingRecord) {
  record(booking, 'no_show', CREDIT.NO_SHOW, { resetPeriod: true });
}

/** The shop took a no-show back (within NO_SHOW_REVERT_WINDOW_MIN): give back exactly what it cost. */
export function creditOnNoShowRevert(booking: BookingRecord) {
  const nowMs = Date.now();
  const current = creditOf(booking.user_id, nowMs);
  if (!current) return;
  const mine = current.events.filter(e => e.booking_id === booking.id);
  if (mine.filter(e => e.kind === 'no_show').length <= mine.filter(e => e.kind === 'no_show_revert').length) return;
  // An admin already gave this back (spec 2a): refunding again would pay twice.
  if (mine.some(e => e.kind === 'admin_revert')) return;
  const hit = [...mine].reverse().find(e => e.kind === 'no_show')!;
  const score = Math.min(CREDIT.MAX, current.score - hit.delta);
  save(booking.user_id, {
    ...current,
    score,
    // The no-show never happened: its period reset and any lock it started go too.
    period_start: hit.prev?.period_start ?? current.period_start,
    locked_until: hit.prev?.locked_until ?? null,
    events: [...current.events, { booking_id: booking.id, kind: 'no_show_revert', delta: score - current.score, at: new Date(nowMs).toISOString() }]
  }, booking.shop_id);
}

/** Null = may book. A locked guest is always refused; the score threshold only with CREDIT_SCORE_ENFORCE. */
export function creditBlockFor(userId: string, tier: PaymentTier) {
  const credit = creditOf(userId);
  return credit ? creditBlock(credit, tier, Date.now(), { enforce: creditEnforced(), lockScope: lockScope() }) : null;
}

/**
 * Admin correction (spec 2a): undo the one penalty still standing on one booking. Never an
 * arbitrary number — the amount is exactly what that event took, and the score stays in
 * [0, 100]. Once per booking. Returns null when there is nothing to undo.
 */
export function creditAdminRevert(userId: string, bookingId: string): { before: number; after: number; reverted: CreditEventKind } | null {
  const nowMs = Date.now();
  const current = creditOf(userId, nowMs);
  if (!current) return null;
  const mine = current.events.filter(e => e.booking_id === bookingId);
  if (mine.some(e => e.kind === 'admin_revert')) return null;
  const noShowStands = mine.filter(e => e.kind === 'no_show').length > mine.filter(e => e.kind === 'no_show_revert').length;
  const hit = [...mine].reverse().find(e => e.delta < 0 && (e.kind !== 'no_show' || noShowStands) && e.kind !== 'no_show_revert');
  if (!hit) return null;
  const score = Math.min(CREDIT.MAX, Math.max(CREDIT.MIN, current.score - hit.delta));
  const undoesNoShow = hit.kind === 'no_show';
  save(userId, {
    ...current,
    score,
    // Undoing a wrong no-show also undoes its period reset and any lock it started.
    period_start: undoesNoShow ? hit.prev?.period_start ?? current.period_start : current.period_start,
    locked_until: undoesNoShow ? hit.prev?.locked_until ?? null : current.locked_until,
    events: [...current.events, { booking_id: bookingId, kind: 'admin_revert', delta: score - current.score, at: new Date(nowMs).toISOString() }]
  });
  return { before: current.score, after: score, reverted: hit.kind };
}

/** Admin unlock (spec 2): ends the 30-day lock early. The score itself is not touched. */
export function creditAdminUnlock(userId: string): { before: string | null; after: null } | null {
  const current = creditOf(userId);
  if (!current?.locked_until) return null;
  save(userId, { ...current, locked_until: null });
  return { before: current.locked_until, after: null };
}
