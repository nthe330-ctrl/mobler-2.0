/**
 * A shop's floor plan, in two layers that never mix:
 *  - the booking registry (floors, tables: code, seats, zones, bookable) — the ONLY thing
 *    booking logic reads;
 *  - the visual layout (where each table and fixture sits) — only for drawing.
 *
 * Coordinates are grid cells, not pixels; the view scales them. Shared so the shop editor
 * can show the same problems live that the server refuses on publish.
 */

export type Rotation = 0 | 90 | 180 | 270;
export const ZONE_TAGS = ['indoor', 'outdoor', 'window', 'quiet', 'smoking', 'private_room', 'wheelchair'] as const;
export type ZoneTag = (typeof ZONE_TAGS)[number];
/** Sockets and chargers within reach of the table. */
export const POWER_OUTLETS = ['usb_c', 'usb_a', 'plug_2pin', 'plug_3pin'] as const;
export type PowerOutlet = (typeof POWER_OUTLETS)[number];
export const TABLE_SHAPES = ['round', 'square', 'rect', 'sofa', 'bar_seat'] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];
export const FIXTURE_KINDS = ['wall', 'door', 'window', 'toilet', 'stairs', 'bar_counter'] as const;
export type FixtureKind = (typeof FIXTURE_KINDS)[number];

export interface Floor {
  id: string;
  name: string;
  sort: number;
  grid_cols: number;
  grid_rows: number;
  archived_at?: string;
}

export interface DiningTable {
  /** Bookings point here. Immutable once published; `code` is what people read and may change. */
  id: string;
  floor_id: string;
  code: string;
  seats_min: number;
  seats_max: number;
  zone_tags: ZoneTag[];
  /** Optional: plans saved before outlets existed have none. */
  power?: PowerOutlet[];
  bookable_online: boolean;
  status: 'active' | 'archived';
  /** Only a photo the shop uploaded itself. */
  photo_url?: string;
}

/** Where a table is drawn. Its floor is the table's own floor. */
export interface TableLayout {
  table_id: string;
  x: number; y: number; w: number; h: number;
  rotation: Rotation;
  shape: TableShape;
}

export interface Fixture {
  id: string;
  floor_id: string;
  kind: FixtureKind;
  x: number; y: number; w: number; h: number;
  rotation: Rotation;
  label?: string;
}

export interface FloorPlan {
  floors: Floor[];
  tables: DiningTable[];
  layouts: TableLayout[];
  fixtures: Fixture[];
}

export const emptyFloorPlan = (): FloorPlan => ({ floors: [], tables: [], layouts: [], fixtures: [] });

/** Tables a guest may be seated at today: active, on a floor that is not archived. */
export function liveTables(plan: FloorPlan): DiningTable[] {
  const liveFloors = new Set(plan.floors.filter(f => !f.archived_at).map(f => f.id));
  return plan.tables.filter(t => t.status === 'active' && liveFloors.has(t.floor_id));
}

export const fitsParty = (t: Pick<DiningTable, 'seats_min' | 'seats_max'>, guests: number) =>
  guests >= t.seats_min && guests <= t.seats_max;

export type PlanProblemCode =
  | 'MALFORMED' | 'DUPLICATE_ID' | 'UNKNOWN_FLOOR' | 'UNKNOWN_TABLE' | 'MISSING_LAYOUT'
  | 'DUPLICATE_CODE' | 'SEATS_MIN' | 'SEATS_RANGE' | 'OUT_OF_BOUNDS' | 'TABLE_OVERLAP' | 'FIXTURE_OVERLAP';
export interface PlanProblem { code: PlanProblemCode; id?: string; other?: string }

/** Shown in <img src> to every guest: an outside https:// address, or a path from this server's upload. */
export const isSafeImageUrl = (u: string) => /^https:\/\//.test(u) || /^\/api\/media\/uploads\/[a-z0-9_.-]+$/i.test(u);

