/**
 * Booking domain types & helpers shared by the backend, the customer app and the shop app.
 * Keeping these in one place guarantees both apps agree on statuses and on how a
 * table/time slot is considered "taken".
 */
import type { Fixture, TableLayout } from './floorPlan';

/** `admin` is its own account type: an admin is never also a shop owner or a customer. */
export type AccountType = 'customer' | 'shop' | 'admin';

export type BookingStatus =
  | 'pending'    // customer sent the request, waiting for the shop
  | 'confirmed'  // shop accepted
  | 'arrived'    // customer checked in at the shop
  | 'completed'  // visit finished
  | 'cancelled'  // cancelled by customer or shop
  | 'rejected'   // shop declined the request
  | 'no_show'    // grace window expired with no check-in, so the table was released
  /**
   * The shop never answered the request, and the booked time came and went.
   *
   * Deliberately NOT `rejected` or `cancelled`. An unanswered request is a third thing: the
   * shop did not decide, and nobody cancelled. Recording it as either would tell the guest
   * something that did not happen, and would hide from the shop's own history that it let a
   * request go past — which is the reading actually worth having.
   */
  | 'expired';

/** Statuses that hold a table for the given time slot. */
/**
 * What the guest has paid to hold the table. It decides the no-show rules, not just the money:
 * a `free` booking is the shop's call after the grace window, a `deposit_light` one may not be
 * cancelled before the guest is 30 minutes late, and a `prepaid` one is nobody's to cancel —
 * the guest paid for the slot and keeps it until the hold limit runs out.
 *
 * Present from launch even though only `free` can occur yet. Adding the field now costs one
 * migration on a handful of rows; adding it after real bookings exist means reasoning about
 * what every historical booking was, and the answer would be a guess.
 */
export type PaymentTier = 'free' | 'deposit_light' | 'prepaid';

export const PAYMENT_TIERS: PaymentTier[] = ['free', 'deposit_light', 'prepaid'];

/**
 * What every booking is until a payment provider is wired up.
 *
 * The server stamps this and ignores whatever the client sends. A client asking for
 * `prepaid` would otherwise be claiming money changed hands, and nothing here can see a
 * payment — the same reason `payment_status` is never set to paid by the create route.
 */
export const DEFAULT_PAYMENT_TIER: PaymentTier = 'free';

export function isPaymentTier(value: unknown): value is PaymentTier {
  return typeof value === 'string' && (PAYMENT_TIERS as string[]).includes(value);
}

/** An unreadable or missing tier reads as `free`, which is what every existing booking was. */
export function toPaymentTier(value: unknown): PaymentTier {
  return isPaymentTier(value) ? value : DEFAULT_PAYMENT_TIER;
}

export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'arrived'];

export function isActiveBooking(status: BookingStatus | string): boolean {
  return ACTIVE_BOOKING_STATUSES.includes(status as BookingStatus);
}

/** Allowed status transitions performed by the shop. */
export const SHOP_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  pending: ['confirmed', 'rejected'],
  confirmed: ['arrived', 'cancelled', 'no_show'],
  arrived: ['completed'],
  completed: [],
  cancelled: [],
  rejected: [],
  /**
   * Undoing a no-show returns the booking to `confirmed`, NOT straight to `arrived`.
   *
   * The shop records a no-show, then sees the guest was in fact there and takes it back.
   * Presence, however, is only ever established by the guest's own code (see
   * SCAN_ONLY_TRANSITIONS): letting the undo write `arrived` would hand the shop the one
   * thing the scan gate exists to withhold. So the undo restores the hold and the guest
   * checks in by QR as normal. See NO_SHOW_REVERT_WINDOW_MIN for how long it stays open.
   */
  no_show: ['confirmed', 'cancelled'],
  /**
   * A dead end on purpose. The time has passed, so there is nothing left for the shop to
   * accept: letting it confirm an expired request would hand the guest a table for an hour
   * that is already over. If the shop still wants the guest, the guest books again.
   */
  expired: [],
};

/**
 * `arrived` is reachable only by scanning (or typing) the guest's booking code at the
 * check-in endpoint, never through the generic status endpoint — the server enforces this,
 * so a shop cannot mark a guest present without the code the guest actually holds.
 */
export const SCAN_ONLY_TRANSITIONS: BookingStatus[] = ['arrived'];

/** Only a confirmed booking can be checked in. */
export const CHECK_IN_FROM_STATUS: BookingStatus = 'confirmed';

