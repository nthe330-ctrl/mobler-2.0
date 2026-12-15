/**
 * Booking complaints: a guest whose booking went wrong (came but found no table, marked a
 * no-show wrongly, cancelled by the shop…) opens a conversation with MOBLER support. Only
 * support sees it (owner's decision 14/12/2026): the shop is not told. One conversation per
 * booking; both sides add messages until support closes it.
 */
import crypto from 'crypto';
import { Express, Response } from 'express';
import { BookingRecord, db } from './db';
import { AuthRequest, authenticateToken, canManageShop, requireAccount, requireAdmin } from './auth';
import { creditOf } from './credit';
import { notify } from './notifications';
import { publish, topics } from './realtime';
import { COMPLAINT_REASONS, ComplaintReason, ComplaintRecord } from '../../shared/complaints';

/** Bookings a guest may complain about: still upcoming, or ended without a visit. */
const COMPLAINABLE = ['pending', 'confirmed', 'cancelled', 'no_show', 'rejected', 'expired'];
const MAX_TEXT = 1000;

const complaints = () => (db.getRawDb().complaints ||= []);
const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT) : '');
const now = () => new Date().toISOString();

const bookingView = (b: BookingRecord | undefined) => b && {
  id: b.id, shop_id: b.shop_id, shop_name: b.shop_name, table_name: b.table_name, date: b.date, time: b.time,
  guests: b.guests, status: b.status, status_history: b.status_history || [], table_change: b.table_change
};

/** Support's view: the guest's contact details and credit, so they can act without a second lookup. */
function adminView(c: ComplaintRecord, withContact: boolean) {
  const u = db.findUserById(c.user_id);
  const credit = creditOf(c.user_id);
  return {
    ...c,
    customer: {
      id: c.user_id, name: u?.name || '',
      // Lists carry no phone or email (admin spec 4); the opened conversation does.
      ...(withContact ? { phone: u?.phone || '', email: u?.email || '' } : {}),
      credit_score: credit?.score ?? null, credit_locked_until: credit?.locked_until || null
    },
    booking: bookingView(db.getBookingById(c.booking_id))
  };
}

