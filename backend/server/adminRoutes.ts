/**
 * Admin API: customers and shops — lists, details, lock/unlock, edits, password reset,
 * booking history, credit unlock and credit correction.
 *
 * Rules this file keeps:
 *  - every route is behind authenticateToken + requireAdmin (server-side, per request);
 *  - every admin action writes one append-only audit entry (who, what, whom, when, reason,
 *    before/after) — viewing a customer's history included;
 *  - no response, log or audit entry ever carries a password or a password hash;
 *  - nothing is deleted: accounts are disabled, shops suspended, bookings read-only here.
 */
import crypto from 'crypto';
import { Express, Request, Response } from 'express';
import { AdminAuditEntry, db, UserRecord } from './db';
import { AuthRequest, authenticateToken, hashPassword, rateLimit, requireAdmin } from './auth';
import { paginate } from './locality/routes';
import { creditAdminRevert, creditAdminUnlock, creditOf } from './credit';
import { isSuspectedSaboteur, releaseNoShowMark } from './noShow';
import { notify } from './notifications';
import { publish, topics } from './realtime';
import { normalizePhone } from '../../shared/booking';
import type { CoffeeShop } from '../../shared/types';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?\d{8,15}$/;
export const RESET_TTL_MIN = 30;
const CREDIT_REASONS = ['SYSTEM_ERROR', 'SHOP_WRONG_CONFIRM', 'NOTICE_NOT_DELIVERED', 'OTHER'] as const;
/** Spec 2a.5: corrections one admin may make in a rolling 24 hours. */
const correctionsPerDay = () => Math.max(1, Number(process.env.ADMIN_CREDIT_CORRECTIONS_PER_DAY) || 20);

// ---------- password reset delivery ----------
/**
 * Delivers a reset link to the account holder over a verified channel. The admin never sees
 * the link: holding it would mean holding the account.
 * TODO(admin 6.1): kênh gửi (email, SMS hay cả hai) chưa chốt — chưa có nhà cung cấp nào được
 * nối. Khi chưa cấu hình, API trả RESET_CHANNEL_UNCONFIGURED và không tạo liên kết.
 */
export type ResetDeliverer = (user: Pick<UserRecord, 'id' | 'phone' | 'email' | 'name'>, link: string) => Promise<string> | string;
let deliverer: ResetDeliverer | null = null;
export const setResetDeliverer = (d: ResetDeliverer | null) => { deliverer = d; };

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const resetBase = (type: string) =>
  (type === 'shop' ? process.env.SHOP_APP_URL || 'http://localhost:5174' : process.env.CUSTOMER_APP_URL || 'http://localhost:5173').replace(/\/$/, '');