/** The guest is physically at the shop: a real check-in has happened. */
export const CHECKED_IN_STATUSES: BookingStatus[] = ['arrived', 'completed'];

export function hasCheckedIn(status: BookingStatus | string): boolean {
  return CHECKED_IN_STATUSES.includes(status as BookingStatus);
}

// ==================== Check-in QR contract ====================

/**
 * The exact text a booking ticket QR encodes and the shop scanner decodes.
 * Customer ticket and shop scanner both go through the helpers below so the two
 * can never drift apart.
 */
export const BOOKING_QR_PREFIX = 'MOBLER-BOOKING:';

/** Payload for the QR printed on the customer's ticket. */
export function bookingQrPayload(bookingId: string): string {
  return `${BOOKING_QR_PREFIX}${String(bookingId || '').trim().toUpperCase()}`;
}

/** A booking code is uppercase alphanumeric with dashes — see generateBookingId on the server. */
const BOOKING_CODE_REGEX = /^[A-Z0-9][A-Z0-9-]{2,63}$/;

/**
 * Extract the booking code from a scanned QR payload or a manually typed code.
 * Accepts the full `MOBLER-BOOKING:<id>` payload or a bare code, and returns null for
 * anything that cannot be a booking code at all (URLs, other apps' QRs, empty input).
 * Whether the code names a real booking is decided by the server, never here.
 */
export function parseBookingQr(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const withPrefix = /^MOBLER-BOOKING:(.+)$/i.exec(trimmed);
  const code = (withPrefix ? withPrefix[1] : trimmed).trim().toUpperCase();
  return BOOKING_CODE_REGEX.test(code) ? code : null;
}

export const BOOKING_STATUS_LABEL_VI: Record<BookingStatus, string> = {
  pending: 'Chờ quán xác nhận',
  confirmed: 'Đã xác nhận',
  arrived: 'Đã nhận bàn',
  completed: 'Hoàn tất',
  cancelled: 'Đã hủy',
  rejected: 'Quán từ chối',
  no_show: 'Khách không đến',
  expired: 'Quán không phản hồi',
};

/**
 * How long a confirmed booking keeps its table after the agreed time before the
 * system releases it. The shop may narrow or widen this inside the bounds below,
 * and peak hours use the shorter window because tables are scarcest then.
 */
export const NO_SHOW_GRACE_DEFAULT_MIN = 20;
export const NO_SHOW_GRACE_PEAK_MIN = 15;
export const NO_SHOW_GRACE_MIN_BOUND = 10;
export const NO_SHOW_GRACE_MAX_BOUND = 45;

/** Hours (shop local time) where tables are scarcest, so the grace window shortens. */
export const PEAK_HOURS: number[] = [8, 9, 19, 20];

/** How long before the agreed time the one reminder goes out. */
export const REMINDER_LEAD_MIN = 30;

/** A customer may push the deadline out once per booking by this many minutes. */
export const RUNNING_LATE_EXTENSION_MIN = 15;

/** A shop can undo a no-show it recorded by mistake for this long afterwards. */
export const NO_SHOW_REVERT_WINDOW_MIN = 24 * 60;

/**
 * The moment a confirmed booking stops holding its table, as minutes from midnight
 * on its own date. Callers compare it against the shop's local clock, never the
 * server's or the customer's — a booking is made in the shop's timezone.
 */
export function holdExpiresAtMin(
  booking: Pick<BookingDTO, 'time' | 'late_extension_min'>,
  shopGraceMin?: number
): number {
  return timeToMinutes(booking.time)
    + graceWindowMin(booking.time, shopGraceMin)
    + (booking.late_extension_min || 0);
}

/**
 * May the shop ask this guest whether they are still coming?
 *
 * The window opens at the agreed time — before that there is nothing to ask — and closes
 * the moment the table stops being held, which is `holdExpiresAtMin`: the shop's own
 * grace setting, shortened at peak hours, plus any extension the guest bought with
 * "Tôi đang tới". Past that point the sweeper has released the table and the booking is
 * no longer the guest's, so a question about it would be misleading.
 *
 * The window is therefore NOT a fixed 30 minutes. Pinning it to 30 would leave the button
 * lit for ten minutes after the table had already gone back to the floor on a shop with
 * the default 20-minute grace.
 *
 * One question per booking: `nudged_at` is the record that it was asked.
 *
 * Both the server (which decides) and the shop app (which lights the button) call this,
 * so the button can never offer something the server will refuse.
 */
