/**
 * The database file must never be lost to a crash or a bad read: writes are atomic, a
 * previous copy is kept, and an unreadable file stops the server instead of being seeded over.
 * Each case loads server/db.ts in a fresh process against its own temp DATA_DIR.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

let passed = 0;
let failed = 0;
const check = (name: string, cond: unknown) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`); }
};

/** Load the db module in a child process (optionally save once); returns its exit status. */
function loadDb(dir: string, save = false) {
  const code = `const { db } = await import('./server/db.ts'); ${save ? 'db.saveDatabase();' : ''}`;
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
    cwd: process.cwd(),
    env: { ...process.env, DATA_DIR: dir, JWT_SECRET: 'test' },
    encoding: 'utf-8'
  });
  return r.status;
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-db-'));
const usersIn = (file: string) => JSON.parse(fs.readFileSync(file, 'utf-8')).users.length;

// 1. No database at all → seeded.
const empty = tmp();
check('empty dir: starts', loadDb(empty) === 0);
const dbFile = path.join(empty, 'database.json');
check('empty dir: seeds database.json', fs.existsSync(dbFile) && usersIn(dbFile) > 0);

// 2. A save keeps the previous copy and leaves no temp file behind.
check('save: succeeds', loadDb(empty, true) === 0);
check('save: database.json.bak written', fs.existsSync(dbFile + '.bak') && usersIn(dbFile + '.bak') > 0);
check('save: no leftover .tmp', !fs.existsSync(dbFile + '.tmp'));

// 3. Corrupt main file + good backup → loads the backup, the broken file is kept aside.
const seededUsers = usersIn(dbFile);
fs.writeFileSync(dbFile, '{"users": [trunc');
check('corrupt + backup: starts', loadDb(empty) === 0);
check('corrupt + backup: data restored from backup', usersIn(dbFile) === seededUsers);
check('corrupt + backup: broken file kept aside', fs.readdirSync(empty).some(f => f.startsWith('database.json.corrupt-')));
check('corrupt + backup: backup still good', usersIn(dbFile + '.bak') === seededUsers);

// 4. Corrupt file and no backup → refuses to start, file untouched (old behaviour seeded over it).
const broken = tmp();
const brokenFile = path.join(broken, 'database.json');
fs.writeFileSync(brokenFile, 'not json');
check('corrupt, no backup: refuses to start', loadDb(broken) !== 0);
check('corrupt, no backup: file left untouched', fs.readFileSync(brokenFile, 'utf-8') === 'not json');

// 5. A v11 database (old fixed tables) → v12 floor plans, with a copy kept and no booking rewritten.
const old = tmp();
const oldFile = path.join(old, 'database.json');
const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
const legacy = [
  { id: 't1', x: 20, y: 20, width: 60, height: 60, seats: 2, type: 'round' }, { id: 't3', x: 150, y: 20, width: 120, height: 80, seats: 4, type: 'rect' },
  { id: 't6', x: 20, y: 240, width: 120, height: 80, seats: 4, type: 'rect' }, { id: 't8', x: 280, y: 260, width: 60, height: 60, seats: 2, type: 'round' }
].map(t => ({ ...t, shop_id: 's1', uid: `s1:${t.id}`, status: 'empty', photo: 'https://images.unsplash.com/x', operational_status: t.id === 't3' ? 'locked' : 'available' }));
const v11 = {
  schema_version: 11, users: [{ id: 'u1', account_type: 'customer', credit: { score: 100 } }], shops: [{ id: 's1', name: 'Quán Cũ', currency_code: 'VND', timezone: 'Asia/Taipei' }, { id: 's2', name: 'Quán Rỗng', currency_code: 'VND', timezone: 'Asia/Taipei' }],
  tables: legacy, bookings: [{ id: 'BK-OLD1', shop_id: 's1', user_id: 'u1', table_id: 't6', date: future, time: '12:00', guests: 4, status: 'confirmed', payment_tier: 'free' }],
  orders: [], reviews: [], vouchers: [], favorites: [], staff: [], audit_logs: []
};
fs.writeFileSync(oldFile, JSON.stringify(v11));
check('v11 → v12: starts', loadDb(old) === 0);
const up = JSON.parse(fs.readFileSync(oldFile, 'utf-8'));
const plan = up.floor_plans?.s1?.published;
check('v11 → v12: a copy of the old file is kept', fs.readdirSync(old).some(f => f.startsWith('database.json.pre-v12-')));
check('v11 → v12: old table rows are gone', up.schema_version === 12 && up.tables === undefined);
check('v11 → v12: table ids kept, codes readable, floors split', plan?.tables.map((t: any) => t.id + t.code + t.floor_id).join() === 't1T1floor-1,t3T3floor-1,t6T6floor-2,t8T8floor-2');
check('v11 → v12: pixels become grid cells (10 px = 1)', JSON.stringify(plan?.layouts.find((l: any) => l.table_id === 't3')) === JSON.stringify({ table_id: 't3', x: 15, y: 2, w: 12, h: 8, rotation: 0, shape: 'rect' }));
check('v11 → v12: the booking still points at a real table', up.bookings[0].table_id === 't6' && plan.tables.some((t: any) => t.id === 't6'));
check('v11 → v12: stock photos dropped', !JSON.stringify(up).includes('unsplash'));
check('v11 → v12: a locked table stays locked', up.table_states?.['s1:t3']?.operational_status === 'locked');
check('v11 → v12: flagged for the shop to review', up.floor_plans.s1.needs_review === true);
check('v11 → v12: a shop with no tables gets no plan', up.floor_plans.s2 === undefined);
const once = fs.readFileSync(oldFile, 'utf-8');
check('v11 → v12: second start changes nothing', loadDb(old) === 0 && fs.readFileSync(oldFile, 'utf-8') === once &&
  fs.readdirSync(old).filter(f => f.startsWith('database.json.pre-v12-')).length === 1);

for (const d of [empty, broken, old]) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
