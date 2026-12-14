import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Express, Response } from 'express';
import { db, StaffRecord, StaffRole, AuditLogEntry } from './db';
import {
  AuthRequest, authenticateToken, requireAccount, requireShopAccess, rateLimit,
  signStaffSession, verifyStaffSession
} from './auth';

/**
 * Till staff: people who work a shop under the owner's shop account, each with a PIN.
 *
 * The shop account stays the device's login. A staff PIN adds WHO is pressing the buttons:
 * the session travels in `X-Staff-Session`, every guarded action checks the role, and every
 * privileged action is written to the audit log with that person's name.
 *
 * shortcut: a request WITHOUT a staff session is treated as the owner, so anyone holding the
 * owner's login on a device still has full rights. Real enforcement needs device pairing
 * (POS screen P0) so tills log in as a device, not as the owner — do that before shops go live.
 */

export const STAFF_ROLES: StaffRole[] = ['manager', 'cashier', 'server', 'kitchen'];

/** The one place roles map to actions. Owner (no staff session) may do everything. */
const PERMISSIONS: Record<string, StaffRole[]> = {
  'order.create': ['manager', 'cashier', 'server'],
  'order.progress': ['manager', 'cashier', 'server', 'kitchen'],
  'order.pay': ['manager', 'cashier'],
  'order.cancel': ['manager'],
  /** F07: price a line by hand (owner's decision 14/12/2026: manager and up). */
  'order.price_override': ['manager'],
  'order.refund': ['manager'],
  'floorplan.edit': ['manager'],
  /** Seat a party, move or merge its tables, split or merge its orders. */
  'session.manage': ['manager', 'cashier', 'server']
};
export type StaffAction = keyof typeof PERMISSIONS;

const PIN_REGEX = /^\d{4,6}$/;
const MAX_PIN_FAILURES = 5;
const LOCK_MINUTES = 5;
const MAX_AUDIT_ENTRIES_RETURNED = 200;

const allStaff = () => (db.getRawDb().staff ||= []);
const publicStaff = ({ pin_hash, pin_failures, sessions_valid_from, ...s }: StaffRecord) => s;

/**
 * The person behind this request, for `shopId`.
 * `null` = no staff session (the account owner). `false` = a session was sent but is not
 * usable — the response has already been sent.
 */
export function staffFor(req: AuthRequest, res: Response, shopId: string): StaffRecord | null | false {
  const raw = req.headers['x-staff-session'];
  if (!raw) return null;
  const s = verifyStaffSession(String(raw));
  const staff = s && allStaff().find(x => x.id === s.staffId);
  const fresh = !!staff && !!s?.iat && s.iat * 1000 >= Date.parse(staff.sessions_valid_from) - 1000;
  if (!s || !staff || !staff.active || staff.shop_id !== shopId || s.shopId !== shopId || !fresh) {
    res.status(401).json({ error: 'Phiên nhân viên đã hết hạn, vui lòng nhập lại PIN', code: 'STAFF_SESSION_INVALID' });
    return false;
  }
  return staff;
}

/** Like staffFor, and also refuses a staff member whose role may not do `action`. */
export function staffAllowed(req: AuthRequest, res: Response, shopId: string, action: StaffAction): StaffRecord | null | false {
  const staff = staffFor(req, res, shopId);
  if (staff && !PERMISSIONS[action].includes(staff.role)) {
    res.status(403).json({ error: 'Vai trò của bạn không được làm thao tác này', code: 'STAFF_FORBIDDEN', detail: { action } });
    return false;
  }
  return staff;
}

export function audit(
  req: AuthRequest,
  shopId: string,
  staff: StaffRecord | null,
  entry: Pick<AuditLogEntry, 'action' | 'entity' | 'entity_id' | 'reason' | 'before' | 'after'>
) {
  const logs = (db.getRawDb().audit_logs ||= []);
  logs.push({
    id: `aud-${crypto.randomUUID()}`,
    shop_id: shopId,
    at: new Date().toISOString(),
    account_id: req.user!.userId,
    ...(staff ? { staff_id: staff.id, staff_name: staff.name } : {}),
    ...entry
  });
  db.saveDatabase();
}

