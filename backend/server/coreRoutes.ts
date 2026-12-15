import { Express, Request, Response } from 'express';
import nodeCrypto from 'node:crypto';
import { db, isSettledOrder, netRevenue, ORDER_TRANSITIONS, UserRecord, OrderRecord, BookingRecord, DEFAULT_SLOT_DURATION_MIN } from './db';
import {
  AuthRequest,
  authenticateToken,
  optionalAuthenticateToken,
  requireAccount,
  requireShopAccess,
  canManageShop,
  isAdmin,
  hashPassword,
  comparePassword,
  generateToken,
  rateLimit
} from './auth';
import { publish, topics, issueTicket, streamHandler, realtimeStats } from './realtime';
import { storage, isOwnUploadUrl } from './storage';
import { consumeShopVoucher, isSafeImage, publicMenu, registerShopDataRoutes, shopVouchersAsRecords } from './shopData';
import { audit, registerStaffRoutes, staffAllowed } from './staff';
import { registerComplaintRoutes } from './complaints';
import { hasBookableTable, registerFloorPlanRoutes } from './floorPlan';
import { checkInRefusal, minutesUntil, tableChangeRefusal, endVisit, openSession, registerSessionRoutes, sessionAtTable, sessionOfBooking } from './sessions';
import { DEFAULT_CURRENCY, isCurrencyCode, toCurrencyCode } from '../../shared/currency';
import type { ShopErrorCode } from '../../shared/apiErrors';
import { getUserAchievements, syncUserAchievements, getShopLoyalty, expireAndListWalletVouchers, PersonalVoucher } from './achievements';
import { getUserRank } from './ranks';
import { ACHIEVEMENTS } from '../../shared/achievements';
import { sanitizeOrderItem, type BookingOrderItem } from '../../shared/orderItem';
import { nameWithAddons, pickAddons } from '../../shared/menuAddons';
import { CoffeeShop } from '../../shared/types';
import { fitsParty } from '../../shared/floorPlan';
import { segmentOfCustomer, voucherIsForEveryone, voucherTargetsSegment } from '../../shared/customerSegment';
import { composeAddress, geocodeShopAddress, resolveDivisions } from './geo';
import {
  AccountType,
  AvailabilityResponse,
  BOOKING_STATUS_LABEL_VI,
  BookingStatus,
  CHECK_IN_FROM_STATUS,
  NO_SHOW_GRACE_MAX_BOUND,
  NO_SHOW_GRACE_MIN_BOUND,
  NO_SHOW_REVERT_WINDOW_MIN,
  PHONE_REGEX,
  RUNNING_LATE_EXTENSION_MIN,
  SCAN_ONLY_TRANSITIONS,
  SHOP_TRANSITIONS,
  TableOperationalStatus,
  canNudge,
  graceWindowMin,
  timeToMinutes,
  hasCheckedIn,
  isActiveBooking,
  isSlotInPast,
  isTableFree,
  normalizePhone,
  parseBookingQr,
  DEFAULT_PAYMENT_TIER,
  TABLE_CHANGE_REASONS,
  TableChange
} from '../../shared/booking';
import { notify, notifyShopStaff, NotificationEvent, listNotifications, countUnread, markRead, markAllRead } from './notifications';
import { recordNoShow, countNoShowAgainstCustomer, releaseNoShowMark, reliabilityOf } from './noShow';
import { creditBlockFor, creditOnArrival, creditOnConfirmedNoShow, creditOnCustomerCancel, creditOnNoShowRevert, newCustomerCredit } from './credit';
import { vapidPublicKey, isPushEnabled, saveSubscription, removeSubscription } from './webPush';
import { SHOP_TIMEZONE, clockForShop, clockForShopRecord } from './clock';
import { isValidTimezone, resolveShopTimezone, timezoneFromCoords } from '../../shared/timezone';
import { lookupIpLocation, normalizeIp, isPrivateIp } from './ipLocation';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
/** How many photos one shop may show in its gallery. Mirrored in the shop profile editor. */
const MAX_SHOP_IMAGES = 5;

function safeUser(u: UserRecord) {
  // `credit` is shop-facing only: the customer never sees their own score.
  const { password_hash: _ignored, credit: _credit, ...rest } = u;
  return rest;
}

function slotDuration(shop?: CoffeeShop): number {
  return shop?.bookingSettings?.slotDurationMin || DEFAULT_SLOT_DURATION_MIN;
}

function buildAvailability(shop: CoffeeShop, date: string): AvailabilityResponse {
  const clock = clockForShopRecord(shop);
  const published = db.getFloorPlan(shop.id)?.published;
  const tables = db.getTablesByShopId(shop.id);
  const liveFloorIds = new Set(tables.map(t => t.floor_id));
  return {
    shop_id: shop.id,
    date,
    slot_duration_min: slotDuration(shop),
    shop_today: clock.today,
    shop_now: clock.now,
    floors: (published?.floors || [])
      .filter(f => !f.archived_at)
      .map(f => ({ id: f.id, name: f.name, sort: f.sort, grid_cols: f.grid_cols, grid_rows: f.grid_rows })),
    layouts: (published?.layouts || []).filter(l => tables.some(t => t.id === l.table_id)),
    fixtures: (published?.fixtures || []).filter(x => liveFloorIds.has(x.floor_id)),
    tables: tables.map(t => ({
      id: t.id,
      code: t.code,
      floor_id: t.floor_id,
      seats_min: t.seats_min,
      seats_max: t.seats_max,
      zone_tags: t.zone_tags,
      ...(t.power?.length ? { power: t.power } : {}),
      bookable_online: t.bookable_online,
      ...(t.photo_url ? { photo_url: t.photo_url } : {}),
      operational_status: t.operational_status
    })),
    reservations: db
      .getActiveReservations(shop.id, date)
      .filter(b => b.table_id)
      .map(b => ({ table_id: b.table_id!, time: b.time }))
  };
}

/** Fan a booking change out to the customer, the shop staff and anyone looking at the floor plan. */
function broadcastBooking(action: 'created' | 'updated', booking: BookingRecord) {
  publish([topics.shop(booking.shop_id)], 'booking', { action, booking });
  publish([topics.user(booking.user_id)], 'booking', { action, booking });
  publish([topics.availability(booking.shop_id)], 'availability', { shop_id: booking.shop_id, date: booking.date });
}

/**
 * Recompute the guest's mission progress and push it to their open screens.
 *
 * Safe to call on every booking status change: `syncUserAchievements` derives progress from
 * the bookings table and grants each reward at most once, so a second call after a re-scan,
 * a reload or the shop pressing "Hoàn tất" re-publishes the same numbers instead of adding to
 * them. Always publishing keeps the customer's progress bars live even when nothing unlocked.
 */
function syncAndPublishProgress(userId: string) {
  const ach = syncUserAchievements(userId);
  publish([topics.user(userId)], 'achievement', {
    unlocked: ach.newlyUnlocked,
    stats: ach.stats,
    points: ach.points,
    pointsEarned: ach.pointsEarned,
    // Previously never sent, while the client already listened for it — so the rank-up
    // celebration could not fire. It is set only on a real promotion.
    rankedUp: ach.rankedUp,
    reason: 'visit',
    rank: getUserRank(userId)
  });
  return ach;
}

/**
 * Completing a booking that has no service session (checked in before sessions existed):
 * free its table. A seated party's table is freed by ending its visit instead.
 */
function syncTableForStatus(booking: BookingRecord, next: BookingStatus) {
  if (!booking.table_id || next !== 'completed' || sessionAtTable(booking.shop_id, booking.table_id)) return;
  const table = db.updateTable(booking.shop_id, booking.table_id, { operational_status: 'available' });
  if (table) publish([topics.shop(booking.shop_id)], 'table', { action: 'updated', table });
}

/** End visit completed this booking: tell the guest, refresh progress, free the rest of the hold. */
function completeBooking(booking: BookingRecord) {
  const updated = db.setBookingStatus(booking.id, 'completed', 'shop', 'Kết thúc lượt ghé')!;
  broadcastBooking('updated', updated);
  publish([topics.availability(updated.shop_id)], 'availability', { shop_id: updated.shop_id, date: updated.date });
  notify({
    user_id: updated.user_id, shop_id: updated.shop_id, type: 'booking', event: 'booking_completed', push: false,
    params: { shop: updated.shop_name, time: updated.time, date: updated.date }
  });
  syncAndPublishProgress(updated.user_id);
}

