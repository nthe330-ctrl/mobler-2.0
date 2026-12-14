/**
 * Floor plan end-to-end check.   npm run test:floorplan
 *
 * A new shop starts with no tables; it saves a draft and publishes it. Publishing never
 * strands a booking, and booking reads only the registry (code, seats, bookable), never x/y.
 */
import { check, newCustomer, newShop, run } from './lib/e2e';
import { publishTestFloorPlan, testFloorPlan } from './lib/testFloorPlan';
import { seating } from '../../shared/components/FloorPlanView';

const isoInDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const day = isoInDays(3);

await run(3985, async call => {
  const a = await newShop(call, 'Quán Sơ Đồ');
  const b = await newShop(call, 'Quán Bên Cạnh');
  const S = a.token;
  const base = `/merchant/shops/${a.shopId}/floorplan`;
  const cust = await newCustomer(call, 'Khách Sơ Đồ');
  const book = (table_id: string | undefined, guests: number, time = '12:00') =>
    call('POST', '/bookings', { shop_id: a.shopId, date: day, time, guests, ...(table_id ? { table_id } : {}) }, cust.token);
  const fp = async () => (await call('GET', base, undefined, S)).data.floorplan;
  const saveDraft = async (plan: any) => call('PUT', `${base}/draft`, { version: (await fp()).version, plan }, S);
  const publishPlan = async (plan: any, body: any = {}) => {
    const saved = await saveDraft(plan);
    if (saved.status !== 200) return saved;
    return call('POST', `${base}/publish`, body, S);
  };

  console.log('\nA new shop starts empty');
  // Drawing: every seat gets a chair inside the table's own box, for each shape and turn.
  const inBox = (b: any, p: any) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
  check('chairs drawn: one per seat, all inside the box', [
    ['rect', { x: 2, y: 3, w: 6, h: 4 }, 4], ['rect', { x: 0, y: 0, w: 4, h: 6 }, 6], ['square', { x: 1, y: 1, w: 4, h: 4 }, 6],
    ['round', { x: 0, y: 0, w: 4, h: 4 }, 2], ['round', { x: 5, y: 5, w: 6, h: 6 }, 8]
  ].every(([shape, box, n]: any) => { const r = seating(shape, box, n); return r.seats.length === n && r.seats.every(p => inBox(box, p)) && inBox(box, r.top) && r.top.w > 0 && r.top.h > 0; }));
  check('more seats than fit: only what fits is drawn', seating('square', { x: 0, y: 0, w: 4, h: 4 }, 12).seats.length === 6);
  check('bar seats and tiny boxes draw no chairs', seating('bar_seat', { x: 0, y: 0, w: 2, h: 2 }, 1).seats.length === 0 && seating('rect', { x: 0, y: 0, w: 2, h: 2 }, 4).seats.length === 0);
  check('no tables', (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.tables.length === 0);
  check('not accepting bookings', (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.accepting_bookings === false);
  check('cannot open bookings before a plan (rule 6)',
    (await call('PUT', `/merchant/shops/${a.shopId}`, { bookingSettings: { acceptingBookings: true } }, S)).data.code === 'FLOORPLAN_REQUIRED');
  check('public plan is empty', (await call('GET', `/shops/${a.shopId}/floorplan`)).data.floorplan.tables.length === 0);

  console.log('\nPublish checks (rule 5)');
  const plan = () => testFloorPlan();
  const problem = async (mut: (p: any) => void) => {
    const p = plan(); mut(p);
    const r = await publishPlan(p);
    return r.data.detail?.problems?.map((x: any) => x.code) || [r.data.code];
  };
  check('duplicate code refused', (await problem(p => { p.tables[1].code = 't1'; })).includes('DUPLICATE_CODE'));
  check('seats_min < 1 refused', (await problem(p => { p.tables[0].seats_min = 0; })).includes('SEATS_MIN'));
  check('seats_min > seats_max refused', (await problem(p => { p.tables[0].seats_min = 5; })).includes('SEATS_RANGE'));
  check('outside the grid refused', (await problem(p => { p.layouts[0].x = 38; })).includes('OUT_OF_BOUNDS'));
  check('a quarter turn counts for bounds', (await problem(p => { p.layouts[0].w = 10; p.layouts[0].h = 2; p.layouts[0].y = 25; p.layouts[0].rotation = 90; })).includes('OUT_OF_BOUNDS'));
  check('table on table refused', (await problem(p => { p.layouts[1].x = 2; })).includes('TABLE_OVERLAP'));
  const wc = plan(); wc.tables[0].zone_tags = ['wheelchair'];
  check('a wheelchair table publishes and reaches the guest', (await publishPlan(wc)).status === 200 &&
    (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.tables.find((t: any) => t.id === 't1')?.zone_tags.includes('wheelchair'));
  check('an unknown power outlet refused', (await problem(p => { p.tables[0].power = ['usb_c', 'nuclear']; })).includes('MALFORMED'));
  check('a javascript: table photo refused', (await problem(p => { p.tables[0].photo_url = 'javascript:alert(1)'; })).includes('MALFORMED'));
  check('a data: table photo refused', (await problem(p => { p.tables[0].photo_url = 'data:image/png;base64,AAAA'; })).includes('MALFORMED'));
  const powered = plan(); powered.tables[0].power = ['usb_c', 'plug_3pin']; powered.tables[0].photo_url = '/api/media/uploads/t1-seat.jpg';
  check('power outlets and an uploaded photo publish and reach the guest', (await publishPlan(powered)).status === 200 &&
    JSON.stringify((await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.tables.find((t: any) => t.id === 't1')) === JSON.stringify({ id: 't1', code: 'T1', floor_id: 'floor-1', seats_min: 1, seats_max: 2, zone_tags: [], power: ['usb_c', 'plug_3pin'], bookable_online: true, photo_url: '/api/media/uploads/t1-seat.jpg', operational_status: 'available' }));
  check('table without a layout refused', (await problem(p => { p.layouts.shift(); })).includes('MISSING_LAYOUT'));
  check('malformed draft refused on save', (await saveDraft({ floors: 'x' })).data.code === 'FLOORPLAN_INVALID');
  const withFixture = plan();
  withFixture.fixtures.push({ id: 'wc', floor_id: 'floor-1', kind: 'toilet', x: 0, y: 2, w: 2, h: 2, rotation: 0 });
  const fixtureRes = await publishPlan(withFixture);
  check('table over a fixture only warns', fixtureRes.status === 200 && fixtureRes.data.warnings.some((w: any) => w.code === 'FIXTURE_OVERLAP'), fixtureRes.data);
  await call('PUT', `/merchant/shops/${a.shopId}`, { bookingSettings: { acceptingBookings: true } }, S);
  check('bookings open once a table is published (rule 6)',
    (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.accepting_bookings === true);
  check('availability carries no coordinates', !JSON.stringify((await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.tables).includes('"x"'));

  console.log('\nOptimistic lock (rule 7)');
  const v = (await fp()).version;
  check('first save with current version ok', (await call('PUT', `${base}/draft`, { version: v, plan: plan() }, S)).status === 200);
  check('second save with the same old version → 409', (await call('PUT', `${base}/draft`, { version: v, plan: plan() }, S)).data.code === 'FLOORPLAN_VERSION_CONFLICT');
  await call('DELETE', `${base}/draft`, undefined, S);
  check('discarding leaves no draft', !(await fp()).draft);

  console.log('\nBookings follow the table id (rules 1–4)');
  const b3 = await book('t3', 4);
  check('book t3 for 4', b3.status === 201, b3.data);
  check('6 guests on a 2-seat table refused', (await book('t1', 6)).data.code === 'TABLE_PARTY_SIZE');
  const renamed = plan(); renamed.fixtures = withFixture.fixtures; renamed.tables[2].code = 'A3';
  check('renaming the code publishes', (await publishPlan(renamed)).status === 200);
  const avail = (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data;
  check('booking still holds the same table after a rename (rule 1)',
    avail.reservations.some((r: any) => r.table_id === 't3') && avail.tables.find((t: any) => t.id === 't3')?.code === 'A3');
  check('guests get one layout per listed table, and the fixtures, to draw the room',
    avail.layouts.length === avail.tables.length && avail.layouts.every((l: any) => avail.tables.some((t: any) => t.id === l.table_id)) &&
    avail.fixtures.length === withFixture.fixtures.length && avail.floors.every((fl: any) => fl.grid_cols > 0), avail);

  const dropped = plan(); dropped.tables.splice(7, 1); dropped.layouts.splice(7, 1);
  check('a published table cannot be deleted', (await publishPlan(dropped)).data.code === 'FLOORPLAN_TABLE_REMOVED');
  const archived = plan(); archived.tables[2].status = 'archived';
  const arch = await publishPlan(archived);
  check('archiving a table with an upcoming booking refused (rule 2)',
    arch.data.code === 'FLOORPLAN_BOOKINGS_AFFECTED' && arch.data.detail.bookings[0].id === b3.data.booking.id, arch.data);
  const floorArchived = plan(); floorArchived.floors[0].archived_at = new Date().toISOString();
  check('archiving its floor refused too', (await publishPlan(floorArchived)).data.code === 'FLOORPLAN_BOOKINGS_AFFECTED');

  const shrunk = plan(); shrunk.tables[2].seats_max = 2;
  const warn = await publishPlan(shrunk);
  check('shrinking below an upcoming party needs confirmation (rule 3)', warn.data.code === 'FLOORPLAN_CONFIRM_REQUIRED' && warn.data.detail.bookings.length === 1);
  check('confirmed, it publishes and the booking stays',
    (await call('POST', `${base}/publish`, { confirm_warnings: true }, S)).status === 200 &&
    (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data.reservations.some((r: any) => r.table_id === 't3'));

  const offline = plan(); offline.tables[2].bookable_online = false; offline.tables[3].bookable_online = false;
  check('turning online booking off is allowed with bookings', (await publishPlan(offline)).status === 200);
  const after = (await call('GET', `/shops/${a.shopId}/availability?date=${day}`)).data;
  check('old booking kept (rule 4)', after.reservations.some((r: any) => r.table_id === 't3'));
  check('new booking on that table refused', (await book('t4', 2, '16:00')).status === 409);
  const auto = await book(undefined, 4, '16:00');
  check('auto-assign skips offline tables', auto.status === 201 && !['t3', 't4'].includes(auto.data.booking.table_id), auto.data);

  console.log('\nArchive once the booking is gone');
  await call('PUT', `/bookings/${b3.data.booking.id}/cancel`, {}, cust.token);
  const archivedNow = plan(); archivedNow.tables[2].status = 'archived';
  const ok = await publishPlan(archivedNow);
  check('archive succeeds after the booking is cancelled', ok.status === 200, ok.data);
  check('archived table hidden from guests', !(await call('GET', `/shops/${a.shopId}/floorplan`)).data.floorplan.tables.some((t: any) => t.id === 't3'));

  console.log('\nConcurrency (rule 8)');
  const racers = await Promise.all(Array.from({ length: 10 }, (_, i) => newCustomer(call, `Đua ${i}`)));
  const results = await Promise.all(racers.map(r =>
    call('POST', '/bookings', { shop_id: a.shopId, date: day, time: '18:00', guests: 2, table_id: 't1' }, r.token)));
  check('exactly one wins the same table and slot', results.filter(r => r.status === 201).length === 1 &&
    results.filter(r => r.data.code === 'SLOT_TAKEN').length === 9, results.map(r => r.status));

  console.log('\nWho may edit');
  check('another shop cannot read it', [403, 404].includes((await call('GET', base, undefined, b.token)).status));
  check('another shop cannot publish', [403, 404].includes((await call('POST', `${base}/publish`, {}, b.token)).status));
  await call('POST', `/merchant/shops/${a.shopId}/staff`, { name: 'Phục Vụ', role: 'server', pin: '2222' }, S);
  await call('POST', `/merchant/shops/${a.shopId}/staff`, { name: 'Quản Lý', role: 'manager', pin: '3333' }, S);
  const staff = (await call('GET', `/merchant/shops/${a.shopId}/staff`, undefined, S)).data.staff;
  const session = async (name: string, pin: string) =>
    (await call('POST', `/merchant/shops/${a.shopId}/staff/${staff.find((s: any) => s.name === name).id}/login`, { pin }, S)).data.session;
  const version = (await fp()).version;
  check('a server cannot edit the plan', (await call('PUT', `${base}/draft`, { version, plan: plan() }, S, { 'X-Staff-Session': await session('Phục Vụ', '2222') })).data.code === 'STAFF_FORBIDDEN');
  check('a manager can', (await call('PUT', `${base}/draft`, { version, plan: archivedNow }, S, { 'X-Staff-Session': await session('Quản Lý', '3333') })).status === 200);
  check('the public plan never shows the draft', (await call('GET', `/shops/${a.shopId}/floorplan`)).data.floorplan.draft === undefined);

  console.log('\nThe test fixture itself');
  const c = await newShop(call, 'Quán Fixture');
  await publishTestFloorPlan(call, c.shopId, c.token);
  check('fixture shop has 8 bookable tables', (await call('GET', `/shops/${c.shopId}/availability?date=${day}`)).data.tables.length === 8);
});