export const PLAN_LIMITS = { floors: 20, tables: 500, fixtures: 1000, grid: 200, text: 40 };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const ROTATIONS = [0, 90, 180, 270];
const isInt = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
const isText = (s: unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= PLAN_LIMITS.text;

type Box = { x: number; y: number; w: number; h: number; rotation: Rotation };
/** The footprint after rotating about the top-left: a quarter turn swaps width and height. */
const footprint = (b: Box) => (b.rotation === 90 || b.rotation === 270 ? { x: b.x, y: b.y, w: b.h, h: b.w } : b);
const overlaps = (a: Box, b: Box) => {
  const p = footprint(a), q = footprint(b);
  return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
};
const boxOk = (b: any) =>
  b && isInt(b.x, 0, PLAN_LIMITS.grid) && isInt(b.y, 0, PLAN_LIMITS.grid) &&
  isInt(b.w, 1, PLAN_LIMITS.grid) && isInt(b.h, 1, PLAN_LIMITS.grid) && ROTATIONS.includes(b.rotation);

/**
 * Everything wrong with a plan. `errors` block saving (MALFORMED/refs) or publishing (all);
 * `warnings` never block. A malformed plan stops at the first bad piece — later checks would
 * only trip over it.
 */
export function checkFloorPlan(plan: any): { errors: PlanProblem[]; warnings: PlanProblem[] } {
  const errors: PlanProblem[] = [];
  const warnings: PlanProblem[] = [];
  const bad = (id?: string) => ({ errors: [{ code: 'MALFORMED' as const, id }], warnings });
  if (!plan || !['floors', 'tables', 'layouts', 'fixtures'].every(k => Array.isArray(plan[k]))) return bad();
  if (plan.floors.length > PLAN_LIMITS.floors || plan.tables.length > PLAN_LIMITS.tables || plan.fixtures.length > PLAN_LIMITS.fixtures) return bad();

  for (const f of plan.floors) {
    if (!f || !ID.test(f.id) || !isText(f.name) || !Number.isInteger(f.sort) ||
      !isInt(f.grid_cols, 1, PLAN_LIMITS.grid) || !isInt(f.grid_rows, 1, PLAN_LIMITS.grid)) return bad(f?.id);
  }
  for (const t of plan.tables) {
    if (!t || !ID.test(t.id) || !isText(t.code) || !Number.isInteger(t.seats_min) || !Number.isInteger(t.seats_max) ||
      t.seats_max > 999 || !Array.isArray(t.zone_tags) || !t.zone_tags.every((z: any) => (ZONE_TAGS as readonly string[]).includes(z)) ||
      (t.power !== undefined && (!Array.isArray(t.power) || !t.power.every((x: any) => (POWER_OUTLETS as readonly string[]).includes(x)))) ||
      typeof t.bookable_online !== 'boolean' || !['active', 'archived'].includes(t.status) ||
      (t.photo_url !== undefined && (typeof t.photo_url !== 'string' || t.photo_url.length > 500 || !isSafeImageUrl(t.photo_url)))) return bad(t?.id);
  }
  for (const l of plan.layouts) {
    if (!boxOk(l) || typeof l.table_id !== 'string' || !(TABLE_SHAPES as readonly string[]).includes(l.shape)) return bad(l?.table_id);
  }
  for (const x of plan.fixtures) {
    if (!boxOk(x) || !ID.test(x.id) || typeof x.floor_id !== 'string' || !(FIXTURE_KINDS as readonly string[]).includes(x.kind) ||
      (x.label !== undefined && (typeof x.label !== 'string' || x.label.length > PLAN_LIMITS.text))) return bad(x?.id);
  }

  const seen = new Set<string>();
  for (const id of [...plan.floors, ...plan.tables, ...plan.fixtures].map((e: any) => e.id)) {
    if (seen.has(id)) errors.push({ code: 'DUPLICATE_ID', id });
    seen.add(id);
  }
  const floors = new Map<string, Floor>(plan.floors.map((f: Floor) => [f.id, f]));
  const tables = new Map<string, DiningTable>(plan.tables.map((t: DiningTable) => [t.id, t]));
  const layoutOf = new Map<string, TableLayout>();
  for (const l of plan.layouts as TableLayout[]) {
    if (!tables.has(l.table_id) || layoutOf.has(l.table_id)) errors.push({ code: 'UNKNOWN_TABLE', id: l.table_id });
    layoutOf.set(l.table_id, l);
  }
  for (const t of plan.tables as DiningTable[]) if (!floors.has(t.floor_id)) errors.push({ code: 'UNKNOWN_FLOOR', id: t.id });
  for (const x of plan.fixtures as Fixture[]) if (!floors.has(x.floor_id)) errors.push({ code: 'UNKNOWN_FLOOR', id: x.id });
  if (errors.length) return { errors, warnings };

  const live = liveTables(plan);
  const codes = new Map<string, string>();
  for (const t of live) {
    const key = t.code.trim().toLowerCase();
    if (codes.has(key)) errors.push({ code: 'DUPLICATE_CODE', id: t.id, other: codes.get(key) });
    codes.set(key, t.id);
    if (t.seats_min < 1) errors.push({ code: 'SEATS_MIN', id: t.id });
    else if (t.seats_min > t.seats_max) errors.push({ code: 'SEATS_RANGE', id: t.id });
    if (!layoutOf.has(t.id)) errors.push({ code: 'MISSING_LAYOUT', id: t.id });
  }
  const inside = (b: Box, f: Floor) => { const p = footprint(b); return p.x + p.w <= f.grid_cols && p.y + p.h <= f.grid_rows; };
  const placed = live.filter(t => layoutOf.has(t.id)).map(t => ({ t, l: layoutOf.get(t.id)!, f: floors.get(t.floor_id)! }));
  for (const { t, l, f } of placed) if (!inside(l, f)) errors.push({ code: 'OUT_OF_BOUNDS', id: t.id });
  for (const x of plan.fixtures as Fixture[]) if (!inside(x, floors.get(x.floor_id)!)) errors.push({ code: 'OUT_OF_BOUNDS', id: x.id });
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      if (a.t.floor_id === b.t.floor_id && overlaps(a.l, b.l)) errors.push({ code: 'TABLE_OVERLAP', id: a.t.id, other: b.t.id });
    }
    for (const x of plan.fixtures as Fixture[]) {
      if (x.floor_id === a.t.floor_id && overlaps(a.l, x)) warnings.push({ code: 'FIXTURE_OVERLAP', id: a.t.id, other: x.id });
    }
  });
  return { errors, warnings };
}
