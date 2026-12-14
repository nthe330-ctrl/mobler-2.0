/**
 * Credit score v3 — how reliably a customer keeps FREE bookings.
 *
 * A separate axis from discovery points (`points`, shared/ranks.ts) and from missions: nothing
 * here reads or writes those, and nothing there reads this. It is never shown to the customer;
 * only the shop sees it, next to a booking.
 *
 * Pure functions only, so the rules are testable without a server. The backend
 * (backend/server/credit.ts) decides WHEN an event happened and stores the result.
 */
import type { PaymentTier } from './booking';

export const CREDIT = {
  START: 100,
  MIN: 0,
  MAX: 100,
  ON_TIME: 1,
  LATE_IN_GRACE: -2,
  CANCEL_LATE: -1,
  /** A cancellation at least this long before the booked time costs nothing. */
  CANCEL_FREE_BEFORE_MIN: 120,
  NO_SHOW: -25,
  PERIOD_DAYS: 30,
  /** Recovery per clean period: more while the score is low, so a recovering guest gets back faster. */
  RECOVERY_AT_OR_BELOW_THRESHOLD: 20,
  RECOVERY_ABOVE_THRESHOLD: 10,
  /** Above this a customer may book free; at or below, prepaid only. */
  FREE_THRESHOLD: 50,
  LOCK_DAYS: 30
} as const;

const DAY_MS = 86_400_000;
const PERIOD_MS = CREDIT.PERIOD_DAYS * DAY_MS;

export interface CreditState {
  score: number;
  /** Start of the current 30-day recovery period. Reset by a confirmed no-show. */
  period_start: string;
  /** Booking lock (score hit 0) runs until this instant. */
  locked_until?: string | null;
}

export type CreditEventKind =
  | 'on_time'
  | 'late'
  | 'cancel_early'
  | 'cancel_late'
  | 'no_show'
  | 'no_show_revert'
  | 'recovery'
  /** An admin undid one wrong event on one booking (spec 2a). */
  | 'admin_revert';

export const clampCredit = (n: number) => Math.min(CREDIT.MAX, Math.max(CREDIT.MIN, Math.round(n)));

export function initialCredit(nowMs: number): CreditState {
  return { score: CREDIT.START, period_start: new Date(nowMs).toISOString(), locked_until: null };
}

/** Only free bookings move the score. Prepaid / deposit bookings never do. */
export const creditApplies = (tier: PaymentTier | undefined) => (tier ?? 'free') === 'free';

/** Arrival relative to the booked time G, in minutes (≤ 0 = on time). Called only for real check-ins. */
export const arrivalDelta = (minutesLate: number) => (minutesLate <= 0 ? CREDIT.ON_TIME : CREDIT.LATE_IN_GRACE);

/** Customer cancellation, `minutesBeforeStart` before G (negative = after G). */
export const cancelDelta = (minutesBeforeStart: number) =>
  minutesBeforeStart >= CREDIT.CANCEL_FREE_BEFORE_MIN ? 0 : CREDIT.CANCEL_LATE;

/**
 * Bring a state up to `nowMs`: one recovery step per full 30-day period since
 * `period_start`. Periods spent at 100 are consumed without banking anything, so a
 * later penalty is not instantly erased by months of unused recovery.
 */
export function recover(state: CreditState, nowMs: number): { state: CreditState; gained: number } {
  let score = state.score;
  let start = Date.parse(state.period_start);
  if (!Number.isFinite(start)) start = nowMs;
  const before = score;
  while (start + PERIOD_MS <= nowMs) {
    start += PERIOD_MS;
    if (score < CREDIT.MAX) {
      score = clampCredit(score + (score <= CREDIT.FREE_THRESHOLD ? CREDIT.RECOVERY_AT_OR_BELOW_THRESHOLD : CREDIT.RECOVERY_ABOVE_THRESHOLD));
    }
  }
  return { state: { ...state, score, period_start: new Date(start).toISOString() }, gained: score - before };
}

/**
 * Apply one change. Returns the delta actually applied after clamping, which is what a
 * later revert must give back. Reaching 0 starts a 30-day lock (if one is not running).
 * A confirmed no-show restarts the recovery period.
 */
export function applyDelta(
  state: CreditState,
  delta: number,
  nowMs: number,
  opts: { resetPeriod?: boolean } = {}
): { state: CreditState; applied: number } {
  const score = clampCredit(state.score + delta);
  const next: CreditState = { ...state, score };
  if (opts.resetPeriod) next.period_start = new Date(nowMs).toISOString();
  const lockActive = next.locked_until && Date.parse(next.locked_until) > nowMs;
  if (score === CREDIT.MIN && !lockActive) next.locked_until = new Date(nowMs + CREDIT.LOCK_DAYS * DAY_MS).toISOString();
  return { state: next, applied: score - state.score };
}

export type CreditLockScope = 'all' | 'free';
export type CreditBlock = 'CREDIT_LOCKED' | 'CREDIT_FREE_BLOCKED';

/** Whether a booking of `tier` may be made. With `enforce` off nothing is ever blocked. */
export function creditBlock(
  state: CreditState,
  tier: PaymentTier,
  nowMs: number,
  opts: { enforce: boolean; lockScope: CreditLockScope }
): CreditBlock | null {
  // Owner's decision 14/12/2026: the 30-day lock (score hit 0) holds now; the ≤ 50 "free
  // booking" rule waits behind CREDIT_SCORE_ENFORCE until there is a way to pay a deposit.
  const locked = !!state.locked_until && Date.parse(state.locked_until) > nowMs;
  if (locked && (opts.lockScope === 'all' || tier === 'free')) return 'CREDIT_LOCKED';
  if (!opts.enforce) return null;
  if (tier === 'free' && state.score <= CREDIT.FREE_THRESHOLD) return 'CREDIT_FREE_BLOCKED';
  return null;
}

/** One recorded change. `prev` is the state before it, kept so a no-show can be taken back exactly. */
export interface CreditEvent {
  booking_id: string;
  kind: CreditEventKind;
  /** The change actually applied, after clamping. */
  delta: number;
  at: string;
  prev?: CreditState;
}

/** What is stored on a customer record. */
export interface StoredCredit extends CreditState {
  events: CreditEvent[];
}
