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

for (const d of [empty, broken]) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