export function canNudge(
  booking: Pick<BookingDTO, 'status' | 'date' | 'time' | 'late_extension_min' | 'nudged_at'>,
  shopGraceMin: number | undefined,
  clock: { today: string; now: string }
): boolean {
  if (booking.status !== 'confirmed') return false;
  if (booking.nudged_at) return false;
  if (booking.date !== clock.today) return false;
  const nowMin = timeToMinutes(clock.now);
  return nowMin >= timeToMinutes(booking.time)
    && nowMin < holdExpiresAtMin(booking, shopGraceMin);
}

/** The grace window that applies to one booking, in minutes. */
export function graceWindowMin(time: string, shopGraceMin?: number): number {
  const configured = Number.isFinite(shopGraceMin)
    ? Math.min(NO_SHOW_GRACE_MAX_BOUND, Math.max(NO_SHOW_GRACE_MIN_BOUND, Number(shopGraceMin)))
    : NO_SHOW_GRACE_DEFAULT_MIN;
  const hour = Math.floor(timeToMinutes(time) / 60);
  return PEAK_HOURS.includes(hour) ? Math.min(configured, NO_SHOW_GRACE_PEAK_MIN) : configured;
}

export type TableOperationalStatus = 'available' | 'occupied' | 'reserved' | 'locked';

export interface BookingDTO {
  id: string;
  shop_id: string;
  shop_name: string;
  shop_address: string;
  shop_image: string;
  shop_phone?: string;
  user_id: string;
  user_name: string;
  user_phone: string;
  user_avatar?: string;
  table_id?: string;
  table_name?: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM (24h) */
  time: string;
  guests: number;
  status: BookingStatus;
  note?: string;
  shop_note?: string;
  order?: {
    items: { name: string; quantity: number; price: number; options?: string; image?: string }[];
    subtotal?: number;
    total: number;
  };
  voucher_applied?: { code: string; discount: number; label?: string };
  payment_method?: string;
  payment_status?: string;
  /** When the shop asked "are you still coming?". Set once, by the shop, never cleared. */
  nudged_at?: string;
  deposit_fee?: number;
  discount_amount?: number;
  grand_total?: number;
  /**
   * ISO 4217 code the amounts on this booking were agreed in, stamped when the booking is
   * created and never recomputed. A booking carries real money — a deposit, a pre-order
   * total, a discount — so if the shop later switches from VND to TWD, reading these
   * numbers in the shop's *current* currency would restate a 450,000₫ pre-order as
   * NT$450,000. Absent on bookings made before the field existed; `toCurrencyCode`
   * resolves those to VND, which is what they were actually taken in.
   */
  currency_code?: string;
  /**
   * What the guest paid to hold this table, stamped when the booking is created and never
   * recomputed — the no-show rules of Phase 2 read it, and a booking taken under one set of
   * rules must not be judged later by another. Absent on bookings made before the field
   * existed; `toPaymentTier` resolves those to `free`, which is what they were.
   */
  payment_tier?: PaymentTier;
  /** Minutes the customer pushed the hold out with "I'm on my way". Granted once. */
  late_extension_min?: number;
  /** When the hold was released as a no-show, so the shop's undo window can be checked. */
  no_show_at?: string;
  /** Set when the shop confirms a no-show the sweeper recorded. Only then does it count against the guest. */
  no_show_confirmed_at?: string;
  /**
   * The shop's last change of this booking's table, and the guest's answer to it. The change
   * takes effect at once (the shop does not wait); a guest who answers "declined" leaves a mark
   * on the shop's record and may then cancel without a credit penalty.
   */
  table_change?: TableChange;
  /** The guest's own edit (table/party, pre-order), waiting for the shop. The time never changes. */
  change_request?: BookingChangeRequest;
  /** When the "your table is soon" reminder went out, so it is sent exactly once. */
  reminded_at?: string;
  /**
   * When the "it's time now" note went out, so it is sent exactly once. Separate from
   * `reminded_at` because they are different messages at different moments: one is half
   * an hour early, the other is on the hour.
   */
  arrival_alert_at?: string;
  status_history?: { status: BookingStatus; at: string; by: AccountType | 'system'; note?: string }[];
  created_at: string;
  updated_at?: string;
}