export function registerStaffRoutes(app: Express) {
  const shopOnly = [authenticateToken, requireAccount('shop'), requireShopAccess()] as const;

  /** Managing staff and reading the audit log is the owner's job, never a till session's. */
  const ownerOnly = (req: AuthRequest, res: Response) => {
    if (!req.headers['x-staff-session']) return true;
    res.status(403).json({ error: 'Chỉ chủ quán được quản lý nhân viên', code: 'STAFF_FORBIDDEN', detail: { action: 'staff.manage' } });
    return false;
  };

  app.get('/api/merchant/shops/:id/staff', ...shopOnly, (req: AuthRequest, res: Response) => {
    res.json({ staff: allStaff().filter(s => s.shop_id === req.params.id).map(publicStaff) });
  });

  app.post('/api/merchant/shops/:id/staff', ...shopOnly, async (req: AuthRequest, res: Response) => {
    if (!ownerOnly(req, res)) return;
    const name = String(req.body?.name ?? '').trim().slice(0, 60);
    const role = req.body?.role as StaffRole;
    const pin = String(req.body?.pin ?? '');
    if (!name) return res.status(400).json({ error: 'Vui lòng nhập tên nhân viên', code: 'STAFF_NAME_REQUIRED' });
    if (!STAFF_ROLES.includes(role)) return res.status(400).json({ error: 'Vai trò không hợp lệ', code: 'STAFF_ROLE_INVALID' });
    if (!PIN_REGEX.test(pin)) return res.status(400).json({ error: 'PIN phải gồm 4–6 chữ số', code: 'STAFF_PIN_INVALID' });
    const now = new Date().toISOString();
    const staff: StaffRecord = {
      id: `stf-${crypto.randomUUID()}`, shop_id: req.params.id, name, role,
      pin_hash: await bcrypt.hash(pin, 10), active: true, sessions_valid_from: now,
      pin_failures: 0, locked_until: null, created_at: now, updated_at: now
    };
    allStaff().push(staff);
    audit(req, req.params.id, null, { action: 'staff.create', entity: 'staff', entity_id: staff.id, after: publicStaff(staff) });
    res.status(201).json({ staff: publicStaff(staff) });
  });

  app.patch('/api/merchant/shops/:id/staff/:staffId', ...shopOnly, async (req: AuthRequest, res: Response) => {
    if (!ownerOnly(req, res)) return;
    const staff = allStaff().find(s => s.id === req.params.staffId && s.shop_id === req.params.id);
    if (!staff) return res.status(404).json({ error: 'Không tìm thấy nhân viên', code: 'STAFF_NOT_FOUND' });
    const b = req.body || {};
    if ('name' in b && !String(b.name ?? '').trim()) return res.status(400).json({ error: 'Vui lòng nhập tên nhân viên', code: 'STAFF_NAME_REQUIRED' });
    if ('role' in b && !STAFF_ROLES.includes(b.role)) return res.status(400).json({ error: 'Vai trò không hợp lệ', code: 'STAFF_ROLE_INVALID' });
    if ('pin' in b && !PIN_REGEX.test(String(b.pin ?? ''))) return res.status(400).json({ error: 'PIN phải gồm 4–6 chữ số', code: 'STAFF_PIN_INVALID' });

    const before = publicStaff(staff);
    if ('name' in b) staff.name = String(b.name).trim().slice(0, 60);
    if ('role' in b) staff.role = b.role;
    if (typeof b.active === 'boolean') staff.active = b.active;
    if ('pin' in b) {
      staff.pin_hash = await bcrypt.hash(String(b.pin), 10);
      staff.pin_failures = 0;
      staff.locked_until = null;
    }
    // Any change to who they are or what they may do ends the sessions already handed out.
    if ('role' in b || 'pin' in b || b.active === false) staff.sessions_valid_from = new Date().toISOString();
    staff.updated_at = new Date().toISOString();
    audit(req, req.params.id, null, {
      action: 'pin' in b ? 'staff.update_pin' : 'staff.update', entity: 'staff', entity_id: staff.id,
      before, after: publicStaff(staff)
    });
    res.json({ staff: publicStaff(staff) });
  });

  /** PIN → staff session. The device must already be signed in as the shop. */
  app.post('/api/merchant/shops/:id/staff/:staffId/login', rateLimit(30, 60_000), ...shopOnly, async (req: AuthRequest, res: Response) => {
    const staff = allStaff().find(s => s.id === req.params.staffId && s.shop_id === req.params.id && s.active);
    if (!staff) return res.status(404).json({ error: 'Không tìm thấy nhân viên', code: 'STAFF_NOT_FOUND' });
    if (staff.locked_until && Date.parse(staff.locked_until) > Date.now()) {
      return res.status(429).json({ error: 'Nhập sai PIN quá nhiều lần, thử lại sau ít phút', code: 'STAFF_LOCKED', detail: { until: staff.locked_until } });
    }
    if (!(await bcrypt.compare(String(req.body?.pin ?? ''), staff.pin_hash))) {
      staff.pin_failures += 1;
      if (staff.pin_failures >= MAX_PIN_FAILURES) {
        staff.pin_failures = 0;
        staff.locked_until = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
        audit(req, req.params.id, null, { action: 'staff.pin_locked', entity: 'staff', entity_id: staff.id });
      } else {
        db.saveDatabase();
      }
      return res.status(401).json({ error: 'PIN không đúng', code: 'STAFF_PIN_WRONG' });
    }
    staff.pin_failures = 0;
    staff.locked_until = null;
    db.saveDatabase();
    res.json({ session: signStaffSession(staff.id, staff.shop_id), staff: publicStaff(staff) });
  });

  app.get('/api/merchant/shops/:id/audit', ...shopOnly, (req: AuthRequest, res: Response) => {
    if (!ownerOnly(req, res)) return;
    const entries = (db.getRawDb().audit_logs || []).filter(e => e.shop_id === req.params.id);
    res.json({ entries: entries.slice(-MAX_AUDIT_ENTRIES_RETURNED).reverse() });
  });
}