// ---------- audit ----------
function audit(req: AuthRequest, e: Omit<AdminAuditEntry, 'id' | 'at' | 'admin_id' | 'admin_name'>) {
  const raw = db.getRawDb();
  const entry: AdminAuditEntry = {
    id: `aud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    at: new Date().toISOString(),
    admin_id: req.user!.userId,
    admin_name: req.user!.name,
    ...e
  };
  // TODO(admin 6.5): thời hạn lưu nhật ký chưa chốt — hiện giữ vĩnh viễn.
  (raw.admin_audit ||= []).push(entry);
  db.saveDatabase();
  return entry;
}

const reasonOf = (req: Request) => (typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '');

/** Only fields that changed, as before/after pairs. */
function diff<T extends object>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  for (const k of Object.keys(after) as (keyof T)[]) {
    if (after[k] !== undefined && after[k] !== before[k]) { b[k as string] = before[k]; a[k as string] = after[k]; }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

/** Customer or shop account — admins are not managed here (TODO 6.4: super_admin manages admins). */
function target(id: string): UserRecord | null {
  const u = db.findUserById(id);
  return u && (u.account_type === 'customer' || u.account_type === 'shop') ? u : null;
}

const listUser = (u: UserRecord) => ({
  // No phone or email in lists (spec 4): those appear only on the detail page.
  id: u.id, name: u.name, account_type: u.account_type, disabled: !!u.disabled,
  shops: (u.owned_shops || []).length, created_at: u.created_at,
  suspected: u.account_type === 'customer' && isSuspectedSaboteur(u.id)
});

/** The detail view of a person. Never includes the password hash. */
const detailUser = (u: UserRecord) => ({
  id: u.id, name: u.name, phone: u.phone, email: u.email, account_type: u.account_type,
  disabled: u.disabled || null, owned_shops: u.owned_shops || [], created_at: u.created_at, updated_at: u.updated_at,
  suspected: u.account_type === 'customer' && isSuspectedSaboteur(u.id)
});

const suspension = (s: CoffeeShop) => (s as any).admin_suspended as { at: string; by: string; reason: string; prev_is_partner: boolean } | undefined;

export function registerAdminRoutes(app: Express) {
  const admin = [authenticateToken, requireAdmin] as const;

  // ==================== users ====================
  app.get('/api/admin/users', ...admin, (req: AuthRequest, res: Response) => {
    const type = req.query.type === 'shop' ? 'shop' : req.query.type === 'customer' ? 'customer' : null;
    const status = req.query.status;
    const q = String(req.query.q || '').trim().toLowerCase();
    const phoneQ = q.replace(/[\s.\-()]/g, '');
    const items = db.getRawDb().users
      .filter(u => (u.account_type === 'customer' || u.account_type === 'shop') && (!type || u.account_type === type))
      .filter(u => (status === 'disabled' ? !!u.disabled : status === 'active' ? !u.disabled : true))
      .filter(u => !q || u.name.toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q) || (!!phoneQ && u.phone.includes(phoneQ)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(listUser);
    res.json(paginate(items, req));
  });

  app.get('/api/admin/users/:id', ...admin, (req: AuthRequest, res: Response) => {
    const u = target(req.params.id);
    if (!u) return res.status(404).json({ error: 'Không tìm thấy tài khoản', code: 'USER_NOT_FOUND' });
    let bookings: any[] = [];
    let credit: any = null;
    if (u.account_type === 'customer') {
      const c = creditOf(u.id);
      credit = c ? { score: c.score, locked_until: c.locked_until || null, events: c.events.map(({ prev: _p, ...e }) => e) } : null;
      const delta = (id: string) => (c?.events || []).filter(e => e.booking_id === id).reduce((s, e) => s + e.delta, 0);
      bookings = db.getRawDb().bookings
        .filter(b => b.user_id === u.id)
        .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
        .map(b => ({ id: b.id, shop_id: b.shop_id, shop_name: b.shop_name, date: b.date, time: b.time, guests: b.guests, status: b.status, payment_tier: b.payment_tier, status_history: b.status_history || [], credit_delta: delta(b.id) }));
      // Spec 3: opening a customer's history is itself recorded.
      audit(req, { action: 'view_customer_history', target_type: 'user', target_id: u.id });
    }
    res.json({ user: detailUser(u), credit, bookings });
  });

  app.post('/api/admin/users/:id/disable', ...admin, (req: AuthRequest, res: Response) => {
    const u = target(req.params.id);
    if (!u) return res.status(404).json({ error: 'Không tìm thấy tài khoản', code: 'USER_NOT_FOUND' });
    const reason = reasonOf(req);
    if (!reason) return res.status(400).json({ error: 'Phải nhập lý do khóa', code: 'REASON_REQUIRED' });
    if (u.disabled) return res.status(409).json({ error: 'Tài khoản đã bị khóa', code: 'ALREADY_DISABLED' });
    const disabled = { at: new Date().toISOString(), by: req.user!.userId, reason };
    db.updateUser(u.id, { disabled });
    audit(req, { action: 'disable_account', target_type: 'user', target_id: u.id, reason, before: { disabled: false }, after: { disabled: true } });
    res.json({ user: detailUser(db.findUserById(u.id)!) });
  });

  app.post('/api/admin/users/:id/enable', ...admin, (req: AuthRequest, res: Response) => {
    const u = target(req.params.id);
    if (!u) return res.status(404).json({ error: 'Không tìm thấy tài khoản', code: 'USER_NOT_FOUND' });
    if (!u.disabled) return res.status(409).json({ error: 'Tài khoản không bị khóa', code: 'NOT_DISABLED' });
    db.updateUser(u.id, { disabled: null });
    audit(req, { action: 'enable_account', target_type: 'user', target_id: u.id, reason: reasonOf(req) || undefined, before: { disabled: true, reason: u.disabled.reason }, after: { disabled: false } });
    res.json({ user: detailUser(db.findUserById(u.id)!) });
  });

  app.patch('/api/admin/users/:id', ...admin, (req: AuthRequest, res: Response) => {
    const u = target(req.params.id);
    if (!u) return res.status(404).json({ error: 'Không tìm thấy tài khoản', code: 'USER_NOT_FOUND' });
    const body = req.body || {};
    const next: Partial<UserRecord> = {};
    if (body.name !== undefined) {
      const name = String(body.name).trim().slice(0, 80);
      if (!name) return res.status(400).json({ error: 'Tên không được để trống', code: 'NAME_REQUIRED' });
      next.name = name;
    }
    if (body.phone !== undefined) {
      const phone = normalizePhone(String(body.phone));
      if (!PHONE_REGEX.test(phone)) return res.status(400).json({ error: 'Số điện thoại không hợp lệ', code: 'PHONE_INVALID' });
      const clash = db.findUserByPhoneOrEmail(phone, u.account_type);
      if (clash && clash.id !== u.id) return res.status(409).json({ error: 'Số điện thoại đã thuộc tài khoản khác', code: 'PHONE_TAKEN' });
      next.phone = phone;
    }
    if (body.email !== undefined) {
      const email = String(body.email).trim().toLowerCase();
      if (email && !EMAIL_REGEX.test(email)) return res.status(400).json({ error: 'Email không hợp lệ', code: 'EMAIL_INVALID' });
      const clash = email ? db.findUserByPhoneOrEmail(email, u.account_type) : null;
      if (clash && clash.id !== u.id) return res.status(409).json({ error: 'Email đã thuộc tài khoản khác', code: 'EMAIL_TAKEN' });
      next.email = email;
    }
    const d = diff(u, next);
    if (!d.changed) return res.status(400).json({ error: 'Không có thay đổi', code: 'NO_CHANGES' });
    db.updateUser(u.id, next);
    audit(req, { action: 'edit_account', target_type: 'user', target_id: u.id, reason: reasonOf(req) || undefined, before: d.before, after: d.after });
    res.json({ user: detailUser(db.findUserById(u.id)!) });
  });

  app.post('/api/admin/users/:id/password-reset', ...admin, async (req: AuthRequest, res: Response) => {
    const u = target(req.params.id);
    if (!u) return res.status(404).json({ error: 'Không tìm thấy tài khoản', code: 'USER_NOT_FOUND' });
    if (!deliverer) {
      audit(req, { action: 'password_reset_unavailable', target_type: 'user', target_id: u.id, reason: 'no delivery channel configured' });
      return res.status(503).json({ error: 'Chưa cấu hình kênh gửi liên kết đặt lại mật khẩu (email/SMS)', code: 'RESET_CHANNEL_UNCONFIGURED' });
    }
    const raw = db.getRawDb();
    const now = new Date();
    // Issuing a new link retires any earlier unused one.
    for (const r of raw.password_resets || []) if (r.user_id === u.id && !r.used_at) r.used_at = now.toISOString();
    const token = crypto.randomBytes(32).toString('base64url');
    const expires_at = new Date(now.getTime() + RESET_TTL_MIN * 60_000).toISOString();
    (raw.password_resets ||= []).push({ id: `rst-${crypto.randomBytes(6).toString('hex')}`, user_id: u.id, token_hash: sha256(token), expires_at, created_by: req.user!.userId, created_at: now.toISOString() });
    db.saveDatabase();
    let channel: string;
    try {
      channel = await deliverer(u, `${resetBase(u.account_type)}/reset-password?token=${token}`);
    } catch {
      return res.status(502).json({ error: 'Không gửi được liên kết, vui lòng thử lại', code: 'RESET_DELIVERY_FAILED' });
    }
    audit(req, { action: 'password_reset_requested', target_type: 'user', target_id: u.id, reason: reasonOf(req) || undefined, after: { expires_at, channel } });
    // The link went to the account holder; the admin is told only that it was sent.
    res.json({ sent: true, channel, expires_at });
  });

  /** Spec 2: end a credit lock early. Reason required. The score is not changed. */
  app.post('/api/admin/users/:id/credit-unlock', ...admin, (req: AuthRequest, res: Response) => {
    const u = target(req.params.id);
    if (!u || u.account_type !== 'customer') return res.status(404).json({ error: 'Không tìm thấy khách', code: 'USER_NOT_FOUND' });
    const reason = reasonOf(req);
    if (!reason) return res.status(400).json({ error: 'Phải nhập lý do mở khóa', code: 'REASON_REQUIRED' });
    const r = creditAdminUnlock(u.id);
    if (!r) return res.status(409).json({ error: 'Khách không bị khóa đặt bàn', code: 'NOT_LOCKED' });
    audit(req, { action: 'credit_unlock', target_type: 'user', target_id: u.id, reason, before: { locked_until: r.before }, after: { locked_until: null } });
    res.json({ ok: true });
  });

  /**
   * Spec 2a: undo the penalty of ONE booking. super_admin only, reason from a fixed list
   * (OTHER needs a description), once per booking, at most N per admin per rolling 24h.
   */
  app.post('/api/admin/users/:id/credit-correction', ...admin, (req: AuthRequest, res: Response) => {
    if (!req.user!.roles.includes('super_admin')) return res.status(403).json({ error: 'Chỉ super_admin được sửa điểm', code: 'SUPER_ADMIN_ONLY' });
    const u = target(req.params.id);
    if (!u || u.account_type !== 'customer') return res.status(404).json({ error: 'Không tìm thấy khách', code: 'USER_NOT_FOUND' });
    const bookingId = String(req.body?.booking_id || '');
    const booking = db.getBookingById(bookingId);
    if (!booking || booking.user_id !== u.id) return res.status(404).json({ error: 'Không tìm thấy đơn của khách này', code: 'BOOKING_NOT_FOUND' });
    const code = String(req.body?.reason_code || '');
    if (!(CREDIT_REASONS as readonly string[]).includes(code)) return res.status(400).json({ error: 'Lý do không hợp lệ', code: 'REASON_INVALID', detail: { allowed: CREDIT_REASONS } });
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 300) : '';
    if (code === 'OTHER' && !description) return res.status(400).json({ error: 'Chọn KHÁC thì phải ghi mô tả', code: 'REASON_REQUIRED' });
    const since = Date.now() - 86_400_000;
    const used = (db.getRawDb().admin_audit || []).filter(e => e.admin_id === req.user!.userId && e.action === 'credit_correction' && Date.parse(e.at) >= since).length;
    if (used >= correctionsPerDay()) return res.status(429).json({ error: 'Đã đạt giới hạn số lần sửa điểm trong ngày', code: 'CORRECTION_LIMIT' });
    const r = creditAdminRevert(u.id, booking.id);
    if (!r) return res.status(409).json({ error: 'Đơn này không có điểm bị trừ để hoàn tác, hoặc đã hoàn tác', code: 'NOTHING_TO_REVERT' });
    // A wrongly recorded no-show also comes off the reliability history the shop sees.
    if (r.reverted === 'no_show') releaseNoShowMark(u.id, booking.id);
    audit(req, {
      action: 'credit_correction', target_type: 'user', target_id: u.id,
      reason: description ? `${code}: ${description}` : code,
      before: { score: r.before, booking_id: booking.id, event: r.reverted }, after: { score: r.after }
    });
    publish([topics.shop(booking.shop_id)], 'credit', { user_id: u.id, score: r.after });
    // TODO(admin 2a.6 vs credit): khách không được thấy Credit Score, nên thông báo chỉ nói ghi
    // nhận về đơn đã được điều chỉnh, không nhắc tới điểm. Cần chốt câu chữ.
    notify({
      user_id: u.id, shop_id: booking.shop_id, type: 'booking', push: false,
      event: 'booking_adjusted',
      params: { booking: booking.id, shop: booking.shop_name, _cause: code === 'SHOP_WRONG_CONFIRM' || code === 'NOTICE_NOT_DELIVERED' ? code : 'other' }
    });
    res.json({ score: r.after });
  });

  // ==================== shops ====================
  const listShop = (s: CoffeeShop) => ({
    id: s.id, name: s.name, address: s.address, suspended: !!suspension(s), is_partner: !!s.isPartner,
    owner_name: db.findUserById((s as any).ownerId || '')?.name || ''
  });

  app.get('/api/admin/shops', ...admin, (req: AuthRequest, res: Response) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = req.query.status;
    // TODO(admin): no "chưa duyệt" (pending approval) state yet — new shops open immediately.
    const items = db.getShops()
      .filter(s => (status === 'suspended' ? !!suspension(s) : status === 'active' ? !suspension(s) : true))
      .filter(s => !q || s.name.toLowerCase().includes(q) || (s.address || '').toLowerCase().includes(q))
      .map(listShop);
    res.json(paginate(items, req));
  });

  app.get('/api/admin/shops/:id', ...admin, (req: AuthRequest, res: Response) => {
    const s = db.getShopById(req.params.id);
    if (!s) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const owner = db.findUserById((s as any).ownerId || '');
    res.json({
      shop: { id: s.id, name: s.name, address: s.address, phoneNumber: (s as any).phoneNumber || '', is_partner: !!s.isPartner, suspended: suspension(s) || null, timezone: (s as any).timezone, currency_code: (s as any).currency_code },
      owner: owner ? detailUser(owner) : null
    });
  });

  /** Read-only booking history of a shop, oldest first, filterable by date and status. */
  app.get('/api/admin/shops/:id/bookings', ...admin, (req: AuthRequest, res: Response) => {
    if (!db.getShopById(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const items = db.getBookingsByShopId(req.params.id)
      .filter(b => (!date || b.date === date) && (!status || b.status === status))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      .map(b => ({ id: b.id, user_id: b.user_id, user_name: b.user_name, date: b.date, time: b.time, guests: b.guests, table_id: b.table_id, status: b.status, payment_tier: b.payment_tier, status_history: b.status_history || [] }));
    res.json(paginate(items, req));
  });

  app.post('/api/admin/shops/:id/suspend', ...admin, (req: AuthRequest, res: Response) => {
    const s = db.getShopById(req.params.id);
    if (!s) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const reason = reasonOf(req);
    if (!reason) return res.status(400).json({ error: 'Phải nhập lý do tạm ngưng', code: 'REASON_REQUIRED' });
    if (suspension(s)) return res.status(409).json({ error: 'Quán đã bị tạm ngưng', code: 'ALREADY_SUSPENDED' });
    // isPartner=false is what every booking path already refuses; the previous value is kept to restore it.
    db.updateShop(s.id, { isPartner: false, admin_suspended: { at: new Date().toISOString(), by: req.user!.userId, reason, prev_is_partner: !!s.isPartner } } as any);
    audit(req, { action: 'suspend_shop', target_type: 'shop', target_id: s.id, reason, before: { suspended: false, isPartner: !!s.isPartner }, after: { suspended: true, isPartner: false } });
    res.json({ ok: true });
  });

  app.post('/api/admin/shops/:id/reopen', ...admin, (req: AuthRequest, res: Response) => {
    const s = db.getShopById(req.params.id);
    if (!s) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const sus = suspension(s);
    if (!sus) return res.status(409).json({ error: 'Quán không bị tạm ngưng', code: 'NOT_SUSPENDED' });
    db.updateShop(s.id, { isPartner: sus.prev_is_partner, admin_suspended: undefined } as any);
    audit(req, { action: 'reopen_shop', target_type: 'shop', target_id: s.id, reason: reasonOf(req) || undefined, before: { suspended: true, isPartner: false }, after: { suspended: false, isPartner: sus.prev_is_partner } });
    res.json({ ok: true });
  });

  app.patch('/api/admin/shops/:id', ...admin, (req: AuthRequest, res: Response) => {
    const s = db.getShopById(req.params.id);
    if (!s) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const body = req.body || {};
    const next: Record<string, string> = {};
    for (const k of ['name', 'address', 'phoneNumber'] as const) {
      if (body[k] === undefined) continue;
      const v = String(body[k]).trim().slice(0, k === 'address' ? 300 : 120);
      if (!v && k !== 'phoneNumber') return res.status(400).json({ error: 'Không được để trống', code: 'FIELD_REQUIRED', detail: { field: k } });
      next[k] = v;
    }
    // shortcut: an edited address is not re-geocoded, so the map pin stays where it was; re-geocode when admins edit addresses often.
    const d = diff(s as any, next);
    if (!d.changed) return res.status(400).json({ error: 'Không có thay đổi', code: 'NO_CHANGES' });
    db.updateShop(s.id, next as any);
    audit(req, { action: 'edit_shop', target_type: 'shop', target_id: s.id, reason: reasonOf(req) || undefined, before: d.before, after: d.after });
    res.json({ ok: true });
  });

  // ==================== audit log ====================
  app.get('/api/admin/audit', ...admin, (req: AuthRequest, res: Response) => {
    const targetId = typeof req.query.target_id === 'string' ? req.query.target_id : '';
    const items = [...(db.getRawDb().admin_audit || [])].filter(e => !targetId || e.target_id === targetId).reverse();
    res.json(paginate(items, req));
  });

  // ==================== password reset (public, by the account holder) ====================
  app.post('/api/auth/password-reset', rateLimit(10, 60_000), async (req: Request, res: Response) => {
    const token = String(req.body?.token || '');
    const password = String(req.body?.password || '');
    if (password.length < 6) return res.status(400).json({ error: 'Mật khẩu cần ít nhất 6 ký tự', code: 'PASSWORD_TOO_SHORT' });
    const raw = db.getRawDb();
    const entry = token ? (raw.password_resets || []).find(r => r.token_hash === sha256(token)) : undefined;
    // Unknown, used and expired links get the same answer.
    if (!entry || entry.used_at || Date.parse(entry.expires_at) <= Date.now()) {
      return res.status(400).json({ error: 'Liên kết không hợp lệ hoặc đã hết hạn', code: 'RESET_TOKEN_INVALID' });
    }
    entry.used_at = new Date().toISOString();
    db.updateUser(entry.user_id, { password_hash: await hashPassword(password), password_changed_at: new Date().toISOString() });
    (raw.admin_audit ||= []).push({
      id: `aud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`, at: new Date().toISOString(),
      admin_id: entry.created_by, admin_name: '', action: 'password_reset_completed', target_type: 'user', target_id: entry.user_id
    });
    db.saveDatabase();
    res.json({ ok: true });
  });
}