export function registerComplaintRoutes(app: Express) {
  const customer = [authenticateToken, requireAccount('customer')] as const;
  const admin = [authenticateToken, requireAdmin] as const;
  // A shop's report about a guest is MOBLER's business, not the guest's: never listed to them.
  const mine = (req: AuthRequest) => complaints().filter(c => c.user_id === req.user!.userId && c.opened_by !== 'shop');

  /** Open the conversation for one booking (or add to it when it is already open). */
  app.post('/api/bookings/:id/complaint', ...customer, (req: AuthRequest, res: Response) => {
    const b = db.getBookingById(req.params.id);
    if (!b || b.user_id !== req.user!.userId) return res.status(404).json({ error: 'Không tìm thấy thông tin đặt bàn', code: 'BOOKING_NOT_FOUND' });
    if (!COMPLAINABLE.includes(b.status)) return res.status(409).json({ error: 'Lượt đặt này không thể khiếu nại', code: 'COMPLAINT_NOT_ALLOWED' });
    if (complaints().some(c => c.booking_id === b.id && c.opened_by !== 'shop')) return res.status(409).json({ error: 'Lượt đặt này đã có khiếu nại', code: 'COMPLAINT_EXISTS' });
    const reason = req.body?.reason as ComplaintReason;
    if (!COMPLAINT_REASONS.includes(reason)) return res.status(400).json({ error: 'Chọn lý do khiếu nại', code: 'COMPLAINT_REASON_REQUIRED' });
    const at = now();
    const note = text(req.body?.note);
    const c: ComplaintRecord = {
      id: `cmp-${crypto.randomUUID()}`, booking_id: b.id, user_id: b.user_id, shop_id: b.shop_id,
      reason, booking_status_at_open: b.status, status: 'open', created_at: at, updated_at: at,
      messages: note ? [{ from: 'customer', text: note, at }] : []
    };
    complaints().push(c);
    db.saveDatabase();
    res.status(201).json({ complaint: c });
  });

  app.get('/api/me/complaints', ...customer, (req: AuthRequest, res: Response) => {
    res.json({ complaints: mine(req) });
  });

  app.post('/api/me/complaints/:id/messages', ...customer, (req: AuthRequest, res: Response) => {
    const c = mine(req).find(x => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Không tìm thấy khiếu nại', code: 'COMPLAINT_NOT_FOUND' });
    if (c.status !== 'open') return res.status(409).json({ error: 'Khiếu nại đã đóng', code: 'COMPLAINT_CLOSED' });
    const t = text(req.body?.text);
    if (!t) return res.status(400).json({ error: 'Tin nhắn trống', code: 'REPLY_EMPTY' });
    c.messages.push({ from: 'customer', text: t, at: now() });
    c.updated_at = now();
    db.saveDatabase();
    res.json({ complaint: c });
  });

  /**
   * The shop reports a booking it thinks is sabotage (many fresh accounts booking then cancelling,
   * owner 15/12/2026, red-team D3). MOBLER support looks and acts; the guest is not told.
   */
  app.post('/api/merchant/bookings/:id/report', authenticateToken, requireAccount('shop'), (req: AuthRequest, res: Response) => {
    const b = db.getBookingById(req.params.id);
    if (!b || !canManageShop(req.user, b.shop_id)) return res.status(404).json({ error: 'Không tìm thấy thông tin đặt bàn', code: 'BOOKING_NOT_FOUND' });
    if (complaints().some(c => c.booking_id === b.id && c.opened_by === 'shop')) return res.status(409).json({ error: 'Đã báo cáo lượt đặt này', code: 'REPORT_EXISTS' });
    const note = text(req.body?.note);
    if (!note) return res.status(400).json({ error: 'Vui lòng ghi lý do báo cáo', code: 'REPORT_NOTE_REQUIRED' });
    const at = now();
    const c: ComplaintRecord = {
      id: `cmp-${crypto.randomUUID()}`, booking_id: b.id, user_id: b.user_id, shop_id: b.shop_id, opened_by: 'shop',
      reason: 'shop_report', booking_status_at_open: b.status, status: 'open', created_at: at, updated_at: at,
      messages: [{ from: 'shop', author_name: req.user!.name, text: note, at }]
    };
    complaints().push(c);
    db.saveDatabase();
    res.status(201).json({ report: { id: c.id, created_at: at } });
  });

  // ---------- MOBLER support ----------
  app.get('/api/admin/complaints', ...admin, (req: AuthRequest, res: Response) => {
    const status = req.query.status === 'closed' ? ['resolved', 'rejected'] : req.query.status === 'all' ? null : ['open'];
    const list = complaints()
      .filter(c => !status || status.includes(c.status))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map(c => adminView(c, false));
    res.json({ complaints: list, open: complaints().filter(c => c.status === 'open').length });
  });

  app.get('/api/admin/complaints/:id', ...admin, (req: AuthRequest, res: Response) => {
    const c = complaints().find(x => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Không tìm thấy khiếu nại', code: 'COMPLAINT_NOT_FOUND' });
    adminAudit(req, 'view_complaint', c.user_id, { complaint_id: c.id });
    res.json({ complaint: adminView(c, true) });
  });

  app.post('/api/admin/complaints/:id/messages', ...admin, (req: AuthRequest, res: Response) => {
    const c = complaints().find(x => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Không tìm thấy khiếu nại', code: 'COMPLAINT_NOT_FOUND' });
    if (c.status !== 'open') return res.status(409).json({ error: 'Khiếu nại đã đóng', code: 'COMPLAINT_CLOSED' });
    const t = text(req.body?.text);
    if (!t) return res.status(400).json({ error: 'Tin nhắn trống', code: 'REPLY_EMPTY' });
    c.messages.push({ from: 'support', author_name: req.user!.name, text: t, at: now() });
    c.updated_at = now();
    db.saveDatabase();
    tellCustomer(c, 'complaint_reply');
    res.json({ complaint: adminView(c, true) });
  });

  /** Close it: resolved (support acted, e.g. gave credit back) or rejected. */
  app.post('/api/admin/complaints/:id/close', ...admin, (req: AuthRequest, res: Response) => {
    const c = complaints().find(x => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Không tìm thấy khiếu nại', code: 'COMPLAINT_NOT_FOUND' });
    const outcome = req.body?.outcome;
    if (outcome !== 'resolved' && outcome !== 'rejected') return res.status(400).json({ error: 'Chọn kết quả', code: 'COMPLAINT_OUTCOME_INVALID' });
    if (c.status !== 'open') return res.status(409).json({ error: 'Khiếu nại đã đóng', code: 'COMPLAINT_CLOSED' });
    const t = text(req.body?.text);
    if (t) c.messages.push({ from: 'support', author_name: req.user!.name, text: t, at: now() });
    c.status = outcome;
    c.closed_at = c.updated_at = now();
    c.closed_by = req.user!.name;
    adminAudit(req, `complaint_${outcome}`, c.user_id, { complaint_id: c.id, booking_id: c.booking_id });
    tellCustomer(c, outcome === 'resolved' ? 'complaint_resolved' : 'complaint_rejected');
    res.json({ complaint: adminView(c, true) });
  });
}

function tellCustomer(c: ComplaintRecord, event: 'complaint_reply' | 'complaint_resolved' | 'complaint_rejected') {
  if (c.opened_by === 'shop') return; // the guest never learns they were reported
  const b = db.getBookingById(c.booking_id);
  notify({ user_id: c.user_id, type: 'booking', event, booking_id: c.booking_id, params: { shop: b?.shop_name || '', time: b?.time || '', date: b?.date || '' } });
  publish([topics.user(c.user_id)], 'complaint', { complaint: c });
}

function adminAudit(req: AuthRequest, action: string, userId: string, after: Record<string, unknown>) {
  (db.getRawDb().admin_audit ||= []).push({
    id: `aud-${crypto.randomUUID()}`, at: now(), admin_id: req.user!.userId, admin_name: req.user!.name,
    action, target_type: 'user', target_id: userId, after
  });
  db.saveDatabase();
}
