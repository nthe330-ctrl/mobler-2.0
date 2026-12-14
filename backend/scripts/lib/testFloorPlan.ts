/**
 * TEST ONLY. A new shop starts with no tables, so suites that book give their shop the same
 * 8 tables the old default had (ids t1..t8, seats 2,2,4,4,6,4,2,2), through the real API:
 * save a draft, publish it, then turn bookings on.
 */
import type { FloorPlan } from '../../../shared/floorPlan';

type Call = (method: string, url: string, body?: unknown, token?: string) => Promise<{ status: number; data: any }>;

const SEATS = [2, 2, 4, 4, 6, 4, 2, 2];

export function testFloorPlan(): FloorPlan {
  const floors = [
    { id: 'floor-1', name: 'Tầng 1', sort: 0, grid_cols: 40, grid_rows: 30 },
    { id: 'floor-2', name: 'Tầng 2', sort: 1, grid_cols: 40, grid_rows: 30 }
  ];
  const tables = SEATS.map((seats, i) => ({
    id: `t${i + 1}`, floor_id: i < 4 ? 'floor-1' : 'floor-2', code: `T${i + 1}`,
    seats_min: 1, seats_max: seats, zone_tags: [], bookable_online: true, status: 'active' as const
  }));
  const layouts = tables.map((t, i) => ({ table_id: t.id, x: (i % 4) * 8, y: 2, w: 6, h: 6, rotation: 0 as const, shape: 'rect' as const }));
  return { floors, tables, layouts, fixtures: [] };
}

export async function publishTestFloorPlan(call: Call, shopId: string, token: string, plan = testFloorPlan()) {
  const { version } = (await call('GET', `/merchant/shops/${shopId}/floorplan`, undefined, token)).data.floorplan;
  const saved = await call('PUT', `/merchant/shops/${shopId}/floorplan/draft`, { version, plan }, token);
  const published = await call('POST', `/merchant/shops/${shopId}/floorplan/publish`, {}, token);
  const open = await call('PUT', `/merchant/shops/${shopId}`, { bookingSettings: { acceptingBookings: true } }, token);
  if (saved.status !== 200 || published.status !== 200 || open.status !== 200) {
    throw new Error(`test floor plan not published: ${JSON.stringify([saved.data, published.data, open.data]).slice(0, 400)}`);
  }
}
