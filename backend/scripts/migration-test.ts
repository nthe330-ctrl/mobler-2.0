/**
 * The database migrations, tested directly.
 *
 *   npm run test:migration
 *
 * Why this exists: every end-to-end suite starts from a freshly seeded database, which is
 * already at the current schema version, so `migrateDatabase` never runs in them. Deleting
 * a migration step therefore left all of them green while shipping a server that would read
 * a real user's older database and leave fields unset. This suite feeds it old shapes.
 *
 * A migration is held to two promises here:
 *   1. it fills in what the new code expects, and
 *   2. it never overwrites a value that is already there — a merchant's own setting, or a
 *      field a newer client wrote, must survive an upgrade.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

// Importing db.ts opens a database. Point it at a throwaway folder: left at the default it
// opened backend/data — the developer's real data — and migrated it on every test run.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-migration-'));
const { migrateDatabase, SCHEMA_VERSION } = await import('../server/db');

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}

/** The smallest database the migrator will accept as real. */
const base = (over: Record<string, unknown> = {}) => ({
  users: [{ id: 'u1', account_type: 'customer' }],
  shops: [{ id: 's1', name: 'Quán A' }],
  bookings: [],
  orders: [],
  reviews: [],
  ...over
});

console.log('\nAn older database is brought up to date');
{
  const { db, changed } = migrateDatabase(base({ schema_version: 4 }) as any);
  check('it reports that it changed something', changed === true);
  check('the version is written forward', (db as any).schema_version === SCHEMA_VERSION, (db as any).schema_version);
}

console.log('\nv6 — every shop names the currency it prices in');
{
  const { db } = migrateDatabase(base({ schema_version: 5 }) as any);
  check('an existing shop becomes VND', (db as any).shops[0].currency_code === 'VND', (db as any).shops[0]);

  // The one thing a migration must never do: decide for a merchant who already decided.
  const kept = migrateDatabase(base({ schema_version: 5, shops: [{ id: 's1', currency_code: 'TWD' }] }) as any);
  check('a shop that already set TWD keeps it', (kept.db as any).shops[0].currency_code === 'TWD', (kept.db as any).shops[0]);
}

console.log('\nv7 — every booking says what was paid to hold the table');
{
  const { db } = migrateDatabase(base({
    schema_version: 6,
    bookings: [{ id: 'bk1', status: 'completed' }, { id: 'bk2', status: 'pending' }]
  }) as any);
  const tiers = (db as any).bookings.map((b: any) => b.payment_tier);
  // Free is not a guess: no payment provider has ever been wired up, so no booking in any
  // stored database can have been anything else.
  check('existing bookings become free', tiers.every((t: string) => t === 'free'), tiers);

  const kept = migrateDatabase(base({
    schema_version: 6,
    bookings: [{ id: 'bk1', payment_tier: 'prepaid' }]
  }) as any);
  check('a booking that already carries a tier keeps it',
    (kept.db as any).bookings[0].payment_tier === 'prepaid', (kept.db as any).bookings[0]);

  check('a database with no bookings at all does not crash',
    migrateDatabase(base({ schema_version: 6, bookings: undefined }) as any).db !== null);
}

console.log('\nA current database is left alone');
{
  const { changed } = migrateDatabase(base({ schema_version: SCHEMA_VERSION }) as any);
  check('nothing is rewritten and nothing is saved', changed === false);
}

console.log(`\nmigration: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
