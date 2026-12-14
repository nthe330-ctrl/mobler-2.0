import { Express, Request, Response } from 'express';
import { db, ShopFloorPlan } from './db';
import { AuthRequest, authenticateToken, requireAccount, requireShopAccess } from './auth';
import { audit, staffAllowed } from './staff';
import { publish, topics } from './realtime';
import { clockForShop } from './clock';
import { isActiveBooking } from '../../shared/booking';
import { checkFloorPlan, emptyFloorPlan, FloorPlan, liveTables } from '../../shared/floorPlan';

/**
 * Floor plans: the shop edits a draft, publishing makes it what bookings read.
 *
 * Publishing refuses anything that would strand a booking: a published table can never be
 * dropped (archive it instead), and archiving a table/floor that still has upcoming bookings,
 * or shrinking a table below an upcoming party, needs those bookings dealt with — or, for
 * the shrink only, the shop's explicit confirmation.
 */

const current = (shopId: string): ShopFloorPlan => db.getFloorPlan(shopId) || { version: 0, published: emptyFloorPlan() };

/** A shop can take bookings only once something is bookable. */
export const hasBookableTable = (shopId: string) => db.getTablesByShopId(shopId).some(t => t.bookable_online);

/** Upcoming bookings (today on the shop's clock, or later) that still hold a table. */
function upcomingBookings(shopId: string) {
  const today = clockForShop(shopId).today;
  return db.getRawDb().bookings.filter(b => b.shop_id === shopId && b.table_id && b.date >= today && isActiveBooking(b.status));
}

/** What publishing `next` over `prev` would do to upcoming bookings. */
function bookingImpact(shopId: string, prev: FloorPlan, next: FloorPlan) {
  const live = new Map(liveTables(next).map(t => [t.id, t]));
  const removed = prev.tables.filter(t => !next.tables.some(n => n.id === t.id)).map(t => t.id);
  const stranded: { id: string; date: string; time: string; table_id: string; guests: number }[] = [];
  const tooSmall: typeof stranded = [];
  for (const b of upcomingBookings(shopId)) {
    const row = { id: b.id, date: b.date, time: b.time, table_id: b.table_id!, guests: b.guests };
    const t = live.get(b.table_id!);
    if (!t) stranded.push(row);
    else if (b.guests > t.seats_max) tooSmall.push(row);
  }
  return { removed, stranded, tooSmall };
}