export const TABLE_CHANGE_REASONS = ['wrong_arrangement', 'guest_request', 'table_unusable', 'other'] as const;
export type TableChangeReason = (typeof TABLE_CHANGE_REASONS)[number];
export interface BookingChangeRequest {
  table_id: string;
  table_name: string;
  guests: number;
  order?: BookingDTO['order'];
  /** The voucher no longer applies to the new order: it is dropped if the shop accepts. */
  voucher_dropped?: boolean;
  discount_amount: number;
  grand_total: number;
  status: 'pending' | 'accepted' | 'declined';
  requested_at: string;
  answered_at?: string;
}

export interface TableChange {
  from: string;
  from_name: string;
  to: string;
  to_name: string;
  reason: TableChangeReason;
  note?: string;
  at: string;
  response?: 'accepted' | 'declined';
  responded_at?: string;
}

/** A bookable table as the booking engine sees it — the registry only, never coordinates. */
export interface AvailabilityTable {
  id: string;            // stable id bookings point at
  code: string;          // what people read, e.g. "A1"
  floor_id: string;
  seats_min: number;
  seats_max: number;
  zone_tags: string[];
  power?: string[];
  bookable_online: boolean;
  photo_url?: string;
  operational_status: TableOperationalStatus;
}

export interface AvailabilityResponse {
  shop_id: string;
  date: string;
  slot_duration_min: number;
  /** "today" and "now" in the shop's timezone, so clients can grey out past slots. */
  shop_today: string;
  shop_now: string;
  floors: { id: string; name: string; sort: number; grid_cols: number; grid_rows: number }[];
  /** Where each listed table sits, and the walls/doors around them, so guests see the room. */
  layouts: TableLayout[];
  fixtures: Fixture[];
  tables: AvailabilityTable[];
  /** Active bookings for the day — no personal data, only what is needed to compute availability. */
  reservations: { table_id: string; time: string }[];
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Two bookings on the same table clash when their start times are closer than the slot duration. */
export function slotsOverlap(a: string, b: string, durationMin: number): boolean {
  return Math.abs(timeToMinutes(a) - timeToMinutes(b)) < durationMin;
}

/**
 * Pure availability check used by both the server (authoritative) and the customer UI (preview).
 */
/** How long a slot may already have started and still be bookable. */
export const PAST_SLOT_GRACE_MIN = 15;

/**
 * True when this slot has already gone by on the SHOP's own clock.
 *
 * Kept apart from `isTableFree` because the two answer different questions, and the
 * caller needs to know which one it got: a taken table and a time that has passed both
 * make a slot unbookable, but telling a guest "someone just took this table" when the
 * real reason is that it is now later than the time they picked is simply untrue, and it
 * sends them hunting for another table instead of another time.
 *
 * A past DATE is not judged here — it is rejected before availability is even built.
 */
export function isSlotInPast(
  availability: Pick<AvailabilityResponse, 'shop_today' | 'shop_now' | 'date'>,
  time: string
): boolean {
  if (availability.date !== availability.shop_today) return false;
  return timeToMinutes(time) < timeToMinutes(availability.shop_now) - PAST_SLOT_GRACE_MIN;
}

export function isTableFree(
  availability: Pick<AvailabilityResponse, 'tables' | 'reservations' | 'slot_duration_min' | 'shop_today' | 'shop_now' | 'date'>,
  tableId: string,
  time: string
): boolean {
  const table = availability.tables.find(t => t.id === tableId);
  if (!table) return false;
  if (table.operational_status === 'locked' || !table.bookable_online) return false;
  const isToday = availability.date === availability.shop_today;
  if (isToday) {
    // Past slots cannot be booked. Same rule, one definition — see isSlotInPast.
    if (isSlotInPast(availability, time)) return false;
    // A table that is physically occupied right now blocks slots starting within the slot duration.
    if (
      table.operational_status === 'occupied' &&
      timeToMinutes(time) - timeToMinutes(availability.shop_now) < availability.slot_duration_min
    ) {
      return false;
    }
  }
  return !availability.reservations.some(
    r => r.table_id === tableId && slotsOverlap(r.time, time, availability.slot_duration_min)
  );
}

export const PHONE_REGEX = /^(0|\+84)\d{9,10}$/;

export function normalizePhone(phone: string): string {
  return String(phone || '').replace(/[\s.\-()]/g, '');
}

/** Format YYYY-MM-DD as DD/MM/YYYY for display. */
export function formatDateVi(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Local calendar date as YYYY-MM-DD. */
export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