function generateBookingId(): string {
  let id: string;
  do {
    id = `BK-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  } while (db.getBookingById(id));
  return id;
}

/**
 * Returns the first problem with the submitted credentials, or null when they are fine.
 * Carries a code alongside the sentence so the shop app can say the same thing in the
 * staff member's own language — see shared/apiErrors.ts.
 */
function validateCredentials(body: any): { error: string; code: ShopErrorCode } | null {
  const phone = normalizePhone(body.phone);
  if (!phone || !PHONE_REGEX.test(phone)) return { error: 'Số điện thoại không hợp lệ (VD: 0901234567)', code: 'PHONE_INVALID' };
  if (!body.password || String(body.password).length < 6) return { error: 'Mật khẩu cần ít nhất 6 ký tự', code: 'PASSWORD_TOO_SHORT' };
  if (body.email && !EMAIL_REGEX.test(String(body.email).trim())) return { error: 'Email không hợp lệ', code: 'EMAIL_INVALID' };
  return null;
}

function accountExists(type: AccountType, phone: string, email?: string): boolean {
  return !!(db.findUserByPhoneOrEmail(phone, type) || (email ? db.findUserByPhoneOrEmail(email, type) : null));
}

/** Find a voucher the user may use: their own active reward vouchers, the shop's active vouchers, system promos. */
function resolveVoucher(code: string, shopId: string | undefined, userId: string | undefined): any | null {
  const wanted = String(code || '').trim().toUpperCase();
  if (!wanted) return null;
  let personal: any[] = [];
  if (userId) {
    const u = db.findUserById(userId);
    if (u && u.account_type === 'customer') {
      personal = expireAndListWalletVouchers(u).filter((v: PersonalVoucher) => v.status === 'active').map(v => ({ ...v, personal: true }));
    }
  }
  const pool = [...personal, ...(shopId ? shopVouchersAsRecords(String(shopId)) : []), ...db.getVouchers().filter(v => !v.shop_id)];
  const v = pool.find((x: any) => String(x.code).toUpperCase() === wanted) || null;
  // Anonymous callers cannot be counted; booking and ordering always carry a user.
  if (v && userId && shopId && v.per_customer_limit > 0 && voucherUsesBy(userId, String(shopId), wanted) >= v.per_customer_limit) return null;
  if (v && !voucherOpenTo(v, userId)) return null;
  return v;
}

/**
 * A shop voucher aimed at some customer groups is usable ONLY by those groups (owner 15/12/2026,
 * red-team D1): a shared code does nothing for anyone else. Anonymous callers cannot be placed.
 */
function voucherOpenTo(v: any, userId: string | undefined): boolean {
  if (!v.shop_id || v.personal || voucherIsForEveryone(v)) return true;
  if (!userId) return false;
  return voucherTargetsSegment(v, segmentOfCustomer(getShopLoyalty(userId).find(l => l.shop_id === v.shop_id)));
}

/**
 * Why a code the guest sent cannot be applied, or null when it can. The order or booking is then
 * refused with the reason instead of going through at full price (owner 14/12/2026, RWD-27/28):
 * the app asks "still book at X?" (Vẫn đặt / Quay lại), except for VOUCHER_EXHAUSTED, where the
 * later of two guests racing for the last use simply cannot book with it. Node runs one request
 * at a time and the use is counted in the same request, so the later guest is the one refused.
 */
function voucherRefusal(code: unknown, shopId: string, userId: string | undefined, value: number, lines: PricedLine[] = [], personalOk = true) {
  const no = (c: string, error: string, extra: Record<string, unknown> = {}) => ({ code: c, error, detail: { code: String(code || '').toUpperCase(), ...extra } });
  const v = resolveVoucher(String(code || ''), shopId, userId);
  if (v && (personalOk || !v.personal)) {
    if (v.min_order && value < v.min_order) return no('VOUCHER_MIN_ORDER', `Đơn hàng tối thiểu để áp dụng mã là ${v.min_order.toLocaleString('vi-VN')}`, { min_order: v.min_order });
    if (!voucherApplies(v, Math.round(voucherDiscount(v, value, lines)))) return no('VOUCHER_NO_GIFT_ITEM', 'Đơn chưa có món được tặng của mã này');
    return null;
  }
  const wanted = String(code || '').trim().toUpperCase();
  const today = new Date().toISOString().slice(0, 10);
  const s: any = (db.getShopCollection(shopId, 'vouchers') as any[]).find(x => String(x.code).toUpperCase() === wanted);
  if (s) {
    const rec = shopVouchersAsRecords(shopId).find(x => x.code.toUpperCase() === wanted);
    if (rec && !voucherOpenTo(rec, userId)) return no('VOUCHER_NOT_FOR_YOU', 'Mã này chỉ dành cho một nhóm khách của quán');
    if (s.usageLimit > 0 && (s.usedCount || 0) >= s.usageLimit) return no('VOUCHER_EXHAUSTED', 'Voucher đã hết lượt sử dụng');
    if (userId && s.perCustomerLimit > 0 && voucherUsesBy(userId, shopId, wanted) >= s.perCustomerLimit) return no('VOUCHER_ALREADY_USED', 'Bạn đã dùng mã này');
    if (s.endDate && s.endDate.slice(0, 10) < today) return no('VOUCHER_EXPIRED', 'Mã đã hết hạn');
    if (s.startDate && s.startDate.slice(0, 10) > today) return no('VOUCHER_NOT_STARTED', 'Mã chưa đến ngày dùng');
  }
  const mine: any = userId ? ((db.findUserById(userId) as any)?.wallet_vouchers || []).find((x: any) => String(x.code).toUpperCase() === wanted) : undefined;
  if (mine?.status === 'used') return no('VOUCHER_ALREADY_USED', 'Bạn đã dùng mã này');
  if (mine?.status === 'expired' || (mine && new Date(mine.expires_at).getTime() < Date.now())) return no('VOUCHER_EXPIRED', 'Mã đã hết hạn');
  return no('VOUCHER_INVALID', 'Mã giảm giá không hợp lệ');
}

/** How many live bookings/orders this customer already placed at this shop with this code. */
function voucherUsesBy(userId: string, shopId: string, code: string): number {
  const same = (c?: string) => String(c || '').toUpperCase() === code;
  return (
    db.getBookingsByUserId(userId).filter(b => b.shop_id === shopId && same(b.voucher_applied?.code) && !['rejected', 'expired'].includes(b.status)).length + // cancelling burns the code (owner 14/12/2026)
    db.getOrdersByUserId(userId).filter(o => o.shop_id === shopId && same(o.voucher_code) && o.status !== 'cancelled').length
  );
}

/** The till order for a booking's pre-order, stamped in the shop's currency of the moment. */
function bookingOrder(booking: BookingRecord, shop: CoffeeShop, now: string): OrderRecord {
  return {
    id: `ord-${Date.now()}`,
    // Stamped at creation, never looked up later: this is what keeps a shop's
    // currency change from silently restating the value of past orders.
    currency_code: toCurrencyCode(shop.currency_code),
    order_code: db.nextOrderCode(shop.id, 'MOBLER-ORD'),
    shop_id: shop.id,
    shop_name: shop.name,
    user_id: booking.user_id,
    user_name: booking.user_name,
    table_id: booking.table_id,
    booking_id: booking.id,
    items: booking.order!.items.map((i: any) => ({
      product_id: i.id || 'p-custom',
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      note: i.options
    })),
    subtotal: booking.order!.subtotal || booking.order!.total || 0,
    discount: booking.discount_amount || 0,
    total: booking.grand_total || booking.order!.total || 0,
    status: 'pending',
    payment_method: booking.payment_method === 'at_store' ? 'cash'
      : booking.payment_method === 'vietqr' ? 'vnpay'
      : booking.payment_method === 'card' ? 'card' : 'momo',
    payment_status: 'pending',
    created_at: now
  };
}

/**
 * The booking's voucher re-applied to an edited order. Looked up whatever its status, since this
 * booking already used it; dropped when the new order is under its minimum.
 */
function editedDiscount(booking: BookingRecord, value: number, lines: PricedLine[] = []): { discount: number; dropped: boolean } {
  const wanted = booking.voucher_applied?.code?.toUpperCase();
  if (!wanted) return { discount: 0, dropped: false };
  const wallet: any[] = (db.findUserById(booking.user_id) as any)?.wallet_vouchers || [];
  const v: any = [...wallet, ...shopVouchersAsRecords(booking.shop_id), ...db.getVouchers().filter(x => !x.shop_id)]
    .find((x: any) => String(x.code).toUpperCase() === wanted);
  if (v?.min_order && value < v.min_order) return { discount: 0, dropped: true };
  const discount = v ? Math.round(voucherDiscount(v, value, lines)) : booking.discount_amount || 0;
  if (v && !voucherApplies(v, discount)) return { discount: 0, dropped: true };
  return { discount: Math.min(value, discount), dropped: false };
}

/** An order line priced by the server, for vouchers that give an item. */
type PricedLine = { product_id?: string; price: number; quantity: number };
/**
 * Mobler's own buy-one-get-one only gives an item under this price, in TWD, the standard for now
 * (owner 14/12/2026). Shop vouchers have no such cap: a shop's "free item" gives its item at any price.
 */
const GIFT_ITEM_UNDER = 150;

function voucherDiscount(voucher: any, orderValue: number, lines: PricedLine[] = []): number {
  if (voucher.discount_type === 'percent') return Math.min((orderValue * voucher.discount_value) / 100, voucher.max_discount || 999999);
  if (voucher.discount_type === 'fixed') return voucher.discount_value;
  if (voucher.discount_type === 'bogo') {
    // One unit of an item ordered at least twice (the cheapest such), under the gift cap.
    const prices = lines.filter(l => l.quantity >= 2 && l.price < GIFT_ITEM_UNDER).map(l => l.price);
    return prices.length ? Math.min(...prices) : 0;
  }
  // The gift item must be in the order; lines come from the live menu, so it is on sale.
  if (voucher.discount_type === 'free_item') return lines.find(l => voucher.free_item_id && l.product_id === voucher.free_item_id)?.price || 0;
  return 0;
}
/** A voucher that gives an item but found none to give is refused, not applied for 0 (no use counted). */
const voucherApplies = (v: any, discount: number) => !['bogo', 'free_item'].includes(v.discount_type) || discount > 0;

/**
 * A booking pre-order priced from the shop's live menu (RWD-38): the prices and subtotal the
 * client sends are ignored. undefined without items, null when an item is unknown or off.
 */
function pricedPreorder(shopId: string, raw: any): { items: BookingOrderItem[]; subtotal: number; lines: PricedLine[] } | null | undefined {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) return undefined;
  const menu = db.getShopCollection(shopId, 'menu') as any[];
  const items: BookingOrderItem[] = [];
  const lines: PricedLine[] = [];
  for (const it of raw.items.slice(0, 50).map(sanitizeOrderItem)) {
    // By id; by name for bookings made before items carried their id.
    const p = menu.find(m => (it.id ? m.id === it.id : m.name === it.name) && m.isAvailable !== false && m.stock !== 0);
    if (!p) return null;
    const size = p.allowSizeCustomization ? p.sizeOptions?.find((s: any) => s.sizeCode === it.size) : undefined;
    const base = size ? size.price : p.allowSizeCustomization && p.sizeOptions?.length ? Math.min(...p.sizeOptions.map((s: any) => s.price)) : p.price;
    const extra = (it.addons || []).reduce((t, name) => t + (((p.addonGroups || []) as any[]).flatMap(g => g.options || []).find((o: any) => o.name === name)?.price || 0), 0);
    items.push({ ...it, id: p.id, name: it.name || p.name, price: base + extra });
    lines.push({ product_id: p.id, price: base + extra, quantity: it.quantity });
  }
  return { items, subtotal: lines.reduce((t, l) => t + l.price * l.quantity, 0), lines };
}

export function registerCoreRoutes(app: Express) {
  const authLimiter = rateLimit(20, 60_000);

  // ==================== CUSTOMER ACCOUNTS (customer app) ====================

  app.post('/api/customer/auth/register', authLimiter, async (req: Request, res: Response) => {
    try {
      const { name, email, password } = req.body || {};
      const phone = normalizePhone(req.body?.phone);
      if (!name || !String(name).trim()) return res.status(400).json({ error: 'Vui lòng nhập họ tên' });
      const invalid = validateCredentials(req.body || {});
      if (invalid) return res.status(400).json(invalid);
      if (accountExists('customer', phone, email)) {
        return res.status(409).json({ error: 'Số điện thoại hoặc email này đã có tài khoản khách hàng' });
      }

      const now = new Date().toISOString();
      const user: UserRecord = {
        id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        account_type: 'customer',
        phone,
        email: email ? String(email).trim().toLowerCase() : '',
        password_hash: await hashPassword(String(password)),
        name: String(name).trim(),
        avatar: `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(name)}&backgroundColor=ffd5dc,ffdfbf`,
        title: 'Thám Hiểm Gia',
        location: 'TP. Hồ Chí Minh',
        roles: ['customer'],
        activeRole: 'customer',
        owned_shops: [],
        staff_shops: [],
        badges: [],
        points: 0,
        level: 'New Explorer',
        achievements: { unlocked: {}, updated_at: now },
        wallet_vouchers: [],
        credit: newCustomerCredit(),
        notifyPromos: true,
        notifyBookings: true,
        created_at: now,
        updated_at: now
      };
      db.createUser(user);
      res.status(201).json({ message: 'Tạo tài khoản thành công', token: generateToken(user), user: safeUser(user) });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Lỗi máy chủ' });
    }
  });

  app.post('/api/customer/auth/login', authLimiter, async (req: Request, res: Response) => {
    await loginFor('customer', req, res);
  });

  // ==================== SHOP ACCOUNTS (shop app) ====================

  app.post('/api/shop/auth/register', authLimiter, async (req: Request, res: Response) => {
    try {
      const { owner_name, email, password, shop: shopInput = {} } = req.body || {};
      const phone = normalizePhone(req.body?.phone);
      if (!owner_name || !String(owner_name).trim()) return res.status(400).json({ error: 'Vui lòng nhập tên chủ quán', code: 'OWNER_NAME_REQUIRED' });
      const invalid = validateCredentials(req.body || {});
      if (invalid) return res.status(400).json(invalid);
      if (!email) return res.status(400).json({ error: 'Tài khoản cửa hàng cần email để nhận thông báo', code: 'SHOP_EMAIL_REQUIRED' });
      if (!shopInput.name || !String(shopInput.name).trim()) return res.status(400).json({ error: 'Vui lòng nhập tên quán', code: 'SHOP_NAME_REQUIRED' });
      if (!shopInput.address || !String(shopInput.address).trim()) return res.status(400).json({ error: 'Vui lòng nhập địa chỉ quán', code: 'SHOP_ADDRESS_REQUIRED' });
      if (accountExists('shop', phone, email)) {
        return res.status(409).json({ error: 'Số điện thoại hoặc email này đã có tài khoản cửa hàng', code: 'SHOP_ACCOUNT_EXISTS' });
      }

      const now = new Date().toISOString();
      const userId = `shopusr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const shopId = `shop-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      const cover =
        typeof shopInput.coverImage === 'string' && /^https:\/\//.test(shopInput.coverImage)
          ? shopInput.coverImage
          : 'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?auto=format&fit=crop&q=80&w=800';

      const shopLocation =
        Number.isFinite(Number(shopInput.lat)) && Number.isFinite(Number(shopInput.lng)) && Math.abs(Number(shopInput.lat)) <= 90 && Math.abs(Number(shopInput.lng)) <= 180
          ? { lat: Number(shopInput.lat), lng: Number(shopInput.lng) }
          : undefined;

      // Which clock this shop's deadlines run on, decided once at registration and shown
      // back to the shop with its source so a guess can be corrected. Coordinates first:
      // they are fixed to the building, while the registering IP only says where the owner
      // was sitting — which may be a trip, a VPN, or a mobile network routed elsewhere.
      // The IP lookup is strictly a fallback, is given a short timeout by the module itself,
      // and is wrapped here as well: a geolocation provider having a bad minute must never
      // be the reason a shop cannot open an account.
      let ipHint: { lat: number; lng: number; countryCode: string } | null = null;
      if (!shopLocation) {
        try {
          const forwarded = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim();
          const clientIp = normalizeIp(forwarded || req.socket.remoteAddress || '');
          // On a local or dev setup the caller's IP is private, so the server's own public
          // IP is used instead — the same network the owner is registering from.
          ipHint = await lookupIpLocation(isPrivateIp(clientIp) ? '' : clientIp);
        } catch {
          ipHint = null;
        }
      }
      const tz = resolveShopTimezone({
        coords: shopLocation,
        ipCoords: ipHint,
        ipCountryCode: ipHint?.countryCode,
        fallback: SHOP_TIMEZONE
      });

      const shop: CoffeeShop = {
        id: shopId,
        name: String(shopInput.name).trim(),
        address: String(shopInput.address).trim(),
        distance: '',
        rating: 0,
        reviewCount: 0,
        coverImage: cover,
        images: [cover],
        openingHours: [{ day: 'Hằng ngày', time: String(shopInput.openingHours || '07:00 - 22:00') }],
        moods: [],
        tags: Array.isArray(shopInput.tags) ? shopInput.tags.slice(0, 10).map(String) : [],
        amenities: [],
        styles: [],
        specialModels: [],
        reviews: [],
        phoneNumber: shopInput.phone ? normalizePhone(shopInput.phone) : phone,
        description: shopInput.description ? String(shopInput.description).slice(0, 1000) : '',
        location: shopLocation,
        isPartner: true,
        ownerId: userId,
        // A new shop starts in the platform's default currency and changes it in
        // Regional Preferences; it is never left unset, so no price is ever unlabelled.
        currency_code: DEFAULT_CURRENCY,
        timezone: tz.timezone,
        timezone_source: tz.source,
        // Off until the shop publishes a floor plan with a bookable table.
        bookingSettings: { autoConfirm: false, slotDurationMin: DEFAULT_SLOT_DURATION_MIN, acceptingBookings: false }
      };

      const user: UserRecord = {
        id: userId,
        account_type: 'shop',
        phone,
        email: String(email).trim().toLowerCase(),
        password_hash: await hashPassword(String(password)),
        name: String(owner_name).trim(),
        avatar: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(shop.name)}`,
        title: 'Chủ Quán',
        location: shop.address,
        roles: ['shop_owner'],
        activeRole: 'shop_owner',
        owned_shops: [shopId],
        staff_shops: [],
        badges: [],
        points: 0,
        level: 'Merchant',
        notifyPromos: true,
        notifyBookings: true,
        created_at: now,
        updated_at: now
      };

      db.createShop(shop);
      db.createUser(user);
      res.status(201).json({ message: 'Tạo tài khoản cửa hàng thành công', token: generateToken(user), user: safeUser(user), shop });
    } catch (err: any) {
      // The internal message goes to the log, not the sign-up form: it can name a file
      // path or a database field, and the form shows whatever the server sends.
      console.error('[MOBLER API] shop register failed', err);
      res.status(500).json({ error: 'Không tạo được tài khoản, vui lòng thử lại', code: 'REGISTER_FAILED' });
    }
  });

  app.post('/api/shop/auth/login', authLimiter, async (req: Request, res: Response) => {
    await loginFor('shop', req, res);
  });

  async function loginFor(type: AccountType, req: Request, res: Response) {
    try {
      const { identifier, password } = req.body || {};
      if (!identifier || !password) {
        return res.status(400).json({ error: 'Vui lòng nhập số điện thoại/email và mật khẩu', code: 'LOGIN_FIELDS_REQUIRED' });
      }
      const user = db.findUserByPhoneOrEmail(String(identifier), type);
      const ok = user ? await comparePassword(String(password), user.password_hash) : false;
      if (!user || !ok) {
        const otherType: AccountType = type === 'shop' ? 'customer' : 'shop';
        // Signing in with the other app's account is a different mistake from a wrong
        // password, and the fix is different too, so it gets its own code.
        const wrongApp = !user && !!db.findUserByPhoneOrEmail(String(identifier), otherType);
        const hint = wrongApp
          ? type === 'shop'
            ? ' Thông tin này là tài khoản khách hàng — hãy đăng ký tài khoản cửa hàng riêng.'
            : ' Thông tin này là tài khoản cửa hàng — hãy đăng ký tài khoản khách hàng riêng.'
          : '';
        return res.status(401).json({
          error: `Sai thông tin đăng nhập.${hint}`,
          code: wrongApp ? 'LOGIN_WRONG_APP' : 'LOGIN_BAD_CREDENTIALS'
        });
      }
      // Checked only after the password, so a stranger cannot probe which accounts are locked.
      if (user.disabled) {
        return res.status(403).json({ error: 'Tài khoản đã bị khóa. Vui lòng liên hệ Mobler.', code: 'ACCOUNT_DISABLED' });
      }
      res.json({ message: 'Đăng nhập thành công', token: generateToken(user), user: safeUser(user) });
    } catch (err: any) {
      console.error('[MOBLER API] login failed', err);
      res.status(500).json({ error: 'Không đăng nhập được, vui lòng thử lại', code: 'LOGIN_FAILED' });
    }
  }

  // Old shared endpoints — the two apps now have separate account flows.
  for (const legacy of ['/api/auth/register', '/api/auth/login', '/api/auth/otp/request', '/api/auth/otp/verify', '/api/auth/switch-role', '/api/auth/demo-accounts']) {
    app.all(legacy, (_req, res) =>
      res.status(410).json({ error: 'Endpoint đã ngừng. Dùng /api/customer/auth/* hoặc /api/shop/auth/*', code: 'ENDPOINT_RETIRED' })
    );
  }

  // ==================== SESSION (both apps) ====================

  app.get('/api/auth/me', authenticateToken, (req: AuthRequest, res: Response) => {
    const user = db.findUserById(req.user!.userId);
    if (!user) return res.status(404).json({ error: 'Không tìm thấy người dùng', code: 'USER_NOT_FOUND' });
    const favorites = user.account_type === 'customer' ? db.getUserFavorites(user.id) : [];
    const shops =
      user.account_type === 'shop'
        ? isAdmin(req.user) ? db.getShops() : db.getShops().filter(s => (user.owned_shops || []).includes(s.id))
        : undefined;
    res.json({ user: safeUser(user), favorites, shops });
  });

  app.put('/api/auth/profile', authenticateToken, (req: AuthRequest, res: Response) => {
    const { name, avatar, title, location, email, phone, notifyPromos, notifyBookings } = req.body || {};
    const me = db.findUserById(req.user!.userId);
    if (!me) return res.status(404).json({ error: 'Không tìm thấy người dùng', code: 'USER_NOT_FOUND' });
    // Another account of the SAME type holding this phone/email would make login ambiguous.
    const takenByOther = (id: string) => {
      const u = db.findUserByPhoneOrEmail(id, me.account_type);
      return !!u && u.id !== me.id;
    };
    const updates: Partial<UserRecord> = {};
    if (typeof email === 'string' && email.trim()) {
      const clean = email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(clean)) return res.status(400).json({ error: 'Email không hợp lệ', code: 'EMAIL_INVALID' });
      if (takenByOther(clean)) return res.status(409).json({ error: 'Email này đã được tài khoản khác sử dụng', code: 'EMAIL_TAKEN' });
      updates.email = clean;
    }
    if (typeof phone === 'string' && phone.trim() && normalizePhone(phone) !== me.phone) {
      const clean = normalizePhone(phone);
      if (!PHONE_REGEX.test(clean)) return res.status(400).json({ error: 'Số điện thoại không hợp lệ (VD: 0901234567)', code: 'PHONE_INVALID' });
      if (takenByOther(clean)) return res.status(409).json({ error: 'Số điện thoại này đã được tài khoản khác sử dụng', code: 'PHONE_TAKEN' });
      updates.phone = clean;
    }
    if (typeof avatar === 'string') {
      // Rendered in <img src> for other users too: same rule as menu photos, plus the
      // raster data: URLs the customer app's photo picker produces (no SVG — it can script).
      const a = avatar.trim();
      if (a && !isSafeImage(a) && !/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(a)) {
        return res.status(400).json({ error: 'Ảnh đại diện không hợp lệ', code: 'AVATAR_INVALID' });
      }
      updates.avatar = a;
    }
    if (typeof name === 'string' && name.trim()) updates.name = name.trim();
    if (['vi', 'en', 'zh-TW', 'th'].includes(req.body?.language)) updates.language = req.body.language;
    if (typeof title === 'string') updates.title = title;
    if (typeof location === 'string') updates.location = location;
    if (typeof notifyPromos === 'boolean') updates.notifyPromos = notifyPromos;
    if (typeof notifyBookings === 'boolean') updates.notifyBookings = notifyBookings;
    const updated = db.updateUser(req.user!.userId, updates);
    if (!updated) return res.status(404).json({ error: 'Không thể cập nhật hồ sơ' });
    res.json({ message: 'Cập nhật hồ sơ thành công', user: safeUser(updated) });
  });

  // ==================== REAL-TIME ====================

  app.post('/api/realtime/ticket', authenticateToken, issueTicket);
  app.get('/api/realtime/stream', streamHandler);
  app.get('/api/realtime/stats', (_req, res) => res.json(realtimeStats()));

  // ==================== SHOPS & CATALOG (public) ====================

  app.get('/api/shops', optionalAuthenticateToken, (req: AuthRequest, res: Response) => {
    let shops = db.getShops();
    const { q, mood, style, specialModel, amenity } = req.query;

    if (q && typeof q === 'string') {
      const query = q.toLowerCase().trim();
      shops = shops.filter(
        s =>
          s.name.toLowerCase().includes(query) ||
          s.address.toLowerCase().includes(query) ||
          s.tags?.some(t => t.toLowerCase().includes(query)) ||
          s.moods?.some(m => m.toLowerCase().includes(query)) ||
          s.styles?.some(st => st.toLowerCase().includes(query)) ||
          s.specialModels?.some(sm => sm.toLowerCase().includes(query))
      );
    }
    if (mood && typeof mood === 'string' && mood !== 'all') shops = shops.filter(s => s.moods?.includes(mood as any));
    if (style && typeof style === 'string') shops = shops.filter(s => s.styles?.includes(style as any) || s.primaryStyle === style);
    if (specialModel && typeof specialModel === 'string') {
      shops = shops.filter(s => s.specialModels?.includes(specialModel as any) || s.primaryModel === specialModel);
    }
    if (amenity && typeof amenity === 'string') shops = shops.filter(s => s.amenities?.includes(amenity as any));

    const userFavorites = req.user?.accountType === 'customer' ? db.getUserFavorites(req.user.userId) : [];
    res.json({ shops, total: shops.length, userFavorites });
  });

  app.get('/api/shops/:id', optionalAuthenticateToken, (req: AuthRequest, res: Response) => {
    const shopId = req.params.id;
    const shop = db.getShopById(shopId);
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy quán cà phê' });
    res.json({
      shop,
      products: publicMenu(shopId),
      tables: db.getTablesByShopId(shopId),
      reviews: db.getReviewsByShopId(shopId),
      vouchers: [...shopVouchersAsRecords(shopId), ...db.getVouchers(shopId).filter(v => !v.shop_id)],
      isFavorite: req.user?.accountType === 'customer' ? db.getUserFavorites(req.user.userId).includes(shopId) : false
    });
  });

  /** Live table availability for one day — used by the customer floor plan. */
  app.get('/api/shops/:id/availability', (req: Request, res: Response) => {
    const shop = db.getShopById(req.params.id);
    if (!shop || !shop.isPartner) {
      return res.status(404).json({ error: 'Quán này chưa nhận đặt bàn trực tuyến trên Mobler', code: 'SHOP_NOT_PARTNER' });
    }
    const date = typeof req.query.date === 'string' && DATE_REGEX.test(req.query.date) ? req.query.date : clockForShopRecord(shop).today;
    res.json({ ...buildAvailability(shop, date), accepting_bookings: shop.bookingSettings?.acceptingBookings !== false });
  });

  app.post('/api/shops/:id/reviews', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const shopId = req.params.id;
    const { content, images = [], metrics } = req.body || {};
    /* Only images this server stored. Without the filter, anything the client put in the
       array ended up rendered on a public shop page. Silently dropping the rest keeps a
       well-behaved client working while an abusive one gains nothing. */
    const safeImages: string[] = (Array.isArray(images) ? images : []).filter(isOwnUploadUrl).slice(0, 6);
    const user = db.findUserById(req.user!.userId);
    if (!content) return res.status(400).json({ error: 'Vui lòng nhập nội dung đánh giá' });
    // Only a guest who really showed up may review, and only the shop they showed up at.
    // The check-in itself is proven by a QR scan (see the check-in route), so this closes the
    // loop: no scan → no `arrived` booking → no review.
    //
    // One review per visit: each review records the check-in that earned it, so a guest who
    // came back may review again, while re-posting for the same visit is refused. Without
    // this, one visit allowed unlimited reviews and each one recomputed the shop's rating,
    // letting a single guest move a shop's public score at will.
    const checkedIn = db
      .getBookingsByUserId(req.user!.userId)
      .filter(b => b.shop_id === shopId && hasCheckedIn(b.status));
    if (checkedIn.length === 0) {
      return res.status(403).json({
        error: 'Bạn cần nhận bàn tại quán (quán quét mã QR của bạn) trước khi đánh giá',
        code: 'REVIEW_REQUIRES_CHECKIN'
      });
    }
    const reviewedBookingIds = new Set(
      db.getRawDb().reviews
        .filter((r: any) => r.userId === req.user!.userId && r.shop_id === shopId)
        .map((r: any) => r.booking_id)
        .filter(Boolean)
    );
    const checkIn = checkedIn.find(b => !reviewedBookingIds.has(b.id));
    if (!checkIn) {
      return res.status(409).json({
        error: 'Bạn đã đánh giá lượt ghé quán này rồi',
        code: 'REVIEW_ALREADY_SUBMITTED'
      });
    }
    // Stars are the guest's own choice: no server default that rates a shop 4–5 for them (red-team C2).
    const m = metrics || {};
    if (!['noise', 'seating', 'accuracy'].every(k => Number.isInteger(m[k]) && m[k] >= 1 && m[k] <= 5)) {
      return res.status(400).json({ error: 'Vui lòng chấm sao (1–5) cho đánh giá', code: 'REVIEW_RATING_REQUIRED' });
    }
    const newReview = {
      id: `rev-${Date.now()}`,
      shop_id: shopId,
      booking_id: checkIn.id,
      userId: req.user!.userId,
      userName: user?.name || req.user!.name,
      userAvatar: user?.avatar || 'https://api.dicebear.com/7.x/adventurer/svg?seed=Explorer',
      userSystemBadge: user?.title || 'Thám Hiểm Gia',
      date: 'Vừa xong',
      // Sortable timestamp behind the display string, so per-shop titles can tell when
      // a review requirement was actually met.
      created_at: new Date().toISOString(),
      images: safeImages,
      content,
      likes: 0,
      comments: 0,
      metrics: { noise: m.noise, seating: m.seating, accuracy: m.accuracy }
    };
    db.addReview(newReview as any);
    publish([topics.shop(shopId)], 'review', { action: 'created', review: newReview });
    const achAfterReview = syncUserAchievements(req.user!.userId);
    // Always publish, not only on an unlock: writing the review itself earns points, and
    // the progress bar has to show them.
    publish([topics.user(req.user!.userId)], 'achievement', {
      unlocked: achAfterReview.newlyUnlocked,
      stats: achAfterReview.stats,
      points: achAfterReview.points,
      pointsEarned: achAfterReview.pointsEarned,
      rankedUp: achAfterReview.rankedUp,
      reason: 'review',
      rank: getUserRank(req.user!.userId)
    });
    res.status(201).json({
      message: 'Đăng đánh giá thành công',
      review: newReview,
      achievements_unlocked: achAfterReview.newlyUnlocked,
      points_earned: achAfterReview.pointsEarned,
      points: achAfterReview.points,
      ranked_up: achAfterReview.rankedUp,
      rank: getUserRank(req.user!.userId)
    });
  });

  /* Photo a guest attaches to a review. Mirrors the shop-side upload — same types, same
     3 MB cap, same storage driver — but keyed to the signed-in customer, and rate limited
     because this is the one write a logged-in guest can repeat freely. The response is a
     URL; the review route then accepts only URLs this produced (isOwnUploadUrl). */
  const CUSTOMER_IMAGE_TYPES: Record<string, string> =
    { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const MAX_REVIEW_IMAGE_BYTES = 3 * 1024 * 1024;

  app.post(
    '/api/me/uploads',
    authenticateToken,
    requireAccount('customer'),
    rateLimit(20, 60_000),
    (req: AuthRequest, res: Response) => {
      const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.dataUrl || ''));
      if (!m || !CUSTOMER_IMAGE_TYPES[m[1]]) {
        return res.status(400).json({ error: 'Chỉ nhận ảnh JPG, PNG hoặc WEBP', code: 'UPLOAD_BAD_TYPE' });
      }
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > MAX_REVIEW_IMAGE_BYTES) {
        return res.status(413).json({ error: 'Ảnh tối đa 3MB', code: 'UPLOAD_TOO_LARGE' });
      }
      const name = `review-${req.user!.userId.replace(/[^a-z0-9-]/gi, '')}-` +
        `${nodeCrypto.randomBytes(8).toString('hex')}.${CUSTOMER_IMAGE_TYPES[m[1]]}`;
      storage().put(name, buf, m[1])
        .then(({ url }) => res.status(201).json({ url }))
        .catch(err => {
          console.error('[MOBLER API] review upload failed', err);
          res.status(502).json({ error: 'Không lưu được ảnh, vui lòng thử lại', code: 'UPLOAD_FAILED' });
        });
    }
  );

  /* ---------- review social: like + comment ----------
     `likes` and `comments` were plain counters, so nothing recorded WHO acted: a like
     could not be undone and could be repeated forever. Both are now derived from the
     people who acted — liked_by holds user ids, comment_list holds the comments — and
     the counters are kept in step for any client still reading them. */

  /** Shape a stored review for a viewer: counts, their own like state, and comments. */
  const publicReview = (r: any, viewerId?: string) => ({
    ...r,
    likes: Array.isArray(r.liked_by) ? r.liked_by.length : (r.likes || 0),
    likedByMe: !!viewerId && Array.isArray(r.liked_by) && r.liked_by.includes(viewerId),
    comment_list: Array.isArray(r.comment_list) ? r.comment_list : [],
    comments: Array.isArray(r.comment_list) ? r.comment_list.length : (r.comments || 0)
  });

  const findReview = (id: string) =>
    db.getRawDb().reviews.find((r: any) => String(r.id) === String(id));

  app.post('/api/reviews/:id/like', authenticateToken, requireAccount('customer'), rateLimit(60, 60_000), (req: AuthRequest, res: Response) => {
    const review = findReview(req.params.id);
    if (!review) return res.status(404).json({ error: 'Không tìm thấy đánh giá', code: 'REVIEW_NOT_FOUND' });
    const me = req.user!.userId;
    if (review.userId === me) return res.status(403).json({ error: 'Không thể tự thích đánh giá của mình', code: 'SELF_LIKE' }); // red-team C1
    const liked = Array.isArray(review.liked_by) ? review.liked_by : [];
    // Toggle by identity, never by incrementing — a double tap must land back where it started.
    review.liked_by = liked.includes(me) ? liked.filter((u: string) => u !== me) : [...liked, me];
    review.likes = review.liked_by.length;
    db.saveDatabase();
    publish([topics.shop(review.shop_id)], 'review', { action: 'liked', review: publicReview(review) });
    res.json({ likes: review.likes, likedByMe: review.liked_by.includes(me) });
  });

  app.post('/api/reviews/:id/comments', authenticateToken, requireAccount('customer'), rateLimit(20, 60_000), (req: AuthRequest, res: Response) => {
    const review = findReview(req.params.id);
    if (!review) return res.status(404).json({ error: 'Không tìm thấy đánh giá', code: 'REVIEW_NOT_FOUND' });
    const content = String(req.body?.content || '').trim();
    if (!content) return res.status(400).json({ error: 'Vui lòng nhập nội dung bình luận', code: 'COMMENT_EMPTY' });
    if (content.length > 500) return res.status(400).json({ error: 'Bình luận tối đa 500 ký tự', code: 'COMMENT_TOO_LONG' });
    const user = db.findUserById(req.user!.userId);
    const comment = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: req.user!.userId,
      userName: user?.name || req.user!.name,
      userAvatar: user?.avatar || '',
      content,
      created_at: new Date().toISOString()
    };
    review.comment_list = [...(Array.isArray(review.comment_list) ? review.comment_list : []), comment];
    review.comments = review.comment_list.length;
    db.saveDatabase();
    publish([topics.shop(review.shop_id)], 'review', { action: 'commented', review: publicReview(review) });
    res.status(201).json({ comment, comments: review.comments });
  });

  /** Reviews of one shop, with the viewer's own like state when signed in. */
  app.get('/api/shops/:id/reviews', optionalAuthenticateToken, (req: AuthRequest, res: Response) => {
    const list = db.getReviewsByShopId(req.params.id) as any[];
    res.json({ reviews: list.map(r => publicReview(r, req.user?.userId)) });
  });

  /** The guest's own check-in diary: every review they wrote, newest first. */
  app.get('/api/me/reviews', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const me = req.user!.userId;
    const mine = db.getRawDb().reviews
      .filter((r: any) => r.userId === me)
      .sort((a: any, b: any) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    res.json({
      reviews: mine.map((r: any) => {
        const shop = db.getShopById(r.shop_id);
        return {
          ...publicReview(r, me),
          shop_name: shop?.name || '',
          shop_address: shop?.address || '',
          shop_image: shop?.coverImage || shop?.images?.[0] || ''
        };
      })
    });
  });

  app.post('/api/shops/:id/favorites', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    res.json(db.toggleFavorite(req.user!.userId, req.params.id));
  });

  app.get('/api/me/favorites', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const favoriteIds = db.getUserFavorites(req.user!.userId);
    res.json({ favorites: db.getShops().filter(s => favoriteIds.includes(s.id)) });
  });

  // ==================== ACHIEVEMENTS & REWARDS (customer) ====================

  app.get('/api/me/achievements', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const sync = syncUserAchievements(req.user!.userId); // ensure anything already earned is granted
    res.json({
      achievements: getUserAchievements(req.user!.userId),
      stats: { ...sync.stats, reviews_total: db.getRawDb().reviews.filter((r: any) => r.userId === req.user!.userId).length },
      total: ACHIEVEMENTS.length,
      achieved: getUserAchievements(req.user!.userId).filter(a => a.achieved).length,
      points: db.findUserById(req.user!.userId)?.points || 0,
      rank: getUserRank(req.user!.userId)
    });
  });

  app.get('/api/me/shop-loyalty', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    res.json({ shops: getShopLoyalty(req.user!.userId) });
  });

  app.get('/api/me/rewards', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const user = db.findUserById(req.user!.userId);
    if (!user) return res.status(404).json({ error: 'Không tìm thấy người dùng' });
    const vouchers = expireAndListWalletVouchers(user);
    db.updateUser(user.id, { wallet_vouchers: vouchers } as any);
    res.json({ points: user.points || 0, badges: user.badges || [], vouchers });
  });

  // ==================== CUSTOMER BOOKINGS ====================

  app.get('/api/me/bookings', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const bookings = db
      .getBookingsByUserId(req.user!.userId)
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    res.json({ bookings });
  });

  app.post('/api/bookings', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    try {
      const body = req.body || {};
      const { shop_id, date, time, note, order, payment_method } = body;
      // No shop can switch a deposit on and nothing collects one: the client's deposit_fee is ignored (red-team D0).
      const deposit_fee = 0;
      // Discounts are recomputed on the server from a real, usable voucher.
      const priced = pricedPreorder(String(shop_id || ''), order);
      if (priced === null) return res.status(400).json({ error: 'Món không tồn tại hoặc đang tắt', code: 'PRODUCT_NOT_FOUND' });
      let voucher_applied: any = undefined;
      let discount_amount = 0;
      if (body.voucher_applied?.code) {
        const orderValue = priced?.subtotal || 0;
        const refused = voucherRefusal(body.voucher_applied.code, String(shop_id || ''), req.user!.userId, orderValue, priced?.lines);
        if (refused) return res.status(409).json({ ...refused, detail: { ...refused.detail, total: orderValue } });
        const v = resolveVoucher(body.voucher_applied.code, String(shop_id || ''), req.user!.userId)!;
        discount_amount = Math.round(Math.min(voucherDiscount(v, orderValue, priced?.lines), orderValue)); // never more than the order (D5)
        voucher_applied = { code: v.code, discount: discount_amount, label: v.title };
      }
      const guests = Math.max(1, Math.min(50, Number(body.guests) || 2));
      const shop = db.getShopById(String(shop_id || ''));
      const user = db.findUserById(req.user!.userId);

      if (!shop || !shop.isPartner) {
        return res.status(404).json({ error: 'Quán này chưa nhận đặt bàn trực tuyến trên Mobler', code: 'SHOP_NOT_PARTNER' });
      }
      if (shop.bookingSettings?.acceptingBookings === false) {
        return res.status(409).json({ error: 'Quán đang tạm ngưng nhận đặt bàn trực tuyến', code: 'SHOP_PAUSED' });
      }
      // Credit score v3, behind CREDIT_SCORE_ENFORCE (off by default). The message never states
      // the score: it is not shown to the customer.
      // TODO(credit): every booking is `free` until a payment provider exists, so at ≤ 50 this
      // blocks ALL booking. Do not enable the flag before prepaid booking ships.
      const creditBlock = creditBlockFor(req.user!.userId, DEFAULT_PAYMENT_TIER);
      if (creditBlock) {
        return res.status(403).json({ error: 'Tài khoản của bạn tạm thời chưa thể đặt bàn miễn phí. Vui lòng liên hệ quán.', code: creditBlock });
      }
      if (!DATE_REGEX.test(String(date)) || !TIME_REGEX.test(String(time))) {
        return res.status(400).json({ error: 'Ngày hoặc giờ đặt bàn không hợp lệ' });
      }

      const availability = buildAvailability(shop, date);
      if (date < availability.shop_today) {
        return res.status(400).json({ error: 'Không thể đặt bàn cho ngày đã qua', code: 'DATE_PAST' });
      }
      /**
       * A time that has already gone by is refused here, before any table is looked at.
       *
       * Left to the table checks below, the same request comes back as SLOT_TAKEN ("someone
       * just took this table") or FULLY_BOOKED ("the shop is full") — both untrue, and both
       * send the guest hunting for another table when what they need is another time.
       */
      if (isSlotInPast(availability, String(time))) {
        return res.status(409).json({
          error: `Giờ ${time} hôm nay đã qua (ở quán hiện là ${availability.shop_now}). Vui lòng chọn giờ muộn hơn hoặc ngày khác.`,
          code: 'SLOT_PAST',
          availability
        });
      }

      /**
       * Idempotency for a repeated submit.
       *
       * A double-tapped button, or a request the browser retried after a dropped
       * connection, arrives as two identical POSTs. The slot-clash check below does not stop
       * them when no table was asked for: the server auto-assigns, so each copy quietly
       * takes a different table and the guest ends up holding several tables for one visit.
       *
       * So an identical request from the same guest is answered with the booking it already
       * made, instead of creating another. "Identical" is judged by what the client actually
       * sent: same shop, date and time, and the same table intent —
       *   - a request naming a table matches only a live booking on THAT table, because
       *     asking for a different table is a deliberate, distinguishable choice (a large
       *     party may genuinely need two tables, and the clash check still guards each one);
       *   - a request naming no table matches any live booking of this guest in that slot,
       *     since a repeat of it carries nothing to tell the copies apart. A guest who
       *     really wants a second table in the same slot picks one explicitly.
       *
       * Node serves requests on one thread and this runs in the same tick as the insert
       * below, so even simultaneous copies are resolved in order.
       */
      const requestedTableId = body.table_id ? String(body.table_id) : undefined;
      const existing = db.getBookingsByUserId(req.user!.userId).find(b =>
        b.shop_id === shop.id &&
        b.date === date &&
        b.time === String(time) &&
        isActiveBooking(b.status) &&
        (requestedTableId ? b.table_id === requestedTableId : true)
      );
      if (existing) {
        return res.status(200).json({
          message: 'Yêu cầu đặt bàn này đã được gửi trước đó',
          booking: existing,
          duplicate: true
        });
      }

      // Pick the requested table, or auto-assign the smallest free table that fits the party.
      let tableId: string | undefined = body.table_id ? String(body.table_id) : undefined;
      if (tableId) {
        const picked = availability.tables.find(t => t.id === tableId);
        if (!picked) return res.status(400).json({ error: 'Bàn không tồn tại', code: 'TABLE_NOT_FOUND' });
        if (!fitsParty(picked, guests)) {
          return res.status(409).json({
            error: `Bàn này dành cho ${picked.seats_min}–${picked.seats_max} khách`,
            code: 'TABLE_PARTY_SIZE',
            detail: { seats_min: picked.seats_min, seats_max: picked.seats_max },
            availability
          });
        }
        if (!isTableFree(availability, tableId, time)) {
          return res.status(409).json({
            error: 'Bàn này vừa có người đặt hoặc không còn trống vào giờ này. Vui lòng chọn bàn/giờ khác.',
            code: 'SLOT_TAKEN',
            availability
          });
        }
      } else {
        tableId = [...availability.tables]
          .filter(t => fitsParty(t, guests))
          .sort((a, b) => a.seats_max - b.seats_max)
          .find(t => isTableFree(availability, t.id, time))?.id;
        if (!tableId) {
          return res.status(409).json({ error: 'Quán đã kín chỗ vào giờ này', code: 'FULLY_BOOKED', availability });
        }
      }

      const table = db.getTable(shop.id, tableId);
      const now = new Date().toISOString();
      const autoConfirm = !!shop.bookingSettings?.autoConfirm;
      const status: BookingStatus = autoConfirm ? 'confirmed' : 'pending';

      const booking: BookingRecord = {
        id: generateBookingId(),
        shop_id: shop.id,
        shop_name: shop.name,
        shop_address: shop.address,
        shop_image: shop.coverImage || shop.images?.[0] || '',
        shop_phone: shop.phoneNumber,
        user_id: req.user!.userId,
        user_name: user?.name || req.user!.name,
        user_phone: user?.phone || req.user!.phone,
        table_id: tableId,
        table_name: table?.code || tableId,
        date,
        time,
        guests,
        status,
        // Same rule as the order below: the currency is fixed at the moment the amounts
        // are agreed, so a later change to the shop's setting cannot restate them.
        currency_code: toCurrencyCode(shop.currency_code),
        // Stamped by the server, never read from the request: a client sending `prepaid`
        // would be asserting a payment nothing here can verify. Until a provider is wired
        // up every booking is free, and the no-show rules read this field to know it.
        payment_tier: DEFAULT_PAYMENT_TIER,
        note: note ? String(note).slice(0, 500) : undefined,
        // Trust boundary: the client sends whatever it likes, so keep only known fields and
        // store the RAW option values. A pre-joined sentence would freeze the guest's
        // language into the order, and the shop could never show it in its own.
        order: priced ? { items: priced.items, subtotal: priced.subtotal, total: priced.subtotal } : undefined,
        voucher_applied,
        payment_method: payment_method ? String(payment_method) : 'at_store',
        // No payment provider callback is wired up here. A chosen online method is not
        // proof that money was received; only the shop can settle it after confirmation.
        payment_status: payment_method && payment_method !== 'at_store' ? 'pending_online' : 'pending_store',
        deposit_fee,
        discount_amount,
        grand_total: Math.max(0, (priced?.subtotal || 0) - discount_amount),
        status_history: [
          { status: 'pending', at: now, by: 'customer' },
          ...(autoConfirm ? [{ status: 'confirmed' as BookingStatus, at: now, by: 'system' as const }] : [])
        ],
        created_at: now,
        updated_at: now
      };

      db.createBooking(booking);

      if (booking.order) db.createOrder(bookingOrder(booking, shop, now));

      // If a personal reward voucher was applied, mark it used so it can't be reused.
      const appliedCode = booking.voucher_applied?.code;
      if (appliedCode) {
        const u = db.findUserById(req.user!.userId);
        const wallet = u ? expireAndListWalletVouchers(u) : [];
        const pv = wallet.find((v: PersonalVoucher) => v.status === 'active' && v.code.toUpperCase() === appliedCode.toUpperCase());
        if (pv && u) {
          pv.status = 'used';
          pv.used_at = new Date().toISOString();
          db.updateUser(u.id, { wallet_vouchers: wallet } as any);
        } else {
          // shortcut: a later cancel does not give the use back; add a decrement if shops ask.
          consumeShopVoucher(booking.shop_id, appliedCode);
        }
      }

      broadcastBooking('created', booking);
      // The shop decides for itself what to do with a customer's record, so it is told
      // the history rather than having the platform act on it.
      const rel = reliabilityOf(booking.user_id);
      notifyShopStaff(shop.id, {
        type: 'booking',
        event: 'shop_booking_new',
        params: {
          _auto: autoConfirm ? 'yes' : 'no', guest: booking.user_name, guests: booking.guests, time: booking.time, date: booking.date,
          ...(rel.noShows > 0 ? { _history: 'has', no_shows: rel.noShows, days: rel.windowDays } : {})
        }
      });
      // Missions only progress on a COMPLETED check-in, so creating a booking grants no points.
      // We still recompute in case a mission's reward was pending from earlier activity.
      const ach = syncUserAchievements(req.user!.userId);
      res.status(201).json({
        message: autoConfirm ? 'Đặt bàn thành công!' : 'Đã gửi yêu cầu đặt bàn, chờ quán xác nhận',
        booking,
        achievements_unlocked: ach.newlyUnlocked,
        rank: getUserRank(req.user!.userId)
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Lỗi đặt bàn' });
    }
  });

  app.put('/api/bookings/:id/cancel', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || booking.user_id !== req.user!.userId) {
      return res.status(404).json({ error: 'Không tìm thấy thông tin đặt bàn' });
    }
    if (booking.status !== 'pending' && booking.status !== 'confirmed') {
      return res.status(409).json({ error: 'Lịch đặt này không thể hủy nữa' });
    }
    const updated = db.setBookingStatus(booking.id, 'cancelled', 'customer', req.body?.reason);
    creditOnCustomerCancel(booking);
    // A cancelled reservation cannot leave its unpaid pre-order in shop revenue.
    for (const order of db.getOrdersByShopId(booking.shop_id)) {
      if (order.booking_id !== booking.id || isSettledOrder(order)) continue;
      const cancelledOrder = db.updateOrderStatus(order.id, 'cancelled', `customer:${req.user!.userId}`, 'booking cancelled');
      if (cancelledOrder) publish([topics.user(booking.user_id)], 'order', { action: 'updated', order: cancelledOrder });
    }
    broadcastBooking('updated', updated!);

    /**
     * Tell the shop, durably.
     *
     * `broadcastBooking` only reaches a screen that is open at this second. A table coming
     * free is exactly the kind of thing the shop needs to find out about later too — the
     * shift that starts at six, the tablet that was asleep, the owner checking from home.
     * Without this the customer-cancel path was the quietest way a confirmed table could
     * disappear: a no-show at least writes "Bàn được nhả tự động" into the shop's inbox,
     * while cancelling wrote nothing at all.
     *
     * The timing is stated because it is the first thing the staff will want to know, and
     * it is measured on the SHOP's clock, not the server's or the guest's.
     */
    const clock = clockForShop(booking.shop_id);
    const minutesAway = timeToMinutes(updated!.time) - timeToMinutes(clock.now);
    const when = updated!.date > clock.today ? 'later' : updated!.date < clock.today ? 'past' : minutesAway >= 0 ? 'before' : 'after';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
    notifyShopStaff(updated!.shop_id, {
      type: 'booking',
      event: 'shop_booking_cancelled',
      params: {
        guest: updated!.user_name, time: updated!.time, date: updated!.date, minutes: Math.abs(minutesAway), _when: when,
        ...(updated!.table_name ? { _table: 'has', table: updated!.table_name } : {}),
        ...(reason ? { _reason: 'has', reason } : {})
      }
    });

    res.json({ message: 'Đã hủy lịch đặt bàn', booking: updated });
  });

  /**
   * "I'm on my way." One extension per booking, so a customer who is genuinely late
   * does not lose the table — and so the shop can see they are still coming.
   */
  app.post('/api/me/bookings/:id/running-late', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || booking.user_id !== req.user!.userId) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt' });
    }
    if (booking.status !== 'confirmed') {
      return res.status(409).json({ error: 'Chỉ báo trễ được với đơn đã được quán xác nhận' });
    }
    if (booking.late_extension_min) {
      return res.status(409).json({ error: 'Bạn đã báo trễ cho đơn này rồi' });
    }
    const updated = db.updateBooking(booking.id, { late_extension_min: RUNNING_LATE_EXTENSION_MIN })!;
    broadcastBooking('updated', updated);
    notifyShopStaff(updated.shop_id, {
      type: 'booking',
      event: 'shop_guest_running_late',
      params: { guest: updated.user_name, time: updated.time, minutes: RUNNING_LATE_EXTENSION_MIN }
    });
    res.json({
      message: `Đã báo quán, bàn được giữ thêm ${RUNNING_LATE_EXTENSION_MIN} phút`,
      booking: updated,
      extended_min: RUNNING_LATE_EXTENSION_MIN
    });
  });

  // ==================== NOTIFICATIONS ====================

  app.get('/api/me/notifications', authenticateToken, (req: AuthRequest, res: Response) => {
    const limit = Number(req.query.limit) || 50;
    res.json({ notifications: listNotifications(req.user!.userId, limit), unread: countUnread(req.user!.userId) });
  });

  app.post('/api/me/notifications/:id/read', authenticateToken, (req: AuthRequest, res: Response) => {
    const changed = markRead(req.user!.userId, req.params.id);
    res.json({ changed, unread: countUnread(req.user!.userId) });
  });

  app.post('/api/me/notifications/read-all', authenticateToken, (req: AuthRequest, res: Response) => {
    const changed = markAllRead(req.user!.userId);
    res.json({ changed, unread: 0 });
  });

  // The public half of the VAPID pair is meant to be handed out; the private half
  // never leaves the server.
  app.get('/api/push/key', (_req: Request, res: Response) => {
    res.json({ enabled: isPushEnabled(), publicKey: vapidPublicKey() });
  });

  app.post('/api/me/push/subscribe', authenticateToken, (req: AuthRequest, res: Response) => {
    if (!isPushEnabled()) return res.status(503).json({ error: 'Máy chủ chưa bật thông báo đẩy' });
    const ok = saveSubscription(req.user!.userId, req.body?.subscription || req.body);
    if (!ok) return res.status(400).json({ error: 'Đăng ký thông báo không hợp lệ' });
    res.status(201).json({ message: 'Đã bật thông báo đẩy' });
  });

  app.post('/api/me/push/unsubscribe', authenticateToken, (req: AuthRequest, res: Response) => {
    const endpoint = String(req.body?.endpoint || '');
    if (!endpoint) return res.status(400).json({ error: 'Thiếu endpoint' });
    res.json({ removed: removeSubscription(req.user!.userId, endpoint) });
  });

  // ==================== CUSTOMER ORDERS ====================

  app.get('/api/me/orders', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    res.json({ orders: db.getOrdersByUserId(req.user!.userId) });
  });

  app.post('/api/orders', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const { shop_id, table_id, items, voucher_code, note, payment_method = 'momo' } = req.body || {};
    const shop = db.getShopById(shop_id);
    const user = db.findUserById(req.user!.userId);
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy quán' });
    if (!Array.isArray(items) || !items.length || items.length > 100) return res.status(400).json({ error: 'Vui lòng chọn món để đặt hàng', code: 'MENU_ITEMS_INVALID' });

    // Prices come from the shop's menu (what a guest can see), never from the request.
    const menu = db.getShopCollection(shop.id, 'menu') as any[];
    const formattedItems: OrderRecord['items'] = [];
    for (const it of items) {
      const product = menu.find(m => m.id === (it?.id || it?.product_id) && m.isAvailable && m.stock !== 0);
      const quantity = Number(it?.quantity ?? 1);
      if (!product || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return res.status(400).json({ error: 'Món không tồn tại hoặc đang tắt', code: 'PRODUCT_NOT_FOUND' });
      }
      const opts = it.selected_options || {};
      const size = product.allowSizeCustomization ? product.sizeOptions?.find((s: any) => s.sizeCode === opts.size) : undefined;
      const pick = (allowed: boolean, list: string[] | undefined, v: unknown) => (allowed && typeof v === 'string' && list?.includes(v) ? v : undefined);
      const extras = pickAddons(product.addonGroups, it.addons);
      if (!extras) return res.status(400).json({ error: 'Món thêm không hợp lệ', code: 'ADDONS_INVALID', detail: { item: product.name } });
      formattedItems.push({
        product_id: product.id,
        name: nameWithAddons(size ? `${product.name} (${size.name})` : product.name, extras.addons),
        // A size price is the full price at that size; without a size, the lowest one (= what the menu shows).
        price: extras.extra + (size ? size.price : product.allowSizeCustomization && product.sizeOptions?.length ? Math.min(...product.sizeOptions.map((s: any) => s.price)) : product.price),
        quantity,
        selected_options: {
          size: size?.sizeCode,
          sugar: pick(product.allowSugarCustomization, product.sugarOptions, opts.sugar),
          ice: pick(product.allowIceCustomization, product.iceOptions, opts.ice),
          ...(extras.addons.length ? { addons: extras.addons } : {})
        },
        note: typeof it.note === 'string' ? it.note.slice(0, 200) : undefined
      });
    }
    const subtotal = formattedItems.reduce((s, i) => s + i.price * i.quantity, 0);

    let discount = 0;
    let appliedCode: string | undefined;
    if (voucher_code) {
      // Reward vouchers are for bookings; an app order takes shop and Mobler codes.
      const refused = voucherRefusal(voucher_code, shop.id, req.user!.userId, subtotal, formattedItems, false);
      if (refused) return res.status(409).json({ ...refused, detail: { ...refused.detail, total: subtotal } });
      const voucher = resolveVoucher(String(voucher_code), shop.id, req.user!.userId)!;
      discount = Math.round(Math.min(voucherDiscount(voucher, subtotal, formattedItems), subtotal));
      appliedCode = voucher.code;
    }

    const newOrder: OrderRecord = {
      id: `ord-${Date.now()}`,
      // Stamped at creation, never looked up later: this is what keeps a shop's currency
      // change from silently restating the value of past orders.
      currency_code: toCurrencyCode(shop.currency_code),
      order_code: db.nextOrderCode(shop.id, 'MOBLER-ORD'),
      shop_id,
      shop_name: shop.name,
      user_id: req.user!.userId,
      user_name: user?.name || req.user!.name,
      table_id,
      // The voucher belongs to the order, and the order to the party at that table: it follows them on a move (owner 14/12/2026).
      ...(typeof table_id === 'string' && sessionAtTable(shop.id, table_id) ? { session_id: sessionAtTable(shop.id, table_id)!.id } : {}),
      items: formattedItems,
      subtotal,
      discount,
      total: Math.max(0, subtotal - discount),
      status: 'pending',
      payment_method,
      // The customer selected a method, but this app has no provider callback to verify
      // settlement. Leave the order unpaid until the shop confirms the funds arrived.
      payment_status: 'pending',
      voucher_code: appliedCode,
      note,
      created_at: new Date().toISOString()
    };
    db.createOrder(newOrder);
    if (appliedCode) consumeShopVoucher(shop.id, appliedCode);
    publish([topics.shop(shop_id)], 'order', { action: 'created', order: newOrder });
    res.status(201).json({ message: 'Đặt món thành công', order: newOrder });
  });

  // ==================== VOUCHERS ====================

  app.get('/api/vouchers', (req: Request, res: Response) => {
    const { shopId } = req.query;
    const id = typeof shopId === 'string' ? shopId : undefined;
    const shopOwned = id ? shopVouchersAsRecords(id) : db.getShops().flatMap(s => shopVouchersAsRecords(s.id));
    // System-wide promotions (no shop) + vouchers each shop created itself.
    res.json({ vouchers: [...shopOwned, ...db.getVouchers().filter(v => !v.shop_id)] });
  });

  app.post('/api/vouchers/validate', optionalAuthenticateToken, (req: AuthRequest, res: Response) => {
    const { code, shop_id, order_value = 0, items } = req.body || {};
    if (!code) return res.status(400).json({ error: 'Vui lòng cung cấp mã voucher' });
    const userId = req.user?.accountType === 'customer' ? req.user.userId : undefined;
    const priced = shop_id ? pricedPreorder(String(shop_id), { items }) : undefined;
    const refused = voucherRefusal(code, String(shop_id || ''), userId, Number(order_value) || 0, priced?.lines || []);
    if (refused) return res.status(['VOUCHER_MIN_ORDER', 'VOUCHER_NO_GIFT_ITEM'].includes(refused.code) ? 400 : 404).json(refused);
    const voucher = resolveVoucher(code, shop_id, userId)!;
    res.json({ valid: true, voucher, calculatedDiscount: Math.round(voucherDiscount(voucher, Number(order_value) || 0, priced?.lines)) });
  });

  /**
   * The vouchers this customer should be OFFERED at this shop.
   *
   * Until now the only way to use a voucher was to already know its code, so a shop could
   * aim one at a tier and nobody in that tier would ever hear about it: `targetAudiences`
   * was written to the database and read by nothing.
   *
   * Since 15/12/2026 the audience is also a gate (owner, red-team D1): a code aimed at another
   * group is refused with VOUCHER_NOT_FOR_YOU, so a shared code does nothing (see voucherOpenTo).
   *
   * The customer's own wallet vouchers are included: those are already theirs, they were
   * just as invisible, and the question this list answers is "what can I use here".
   */
  app.get('/api/shops/:id/my-vouchers', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const shop = db.getShopById(req.params.id);
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });

    const orderValue = Number(req.query.order_value) || 0;
    // getShopLoyalty only lists shops with at least one completed visit, so a first-time
    // guest legitimately has no entry — segmentOfCustomer reads that as 'new_customers'.
    const loyalty = getShopLoyalty(req.user!.userId).find(l => l.shop_id === shop.id);
    const segment = segmentOfCustomer(loyalty);

    const offered = shopVouchersAsRecords(shop.id).filter((v: any) =>
      voucherTargetsSegment(
        { target_audiences: v.target_audiences, target_audience: v.target_audience, apply_to_all_customers: v.apply_to_all_customers },
        segment
      )
    );

    const user = db.findUserById(req.user!.userId);
    const personal = user
      ? expireAndListWalletVouchers(user)
          .filter((v: PersonalVoucher) => v.status === 'active' && (!(v as any).shop_id || (v as any).shop_id === shop.id))
          .map(v => ({ ...v, personal: true }))
      : [];

    const withDiscount = [...personal, ...offered].map((v: any) => ({
      ...v,
      // What it is worth on the order as it stands, so the app can say "−30 NT$" rather
      // than "10%" and leave the guest to work it out. 0 while the minimum is unmet.
      calculated_discount:
        v.min_order && orderValue < v.min_order ? 0 : Math.round(voucherDiscount(v, orderValue)),
      meets_min_order: !v.min_order || orderValue >= v.min_order
    }));

    res.json({ segment, tier_id: loyalty?.tierId || null, visits: loyalty?.visits || 0, vouchers: withDiscount });
  });

  // ==================== SHOP APP (merchant) API ====================
  registerShopDataRoutes(app);
  registerStaffRoutes(app);
  registerFloorPlanRoutes(app);
  registerComplaintRoutes(app);
  registerSessionRoutes(app, { completeBooking, slotMinutes: shopId => slotDuration(db.getShopById(shopId)) });

  const shopOnly = [authenticateToken, requireAccount('shop')] as const;

  app.get('/api/merchant/shops', ...shopOnly, (req: AuthRequest, res: Response) => {
    const shops = isAdmin(req.user) ? db.getShops() : db.getShops().filter(s => req.user!.owned_shops.includes(s.id));
    res.json({ shops });
  });

  // async: a picked address is geocoded before the shop is saved, so the response already
  // carries the point the customer app will place it at.
  app.put('/api/merchant/shops/:id', ...shopOnly, requireShopAccess(), async (req: AuthRequest, res: Response) => {
    const allowed = ['name', 'address', 'phoneNumber', 'website', 'description', 'coverImage', 'images', 'openingHours', 'tags', 'amenities'] as const;
    const updates: Partial<CoffeeShop> = {};
    for (const key of allowed) if (key in (req.body || {})) (updates as any)[key] = req.body[key];

    // The cover and the gallery are rendered in <img src> on the public shop page, so they
    // are filtered the same way menu photos already are: an outside https:// address, or a
    // path this server handed back from an upload. A `javascript:` or `data:` URL stored
    // here would run in every visitor's browser, and the shop account is not trusted with
    // that. An unusable cover is dropped rather than saved, so the field simply stays as it
    // was instead of leaving a broken image on the page.
    if ('coverImage' in updates) {
      const cover = String(updates.coverImage ?? '').trim();
      if (cover && isSafeImage(cover)) updates.coverImage = cover;
      else delete (updates as any).coverImage;
    }
    // ISO 4217, and only the four the product supports. An unknown code would be stored
    // and then read back by every price on the dashboard, so it is refused here rather
    // than defaulted — a shop that sends nonsense keeps the currency it had.
    if ('currency_code' in (req.body || {})) {
      if (isCurrencyCode(req.body.currency_code)) (updates as any).currency_code = req.body.currency_code;
      else return res.status(400).json({ error: 'Mã tiền tệ không hợp lệ', code: 'BAD_CURRENCY' });
    }
    if ('images' in updates) {
      updates.images = (Array.isArray(updates.images) ? updates.images : [])
        .map(i => String(i ?? '').trim())
        .filter(i => i && isSafeImage(i))
        .filter((i, idx, all) => all.indexOf(i) === idx)   // the carousel should not repeat a photo
        .slice(0, MAX_SHOP_IMAGES);
    }
    const loc = req.body?.location;
    if (loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng)) && Math.abs(Number(loc.lat)) <= 90 && Math.abs(Number(loc.lng)) <= 180) {
      updates.location = { lat: Number(loc.lat), lng: Number(loc.lng) };
      updates.location_source = 'device';
    }
    const current = db.getShopById(req.params.id);

    /**
     * A picked address: country + level 1 + level 2 + whatever the shop typed.
     *
     * The ids are checked against the division data and the NAMES are taken from there, never
     * from the request — otherwise the line a customer reads is whatever the client chose to
     * send. The single `address` line every screen renders is composed here, so the two can
     * never disagree.
     */
    if ('address_country' in (req.body || {})) {
      const country = String(req.body.address_country || '').toUpperCase();
      const picked = resolveDivisions(country, req.body.address_level1_id, req.body.address_level2_id);
      if (!picked.ok) {
        return res.status(400).json({ error: 'Địa chỉ hành chính không hợp lệ', code: 'ADDRESS_INVALID', detail: { reason: picked.reason } });
      }
      const detail = String(req.body.address_detail || '').trim().slice(0, 200);
      updates.address_country = country;
      updates.address_level1_id = picked.level1?.id;
      updates.address_level1_name = picked.level1?.name;
      updates.address_level2_id = picked.level2?.id;
      updates.address_level2_name = picked.level2?.name;
      updates.address_detail = detail;
      updates.address = composeAddress({
        detail,
        level2: picked.level2?.name,
        level1: picked.level1?.name,
        country
      });

      /*
       * Put the shop on the map from what it just picked.
       *
       * Only when the shop did not send coordinates of its own in the same request: a
       * coordinate the shop set by hand or took from its device is better evidence than a
       * geocoder's best guess, and must not be overwritten by one. A geocode that fails
       * leaves the previous location alone rather than clearing it — a shop with a slightly
       * stale point is findable, a shop with none is invisible.
       */
      if (!updates.location && picked.level1) {
        // NOT the composed line: it ends in the country's name in the reader's language,
        // which the geocoder does not know. geocodeShopAddress sends the parts and the
        // country CODE, and refuses a detailed hit that lands in the wrong city.
        const hit = await geocodeShopAddress({
          country,
          level1: picked.level1?.name,
          level2: picked.level2?.name,
          detail
        });
        if (hit) {
          updates.location = { lat: hit.lat, lng: hit.lng };
          updates.location_source = 'geocode';
        }
      }
    }

    // The clock the shop's deadlines run on. An explicit value is the shop telling us
    // outright, so it is marked `manual` and nothing recomputes it afterwards. A bad zone
    // is refused rather than defaulted, the same way an unknown currency is: silently
    // storing the fallback is how a shop ends up an hour out without being told.
    if ('timezone' in (req.body || {})) {
      if (!isValidTimezone(req.body.timezone)) {
        return res.status(400).json({ error: 'Múi giờ không hợp lệ', code: 'BAD_TIMEZONE' });
      }
      updates.timezone = req.body.timezone;
      updates.timezone_source = 'manual';
    } else if (updates.location && current?.timezone_source !== 'manual') {
      // The shop just told us where it is. That is better evidence than whatever the clock
      // was guessed from before, so it is re-derived — but never over a value a person set.
      const derived = timezoneFromCoords(updates.location.lat, updates.location.lng);
      if (derived) {
        updates.timezone = derived;
        updates.timezone_source = 'coords';
      }
    }
    if (req.body?.bookingSettings && current) {
      const bs = req.body.bookingSettings;
      if (bs.acceptingBookings === true && current.bookingSettings?.acceptingBookings === false && !hasBookableTable(current.id)) {
        return res.status(409).json({ error: 'Hãy đăng sơ đồ có ít nhất 1 bàn nhận đặt online trước', code: 'FLOORPLAN_REQUIRED' });
      }
      updates.bookingSettings = {
        ...current.bookingSettings!,
        ...(typeof bs.autoConfirm === 'boolean' ? { autoConfirm: bs.autoConfirm } : {}),
        ...(typeof bs.acceptingBookings === 'boolean' ? { acceptingBookings: bs.acceptingBookings } : {}),
        ...(Number(bs.slotDurationMin) >= 30 && Number(bs.slotDurationMin) <= 360 ? { slotDurationMin: Number(bs.slotDurationMin) } : {}),
        ...(Number.isFinite(Number(bs.noShowGraceMin))
          ? { noShowGraceMin: Math.min(NO_SHOW_GRACE_MAX_BOUND, Math.max(NO_SHOW_GRACE_MIN_BOUND, Number(bs.noShowGraceMin))) }
          : {})
      };
    }
    const updated = db.updateShop(req.params.id, updates);
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    publish([topics.availability(updated.id)], 'availability', { shop_id: updated.id });
    res.json({ message: 'Cập nhật thông tin quán thành công', shop: updated });
  });

  app.get('/api/merchant/shops/:id/bookings', ...shopOnly, requireShopAccess(), (req: AuthRequest, res: Response) => {
    const date = typeof req.query.date === 'string' && DATE_REGEX.test(req.query.date) ? req.query.date : undefined;
    const bookings = db
      .getBookingsByShopId(req.params.id, date)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    // The shop decides for itself what to do with a customer's record, so it is shown
    // the history rather than having the platform act on it.
    const reliability: Record<string, ReturnType<typeof reliabilityOf>> = {};
    for (const b of bookings) reliability[b.user_id] ||= reliabilityOf(b.user_id);
    // The grace window is not one number for the shop: a booking in a peak hour is held
    // for less time than one off-peak. A single scalar could only be right for bookings
    // in the hour it was computed from, so the window is reported per booking, and the
    // scalar is kept only as what it honestly is — the shop's configured base window.
    const shopGraceMin = db.getShopById(req.params.id)?.bookingSettings?.noShowGraceMin;
    const graceByBooking: Record<string, number> = {};
    for (const b of bookings) graceByBooking[b.id] = graceWindowMin(b.time, shopGraceMin);
    res.json({
      bookings,
      clock: clockForShop(req.params.id),
      reliability,
      grace_min_by_booking: graceByBooking,
      base_grace_min: graceWindowMin('00:00', shopGraceMin)
    });
  });

  app.get('/api/merchant/shops/:id/tables', ...shopOnly, requireShopAccess(), (req: AuthRequest, res: Response) => {
    // requireShopAccess already guarantees the shop exists; check anyway rather than
    // assert non-null, so this handler can never hand `undefined` to buildAvailability.
    const shop = db.getShopById(req.params.id);
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const date = typeof req.query.date === 'string' && DATE_REGEX.test(req.query.date) ? req.query.date : clockForShopRecord(shop).today;
    res.json(buildAvailability(shop, date));
  });

  /**
   * "Bạn còn tới không?" — the shop asking one waiting guest, once.
   *
   * The window and the one-per-booking rule are canNudge() in shared/booking.ts, which
   * the shop app calls too, so the button it shows and the answer here can never
   * disagree. Briefly: from the agreed time until the table stops being held, and only
   * while the booking is still `confirmed`.
   *
   * The message is fixed. A free-text box here would be a channel from a shop account
   * straight into a customer's notifications, and nothing in this codebase moderates it.
   */
  app.post('/api/merchant/bookings/:id/nudge', ...shopOnly, (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
    }
    if (booking.status !== 'confirmed') {
      return res.status(409).json({
        error: 'Chỉ hỏi được với đơn đã xác nhận',
        code: 'NUDGE_NOT_CONFIRMED',
        detail: { status: booking.status },
        booking
      });
    }
    if (booking.nudged_at) {
      return res.status(409).json({ error: 'Bạn đã hỏi khách cho đơn này rồi', code: 'NUDGE_ALREADY_SENT', booking });
    }

    // Split from canNudge() only to tell the shop WHICH side of the window it is on;
    // the decision itself stays the one shared rule.
    const clock = clockForShop(booking.shop_id);
    const grace = db.getShopById(booking.shop_id)?.bookingSettings?.noShowGraceMin;
    if (!canNudge(booking, grace, clock)) {
      const tooEarly = booking.date > clock.today
        || (booking.date === clock.today && timeToMinutes(clock.now) < timeToMinutes(booking.time));
      return res.status(409).json({
        error: tooEarly ? 'Chưa tới giờ hẹn nên chưa hỏi được' : 'Đã quá giờ giữ bàn, không hỏi được nữa',
        code: tooEarly ? 'NUDGE_TOO_EARLY' : 'NUDGE_TOO_LATE',
        booking
      });
    }

    const updated = db.updateBooking(booking.id, { nudged_at: new Date().toISOString() })!;
    notify({
      user_id: updated.user_id,
      shop_id: updated.shop_id,
      type: 'booking',
      event: 'booking_nudge',
      params: { shop: updated.shop_name, time: updated.time }
    });
    // So the button goes out on every device the shop has open, not just the one that pressed.
    broadcastBooking('updated', updated);
    res.json({ message: 'Đã gửi câu hỏi tới khách', booking: updated });
  });

  app.put('/api/merchant/bookings/:id/status', ...shopOnly, (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
    }
    const next = String(req.body?.status || '') as BookingStatus;
    // Marking a guest present requires the guest's own code — the shop cannot assert it.
    // This is the server-side half of the rule; the shop app's scanner is only convenience.
    if (SCAN_ONLY_TRANSITIONS.includes(next)) {
      return res.status(403).json({
        error: 'Phải quét mã QR của khách để nhận bàn',
        code: 'CHECKIN_REQUIRES_SCAN',
        booking
      });
    }
    if (!SHOP_TRANSITIONS[booking.status]?.includes(next)) {
      return res.status(409).json({
        error: `Không thể chuyển từ "${booking.status}" sang "${next}"`,
        code: 'BOOKING_BAD_TRANSITION',
        detail: { from: booking.status, to: next },
        booking
      });
    }
    const note = req.body?.note ? String(req.body.note).slice(0, 300) : undefined;
    const wasNoShow = booking.status === 'no_show';

    // Taking a no-show back. The shop is the only party that can see the customer was
    // in fact sitting there, so this undo stays open for a day and clears the mark.
    // It restores the hold (`confirmed`); presence itself still needs the guest's QR.
    if (wasNoShow) {
      const staff = staffAllowed(req, res, booking.shop_id, 'session.manage');
      if (staff === false) return;
      const markedAt = booking.no_show_at ? Date.parse(booking.no_show_at) : 0;
      const ageMin = markedAt ? (Date.now() - markedAt) / 60_000 : Infinity;
      if (ageMin > NO_SHOW_REVERT_WINDOW_MIN) {
        return res.status(409).json({ error: 'Đã quá hạn gỡ ghi nhận khách không đến', code: 'NO_SHOW_REVERT_EXPIRED', booking });
      }
      db.updateBooking(booking.id, { no_show_at: undefined, no_show_confirmed_at: undefined });
      releaseNoShowMark(booking.user_id, booking.id);
      creditOnNoShowRevert(booking);
      audit(req, booking.shop_id, staff, {
        action: 'booking.no_show_revert', entity: 'booking', entity_id: booking.id, reason: note,
        before: { status: 'no_show' }, after: { status: next }
      });
    }

    if (next === 'no_show') {
      const marked = recordNoShow(booking, 'shop', note);
      if (!marked) return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
      // Only a deliberate press by someone at the shop counts against the customer.
      // The sweeper never does this, because silence does not prove absence.
      countNoShowAgainstCustomer(marked.user_id, marked.id, marked.shop_id);
      creditOnConfirmedNoShow(marked);
      notify({
        user_id: marked.user_id,
        shop_id: marked.shop_id,
        type: 'booking',
        event: 'booking_no_show',
        params: { shop: marked.shop_name, time: marked.time }
      });
      // recordNoShow already released the table and published to the shop, user and
      // availability topics — broadcasting again here would double-fire the same event.
      return res.json({ message: 'Đã ghi nhận khách không đến', booking: marked });
    }

    const party = next === 'completed' ? sessionOfBooking(booking.id) : undefined;
    if (party) {
      const staff = staffAllowed(req, res, booking.shop_id, 'session.manage');
      if (staff === false) return;
      const unpaid = endVisit(req, staff, party);
      if (unpaid) return res.status(409).json({ error: 'Còn đơn chưa thanh toán', code: 'SESSION_HAS_OPEN_ORDERS', detail: { orders: unpaid } });
      return res.json({ message: 'Đã kết thúc lượt ghé', booking: db.getBookingById(booking.id) });
    }

    const updated = db.setBookingStatus(booking.id, next, 'shop', note)!;

    syncTableForStatus(updated, next);
    broadcastBooking('updated', updated);

    // Only what the person would want their phone to buzz for gets pushed. The rest
    // is still recorded, because the inbox is cheap and a buzz is not.
    const CUSTOMER_FACING: Partial<Record<BookingStatus, { event: NotificationEvent; push?: boolean }>> = {
      confirmed: { event: 'booking_confirmed' },
      rejected: { event: 'booking_rejected' },
      cancelled: { event: 'booking_cancelled' },
      arrived: { event: 'booking_arrived', push: false },
      completed: { event: 'booking_completed', push: false }
    };
    // A booking going back to `confirmed` from a no-show is an undo, not a fresh
    // confirmation — saying "the shop confirmed" a day later would read as a new booking.
    const announce = wasNoShow && next === 'confirmed'
      ? { event: 'booking_no_show_reverted' as const }
      : CUSTOMER_FACING[next];
    if (announce) {
      notify({
        user_id: updated.user_id, shop_id: updated.shop_id, type: 'booking', ...announce,
        params: { shop: updated.shop_name, time: updated.time, date: updated.date }
      });
    }

    // Wrapping up a visit re-publishes the same progress the check-in already granted —
    // syncUserAchievements recomputes from the bookings table, so this never double-counts.
    if (next === 'completed') syncAndPublishProgress(updated.user_id);
    res.json({ message: 'Đã cập nhật lịch đặt', booking: updated });
  });

  /**
   * QR check-in — the ONLY way a booking becomes `arrived`.
   *
   * The shop posts the raw text it scanned (or the code typed by hand, which is validated
   * identically). The server, not the client, decides whether the code is real, whether this
   * account may manage the shop that owns the booking, and whether the booking is in a state
   * that can be checked in. Mission progress is granted here, once.
   */
  /**
   * The shop confirms a no-show the sweeper recorded on its own. Silence alone never counts
   * against the guest (see noShow.ts); a person at the shop saying "they did not come" does.
   * Not a status change — the booking is already `no_show` — so it does not go through
   * SHOP_TRANSITIONS. Open for the same window as the undo.
   */
  app.post('/api/merchant/bookings/:id/confirm-no-show', ...shopOnly, (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
    }
    const last = booking.status_history?.at(-1);
    if (booking.status !== 'no_show' || last?.status !== 'no_show' || last.by !== 'system') {
      return res.status(409).json({
        error: 'Chỉ xác nhận được khách không đến do hệ thống tự ghi nhận',
        code: 'BOOKING_BAD_TRANSITION',
        detail: { from: booking.status, to: 'no_show' },
        booking
      });
    }
    if (booking.no_show_confirmed_at) return res.json({ message: 'Đã xác nhận trước đó', booking, already_confirmed: true });
    const ageMin = booking.no_show_at ? (Date.now() - Date.parse(booking.no_show_at)) / 60_000 : Infinity;
    if (ageMin > NO_SHOW_REVERT_WINDOW_MIN) {
      return res.status(409).json({ error: 'Đã quá hạn xác nhận', code: 'NO_SHOW_REVERT_EXPIRED', booking });
    }
    const updated = db.updateBooking(booking.id, { no_show_confirmed_at: new Date().toISOString() })!;
    countNoShowAgainstCustomer(updated.user_id, updated.id, updated.shop_id);
    creditOnConfirmedNoShow(updated);
    broadcastBooking('updated', updated);
    res.json({ message: 'Đã xác nhận khách không đến', booking: updated });
  });

  app.post('/api/merchant/bookings/check-in', ...shopOnly, (req: AuthRequest, res: Response) => {
    const code = parseBookingQr(String(req.body?.code ?? ''));
    if (!code) {
      return res.status(400).json({ error: 'Mã QR không hợp lệ', code: 'CHECKIN_CODE_INVALID' });
    }
    const booking = db.getBookingById(code) || db.getRawDb().bookings.find(b => b.id.toUpperCase() === code);
    // A booking belonging to another shop is reported exactly like a code that does not
    // exist — a shop must not be able to probe other shops' booking codes.
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({
        error: 'Mã QR không hợp lệ hoặc không thuộc quán này',
        code: 'CHECKIN_CODE_INVALID'
      });
    }
    // The shop app can pin a scan to the card the staff opened; a different guest's code
    // must not check that card in.
    const expected = req.body?.expected_booking_id ? String(req.body.expected_booking_id).toUpperCase() : null;
    if (expected && booking.id.toUpperCase() !== expected) {
      return res.status(409).json({
        error: `Mã này không khớp với đơn đang chọn (${expected})`,
        code: 'CHECKIN_CODE_MISMATCH',
        detail: { expected }
      });
    }
    if (booking.status === 'arrived') {
      // Idempotent: a second scan of the same ticket reports the existing check-in and
      // grants nothing further. No status write, no progress, no reward.
      return res.status(409).json({
        error: `${booking.user_name} đã được nhận bàn trước đó`,
        code: 'CHECKIN_ALREADY_DONE',
        detail: { name: booking.user_name },
        already_checked_in: true,
        booking
      });
    }
    if (booking.status === 'pending') {
      return res.status(409).json({
        error: 'Đơn này chưa được quán xác nhận, chưa thể nhận bàn',
        code: 'CHECKIN_NOT_CONFIRMED',
        booking
      });
    }
    if (booking.status !== CHECK_IN_FROM_STATUS) {
      return res.status(409).json({
        // The status travels as the raw value, not the Vietnamese label: the dashboard
        // already has a label for every status in all four languages.
        error: `Đơn này đã "${BOOKING_STATUS_LABEL_VI[booking.status]}", không thể nhận bàn`,
        code: 'CHECKIN_INVALID_STATUS',
        detail: { status: booking.status },
        booking
      });
    }

    // Their own table still has a party: staff may seat them at another one (`table_id`).
    const alt = req.body?.table_id === undefined || req.body.table_id === booking.table_id ? undefined : req.body.table_id;
    const staff = alt === undefined ? null : staffAllowed(req, res, booking.shop_id, 'session.manage');
    if (staff === false) return;
    const refusal = checkInRefusal(booking, alt);
    if (refusal) return res.status(refusal.status).json({ ...refusal, booking });

    // shortcut: undo by hand when a write fails half-way (BKG-50); a DB transaction replaces this with Postgres.
    const was = { table_id: booking.table_id, table_name: booking.table_name, status: booking.status };
    let updated;
    try {
      if (alt !== undefined) db.updateBooking(booking.id, { table_id: alt, table_name: db.getTable(booking.shop_id, alt)?.code || alt });
      updated = db.setBookingStatus(booking.id, 'arrived', 'shop', 'Nhận bàn bằng mã QR')!;
      openSession(updated.shop_id, updated.table_id, { by: 'check-in', booking: updated });
    } catch (e) {
      db.updateBooking(booking.id, was);
      throw e;
    }
    if (alt !== undefined) {
      audit(req, booking.shop_id, staff, {
        action: 'booking.check_in_other_table', entity: 'booking', entity_id: booking.id,
        before: { table_id: booking.table_id }, after: { table_id: alt }
      });
    }
    creditOnArrival(updated);
    broadcastBooking('updated', updated);
    publish([topics.availability(updated.shop_id)], 'availability', { shop_id: updated.shop_id, date: updated.date });
    const ach = syncAndPublishProgress(updated.user_id);

    res.json({
      message: `Đã nhận bàn cho ${updated.user_name}`,
      booking: updated,
      achievements_unlocked: ach.newlyUnlocked,
      can_review: true
    });
  });

  /**
   * Staff propose moving a booking that is not seated yet to another table (any front-of-house role).
   * Owner 15/12/2026: nothing moves until the guest agrees; the booking keeps its table meanwhile.
   */
  app.put('/api/merchant/bookings/:id/table', ...shopOnly, (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
    }
    const reason = req.body?.reason;
    if (!TABLE_CHANGE_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Chưa chọn lý do đổi bàn', code: 'TABLE_CHANGE_REASON_REQUIRED' });
    }
    const staff = staffAllowed(req, res, booking.shop_id, 'session.manage');
    if (staff === false) return;
    const refusal = tableChangeRefusal(booking, req.body?.table_id, slotDuration(db.getShopById(booking.shop_id)));
    if (refusal) return res.status(refusal.status).json({ ...refusal, booking });

    const to = db.getTable(booking.shop_id, req.body.table_id)!;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    const change: TableChange = {
      from: booking.table_id || '', from_name: booking.table_name || booking.table_id || '',
      to: to.id, to_name: to.code, reason, ...(note ? { note } : {}), at: new Date().toISOString()
    };
    const updated = db.updateBooking(booking.id, { table_change: change })!;
    audit(req, booking.shop_id, staff, {
      action: 'booking.change_table', entity: 'booking', entity_id: booking.id,
      reason: note ? `${reason}: ${note}` : reason,
      before: { table_id: booking.table_id }, after: { table_id: to.id }
    });
    broadcastBooking('updated', updated);
    notify({
      user_id: updated.user_id, shop_id: updated.shop_id, type: 'booking', event: 'booking_table_changed', booking_id: updated.id,
      params: { shop: updated.shop_name, time: updated.time, date: updated.date, from: change.from_name, to: change.to_name }
    });
    res.json({ message: 'Đã gửi đề nghị đổi bàn', booking: updated });
  });

  /**
   * The guest's answer to the shop's proposed table. "Agree" moves the booking then, if the table is
   * still free; "Disagree" keeps the old table, marks the shop's record and lets the guest cancel free.
   */
  app.post('/api/bookings/:id/table-change', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || booking.user_id !== req.user!.userId || !booking.table_change) {
      return res.status(404).json({ error: 'Không tìm thấy thông tin đặt bàn', code: 'BOOKING_NOT_FOUND' });
    }
    if (booking.table_change.response) {
      return res.status(409).json({ error: 'Bạn đã trả lời việc đổi bàn này', code: 'TABLE_CHANGE_NOT_PENDING', booking });
    }
    const accept = req.body?.accept === true;
    if (accept) {
      // Not held while waiting: someone may have taken it since. Then the guest stays put and the shop proposes again.
      const refusal = tableChangeRefusal(booking, booking.table_change.to, slotDuration(db.getShopById(booking.shop_id)));
      if (refusal) return res.status(refusal.status).json({ ...refusal, booking });
    }
    const change: TableChange = { ...booking.table_change, response: accept ? 'accepted' : 'declined', responded_at: new Date().toISOString() };
    const to = accept ? db.getTable(booking.shop_id, change.to) : undefined;
    const updated = db.updateBooking(booking.id, to ? { table_id: to.id, table_name: to.code, table_change: change } : { table_change: change })!;
    if (!accept) {
      audit(req, booking.shop_id, null, {
        action: 'booking.table_change_declined', entity: 'booking', entity_id: booking.id,
        reason: 'Quán không chuẩn bị bàn', before: { table_id: change.from }, after: { table_id: change.to }
      });
      notifyShopStaff(booking.shop_id, {
        type: 'booking', event: 'shop_table_change_declined',
        params: { guest: booking.user_name, time: booking.time, from: change.from_name, to: change.to_name }
      });
    }
    broadcastBooking('updated', updated);
    res.json({ booking: updated });
  });

  /**
   * BKG-15: the guest edits a booking (table and party, pre-order; never the time). It goes to
   * the shop as a request; the booking stays as it was until the shop accepts. The new table is
   * not held meanwhile, so accepting checks it again (owner's decision 14/12/2026).
   */
  app.post('/api/bookings/:id/change-request', authenticateToken, requireAccount('customer'), (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || booking.user_id !== req.user!.userId) {
      return res.status(404).json({ error: 'Không tìm thấy thông tin đặt bàn', code: 'BOOKING_NOT_FOUND' });
    }
    if (!['pending', 'confirmed'].includes(booking.status) || minutesUntil(booking) <= 0) {
      return res.status(409).json({ error: 'Chỉ sửa được lượt đặt chưa tới giờ hẹn', code: 'BOOKING_EDIT_CLOSED', booking });
    }
    if (booking.change_request?.status === 'pending') {
      return res.status(409).json({ error: 'Đang chờ quán duyệt lần sửa trước', code: 'BOOKING_EDIT_PENDING', booking });
    }
    const shop = db.getShopById(booking.shop_id)!;
    const tableId = String(req.body?.table_id || booking.table_id || '');
    const table = buildAvailability(shop, booking.date).tables.find(t => t.id === tableId);
    if (!table) return res.status(400).json({ error: 'Bàn không tồn tại', code: 'TABLE_NOT_FOUND' });
    const guests = Math.max(1, Math.min(50, Number(req.body?.guests) || table.seats_max));
    if (!fitsParty(table, guests)) {
      return res.status(409).json({ error: `Bàn này dành cho ${table.seats_min}–${table.seats_max} khách`, code: 'TABLE_PARTY_SIZE', detail: { seats_min: table.seats_min, seats_max: table.seats_max } });
    }
    // Never onto a table another booking holds or a party sits at.
    if (tableId !== booking.table_id) {
      const refusal = tableChangeRefusal({ ...booking, guests }, tableId, slotDuration(shop));
      if (refusal) return res.status(refusal.status).json(refusal);
    }
    const priced = pricedPreorder(shop.id, req.body?.order);
    if (priced === null) return res.status(400).json({ error: 'Món không tồn tại hoặc đang tắt', code: 'PRODUCT_NOT_FOUND' });
    const order = priced ? { items: priced.items, subtotal: priced.subtotal, total: priced.subtotal } : undefined;
    const value = order?.subtotal || 0; // deposits are never counted toward a voucher (D0)
    const { discount, dropped } = editedDiscount(booking, value, priced?.lines);
    if (dropped && req.body?.accept_voucher_drop !== true) {
      return res.status(409).json({ error: 'Mã giảm giá không còn áp dụng cho đơn mới', code: 'VOUCHER_DROPPED', detail: { code: booking.voucher_applied!.code } });
    }
    const updated = db.updateBooking(booking.id, {
      change_request: {
        table_id: table.id, table_name: table.code, guests, ...(order ? { order } : {}), ...(dropped ? { voucher_dropped: true } : {}),
        discount_amount: discount, grand_total: Math.max(0, value - discount), status: 'pending', requested_at: new Date().toISOString()
      }
    })!;
    broadcastBooking('updated', updated);
    notifyShopStaff(shop.id, {
      type: 'booking', event: 'shop_booking_change_requested',
      params: { guest: booking.user_name, time: booking.time, to: table.code, guests }
    });
    res.status(201).json({ booking: updated });
  });

  /** The shop's answer to the guest's edit. Accepting applies it and replaces the till order. */
  app.put('/api/merchant/bookings/:id/change-request', ...shopOnly, (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
    }
    const cr = booking.change_request;
    if (!cr || cr.status !== 'pending') {
      return res.status(409).json({ error: 'Không có yêu cầu sửa đang chờ', code: 'BOOKING_EDIT_NOT_PENDING', booking });
    }
    const staff = staffAllowed(req, res, booking.shop_id, 'session.manage');
    if (staff === false) return;
    const accept = req.body?.accept === true;
    const shop = db.getShopById(booking.shop_id)!;
    if (accept) {
      if (!['pending', 'confirmed'].includes(booking.status)) {
        return res.status(409).json({ error: 'Chỉ sửa được lượt đặt chưa tới giờ hẹn', code: 'BOOKING_EDIT_CLOSED', booking });
      }
      if (cr.table_id !== booking.table_id) {
        const refusal = tableChangeRefusal({ ...booking, guests: cr.guests }, cr.table_id, slotDuration(shop));
        if (refusal) return res.status(refusal.status).json({ ...refusal, booking });
      }
    }
    const now = new Date().toISOString();
    const answered = { ...cr, status: accept ? 'accepted' as const : 'declined' as const, answered_at: now };
    const updated = db.updateBooking(booking.id, accept ? {
      table_id: cr.table_id, table_name: cr.table_name, guests: cr.guests, order: cr.order,
      discount_amount: cr.discount_amount, grand_total: cr.grand_total,
      voucher_applied: cr.voucher_dropped || !booking.voucher_applied ? undefined : { ...booking.voucher_applied, discount: cr.discount_amount },
      // The guest chose this table, so an older shop move still waiting on their answer is void: never ask them about it.
      table_change: booking.table_change?.response ? booking.table_change : undefined,
      change_request: answered
    } : { change_request: answered })!;
    if (accept) {
      // The old till order is cancelled, not rewritten: what was ordered before stays on record.
      for (const o of db.getOrdersByShopId(booking.shop_id)) {
        if (o.booking_id !== booking.id || o.status !== 'pending') continue;
        const cancelled = db.updateOrderStatus(o.id, 'cancelled', `shop:${req.user!.userId}`, 'booking changed');
        if (cancelled) publish([topics.user(booking.user_id), topics.shop(booking.shop_id)], 'order', { action: 'updated', order: cancelled });
      }
      if (updated.order) {
        const created = db.createOrder(bookingOrder(updated, shop, now));
        publish([topics.user(booking.user_id), topics.shop(booking.shop_id)], 'order', { action: 'created', order: created });
      }
    }
    audit(req, booking.shop_id, staff, {
      action: accept ? 'booking.change_accepted' : 'booking.change_declined', entity: 'booking', entity_id: booking.id,
      before: { table_id: booking.table_id, guests: booking.guests, grand_total: booking.grand_total },
      after: { table_id: cr.table_id, guests: cr.guests, grand_total: cr.grand_total }
    });
    broadcastBooking('updated', updated);
    notify({
      user_id: updated.user_id, shop_id: updated.shop_id, type: 'booking', booking_id: updated.id,
      event: accept ? 'booking_change_accepted' : 'booking_change_declined',
      params: { shop: updated.shop_name, time: updated.time, date: updated.date, to: cr.table_name, guests: cr.guests }
    });
    res.json({ booking: updated });
  });

  /** Record money the shop has actually received for a booking pre-order. */
  app.put('/api/merchant/bookings/:id/payment', ...shopOnly, (req: AuthRequest, res: Response) => {
    const booking = db.getBookingById(req.params.id);
    if (!booking || !canManageShop(req.user, booking.shop_id)) {
      return res.status(404).json({ error: 'Không tìm thấy lịch đặt', code: 'BOOKING_NOT_FOUND' });
    }
    if (booking.status === 'cancelled' || booking.status === 'rejected' || booking.status === 'pending') {
      return res.status(409).json({ error: 'Không thể ghi nhận thanh toán cho lịch đặt này', code: 'PAYMENT_INVALID_BOOKING' });
    }
    const order = db.getOrdersByShopId(booking.shop_id).find(o => o.booking_id === booking.id);
    if (!order) {
      return res.status(409).json({ error: 'Đơn đặt bàn không có món cần ghi nhận thanh toán', code: 'PAYMENT_NO_ORDER' });
    }
    if (order.status === 'cancelled') {
      return res.status(409).json({ error: 'Đơn món đã bị hủy', code: 'PAYMENT_ORDER_CANCELLED' });
    }
    if (isSettledOrder(order)) {
      return res.json({ message: 'Thanh toán đã được ghi nhận trước đó', booking, order, already_paid: true });
    }

    const paidOrder = db.updateOrderStatus(order.id, 'paid', `shop:${req.user!.userId}`)!;
    const paidBooking = db.updateBooking(booking.id, {
      payment_status: booking.payment_method === 'at_store' ? 'paid_at_store' : 'paid_online'
    })!;
    publish([topics.user(paidOrder.user_id)], 'order', { action: 'updated', order: paidOrder });
    broadcastBooking('updated', paidBooking);
    res.json({ message: 'Đã ghi nhận khoản thanh toán thực nhận', booking: paidBooking, order: paidOrder });
  });

  app.put('/api/merchant/shops/:id/tables/:code/status', ...shopOnly, requireShopAccess(), (req: AuthRequest, res: Response) => {
    const status = String(req.body?.operational_status || '') as TableOperationalStatus;
    if (!['available', 'occupied', 'reserved', 'locked'].includes(status)) {
      return res.status(400).json({ error: 'Trạng thái bàn không hợp lệ', code: 'TABLE_STATUS_INVALID' });
    }
    // A seated party owns its table: it is moved or freed through its session, not here.
    if (sessionAtTable(req.params.id, req.params.code)) {
      return res.status(409).json({ error: 'Bàn đang có khách', code: 'TABLE_IN_SESSION' });
    }
    const table = db.updateTable(req.params.id, req.params.code, {
      operational_status: status
    });
    if (!table) return res.status(404).json({ error: 'Không tìm thấy bàn', code: 'TABLE_NOT_FOUND' });
    publish([topics.shop(req.params.id)], 'table', { action: 'updated', table });
    publish([topics.availability(req.params.id)], 'availability', { shop_id: req.params.id });
    res.json({ message: 'Cập nhật trạng thái bàn thành công', table });
  });

  app.put('/api/merchant/products/:id/toggle-availability', ...shopOnly, (req: AuthRequest, res: Response) => {
    const product = db.getRawDb().products.find(p => p.id === req.params.id);
    if (!product || !canManageShop(req.user, product.shop_id || '1')) return res.status(404).json({ error: 'Không tìm thấy món', code: 'PRODUCT_NOT_FOUND' });
    const updated = db.updateProduct(req.params.id, { is_available: !!req.body?.is_available });
    res.json({ message: 'Đã cập nhật trạng thái món', product: updated });
  });

  app.get('/api/merchant/shops/:id/orders', ...shopOnly, requireShopAccess(), (req: AuthRequest, res: Response) => {
    res.json({ orders: db.getOrdersByShopId(req.params.id) });
  });

  app.put('/api/merchant/orders/:id/status', ...shopOnly, (req: AuthRequest, res: Response) => {
    const order = db.getRawDb().orders.find(o => o.id === req.params.id);
    if (!order || !canManageShop(req.user, order.shop_id)) return res.status(404).json({ error: 'Không tìm thấy đơn', code: 'ORDER_NOT_FOUND' });
    const status = req.body?.status;
    if (!['pending', 'preparing', 'served', 'paid', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Trạng thái đơn không hợp lệ', code: 'ORDER_STATUS_INVALID' });
    }
    // A repeated tap (e.g. "paid" twice) is answered with the order as it is, changing nothing.
    if (order.status === status) return res.json({ message: 'Đơn đã ở trạng thái này', order, unchanged: true });
    if (!ORDER_TRANSITIONS[order.status].includes(status)) {
      return res.status(409).json({
        error: `Không thể chuyển đơn từ "${order.status}" sang "${status}"`,
        code: 'ORDER_BAD_TRANSITION',
        detail: { from: order.status, to: status },
        order
      });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
    if (status === 'cancelled' && !reason) {
      return res.status(400).json({ error: 'Vui lòng nhập lý do hủy đơn', code: 'ORDER_CANCEL_REASON_REQUIRED' });
    }
    const staff = staffAllowed(req, res, order.shop_id, status === 'paid' ? 'order.pay' : status === 'cancelled' ? 'order.cancel' : 'order.progress');
    if (staff === false) return;
    const by = staff ? `staff:${staff.id}` : `shop:${req.user!.userId}`;
    const updated = db.updateOrderStatus(order.id, status, by, reason || undefined);
    if (status === 'paid' || status === 'cancelled') {
      audit(req, order.shop_id, staff, { action: `order.${status}`, entity: 'order', entity_id: order.id, reason: reason || undefined, before: { status: updated!.status_history!.at(-1)!.from, total: order.total }, after: { status } });
    }
    publish([topics.user(order.user_id)], 'order', { action: 'updated', order: updated });
    res.json({ message: 'Đã cập nhật trạng thái đơn hàng', order: updated });
  });

  /**
   * Refund a paid order in full (owner 14/12/2026): manager and up, with a reason, audit-logged.
   * The order stays paid in its history and leaves revenue. Mobler points come from visits,
   * reviews and missions, never purchases, so they stand as before the sale; credit is untouched.
   */
  app.post('/api/merchant/orders/:id/refund', ...shopOnly, (req: AuthRequest, res: Response) => {
    const order = db.getRawDb().orders.find(o => o.id === req.params.id);
    if (!order || !canManageShop(req.user, order.shop_id)) return res.status(404).json({ error: 'Không tìm thấy đơn', code: 'ORDER_NOT_FOUND' });
    if (order.refund) return res.json({ order, unchanged: true });
    if (order.status !== 'paid' || order.payment_status !== 'paid') {
      return res.status(409).json({ error: 'Chỉ hoàn tiền được đơn đã thanh toán', code: 'ORDER_NOT_PAID' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
    if (!reason) return res.status(400).json({ error: 'Vui lòng nhập lý do hoàn tiền', code: 'REFUND_REASON_REQUIRED' });
    const staff = staffAllowed(req, res, order.shop_id, 'order.refund');
    if (staff === false) return;
    const by = staff ? `staff:${staff.id}` : `shop:${req.user!.userId}`;
    order.refund = { amount: order.total, reason, by, at: new Date().toISOString() };
    order.payment_status = 'refunded';
    db.saveDatabase();
    audit(req, order.shop_id, staff, { action: 'order.refund', entity: 'order', entity_id: order.id, reason, before: { payment_status: 'paid', total: order.total }, after: { payment_status: 'refunded', refunded: order.total } });
    if (order.user_id) publish([topics.user(order.user_id)], 'order', { action: 'updated', order });
    publish([topics.shop(order.shop_id)], 'order', { action: 'updated', order });
    res.json({ order });
  });

  app.post('/api/merchant/reviews/:id/reply', ...shopOnly, (req: AuthRequest, res: Response) => {
    const review = db.getRawDb().reviews.find(r => r.id === req.params.id);
    if (!review || !canManageShop(req.user, review.shop_id)) return res.status(404).json({ error: 'Không tìm thấy đánh giá', code: 'REVIEW_NOT_FOUND' });
    if (!req.body?.reply) return res.status(400).json({ error: 'Vui lòng nhập nội dung phản hồi', code: 'REPLY_EMPTY' });
    res.json({ message: 'Đã phản hồi đánh giá', review: db.replyToReview(review.id, String(req.body.reply)) });
  });

  app.get('/api/merchant/shops/:id/analytics', ...shopOnly, requireShopAccess(), (req: AuthRequest, res: Response) => {
    const shopId = req.params.id;
    const orders = db.getOrdersByShopId(shopId);
    const bookings = db.getBookingsByShopId(shopId);
    const reviews = db.getReviewsByShopId(shopId);
    const { today } = clockForShop(shopId);
    res.json({
      metrics: {
        todayRevenue: netRevenue(orders, iso => iso.startsWith(today)), // refunds come off the day given
        totalRevenue: netRevenue(orders),
        totalBookings: bookings.length,
        todayBookings: bookings.filter(b => b.date === today).length,
        upcomingBookings: bookings.filter(b => isActiveBooking(b.status)).length,
        pendingBookings: bookings.filter(b => b.status === 'pending').length,
        totalOrders: orders.length,
        totalCustomers: new Set([...orders.map(o => o.user_id), ...bookings.map(b => b.user_id)].filter(Boolean)).size,
        averageRating: db.getShopById(shopId)?.rating || 0,
        reviewCount: reviews.length
      }
    });
  });
}