export function registerFloorPlanRoutes(app: Express) {
  const shopOnly = [authenticateToken, requireAccount('shop'), requireShopAccess()] as const;

  app.get('/api/merchant/shops/:id/floorplan', ...shopOnly, (req: AuthRequest, res: Response) => {
    res.json({ floorplan: current(req.params.id) });
  });

  app.put('/api/merchant/shops/:id/floorplan/draft', ...shopOnly, (req: AuthRequest, res: Response) => {
    const shopId = req.params.id;
    const staff = staffAllowed(req, res, shopId, 'floorplan.edit');
    if (staff === false) return;
    const fp = current(shopId);
    if (req.body?.version !== fp.version) {
      return res.status(409).json({ error: 'Sơ đồ vừa được người khác sửa, hãy tải lại', code: 'FLOORPLAN_VERSION_CONFLICT', detail: { version: fp.version } });
    }
    const draft = req.body?.plan;
    const malformed = checkFloorPlan(draft).errors.find(e => ['MALFORMED', 'DUPLICATE_ID', 'UNKNOWN_FLOOR', 'UNKNOWN_TABLE'].includes(e.code));
    if (malformed) return res.status(400).json({ error: 'Sơ đồ không hợp lệ', code: 'FLOORPLAN_INVALID', detail: { problems: [malformed] } });
    const saved: ShopFloorPlan = { ...fp, version: fp.version + 1, draft: draft as FloorPlan };
    db.saveFloorPlan(shopId, saved);
    res.json({ floorplan: saved });
  });

  app.delete('/api/merchant/shops/:id/floorplan/draft', ...shopOnly, (req: AuthRequest, res: Response) => {
    const shopId = req.params.id;
    const staff = staffAllowed(req, res, shopId, 'floorplan.edit');
    if (staff === false) return;
    const { draft, ...rest } = current(shopId);
    const saved = { ...rest, version: rest.version + 1 };
    db.saveFloorPlan(shopId, saved);
    res.json({ floorplan: saved });
  });

  app.post('/api/merchant/shops/:id/floorplan/publish', ...shopOnly, (req: AuthRequest, res: Response) => {
    const shopId = req.params.id;
    const staff = staffAllowed(req, res, shopId, 'floorplan.edit');
    if (staff === false) return;
    const fp = current(shopId);
    if (!fp.draft) return res.status(400).json({ error: 'Chưa có bản nháp để đăng', code: 'FLOORPLAN_NO_DRAFT' });
    if (req.body?.version !== undefined && req.body.version !== fp.version) {
      return res.status(409).json({ error: 'Sơ đồ vừa được người khác sửa, hãy tải lại', code: 'FLOORPLAN_VERSION_CONFLICT', detail: { version: fp.version } });
    }
    const { errors, warnings } = checkFloorPlan(fp.draft);
    if (errors.length) return res.status(400).json({ error: 'Sơ đồ còn lỗi', code: 'FLOORPLAN_INVALID', detail: { problems: errors } });

    const impact = bookingImpact(shopId, fp.published, fp.draft);
    if (impact.removed.length) {
      return res.status(409).json({ error: 'Không xoá được bàn đã đăng — hãy lưu trữ bàn', code: 'FLOORPLAN_TABLE_REMOVED', detail: { tables: impact.removed } });
    }
    if (impact.stranded.length) {
      return res.status(409).json({ error: 'Còn đặt bàn sắp tới ở bàn/tầng bị lưu trữ', code: 'FLOORPLAN_BOOKINGS_AFFECTED', detail: { bookings: impact.stranded } });
    }
    if (impact.tooSmall.length && req.body?.confirm_warnings !== true) {
      return res.status(409).json({ error: 'Có đặt bàn đông hơn số ghế mới', code: 'FLOORPLAN_CONFIRM_REQUIRED', detail: { bookings: impact.tooSmall } });
    }

    const now = new Date().toISOString();
    const saved: ShopFloorPlan = { version: fp.version + 1, published: fp.draft, published_at: now, published_by: req.user!.userId };
    db.saveFloorPlan(shopId, saved);
    audit(req, shopId, staff, {
      action: 'floorplan.publish', entity: 'floorplan', entity_id: shopId,
      after: { floors: fp.draft.floors.length, tables: liveTables(fp.draft).length, version: saved.version },
      ...(impact.tooSmall.length ? { reason: `confirmed ${impact.tooSmall.length} booking(s) over seats` } : {})
    });
    publish([topics.shop(shopId)], 'floorplan', { action: 'published', version: saved.version });
    publish([topics.availability(shopId)], 'availability', { shop_id: shopId });
    res.json({ floorplan: saved, warnings });
  });

  /** What guests see: the published plan without archived tables or floors. */
  app.get('/api/shops/:id/floorplan', (req: Request, res: Response) => {
    if (!db.getShopById(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy quán', code: 'SHOP_NOT_FOUND' });
    const plan = db.getFloorPlan(req.params.id)?.published || emptyFloorPlan();
    const floors = plan.floors.filter(f => !f.archived_at);
    const tables = liveTables(plan).map(({ status, ...t }) => t);
    const ids = new Set(tables.map(t => t.id));
    const floorIds = new Set(floors.map(f => f.id));
    res.json({
      floorplan: {
        floors: floors.map(({ archived_at, ...f }) => f),
        tables,
        layouts: plan.layouts.filter(l => ids.has(l.table_id)),
        fixtures: plan.fixtures.filter(x => floorIds.has(x.floor_id))
      }
    });
  });
}
