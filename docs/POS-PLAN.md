# Mobler POS — migration & implementation plan

Direction approved by the owner on 2026-12-14: **replace the shop's POS completely, keeping Mobler's own
features** (discovery, booking, QR check-in, verified reviews, achievements/Passport, vouchers, CRM).

Status: plan only. Nothing below exists yet unless marked DONE.
Detailed target architecture: "Mobler POS — Kiến trúc thay thế iCHEF" (2026-12-14). This file tracks decisions and progress.

## Owner decisions (2026-12-14)

- **Scope:** café **and** restaurant (course, seat, service charge are in tier 1).
- **Database:** stay on the JSON store while the POS is experimental. Postgres is switched on only when
  Mobler goes official. Consequence: build behind the existing `db` methods so the swap stays local;
  no real shop money or invoices on the JSON store.
- **Verified visit:** unchanged — QR check-in + shop marks complete. A POS order attaches to the visit
  but is not required for it (booking-only shops keep earning points/credit for guests).

## Corrections to the architecture doc (checked against the repo)

- There is **no floor-plan editor**: 8 fixed tables per shop (`buildDefaultTables`, `db.ts`), floors hard-coded
  `floor1/floor2` in `SpatialFloorPlan.tsx`; the shop can only change a table's status.
- **No booking deposit is ever collected**: `payment_method` is a label only (`BookingView.tsx` PAYMENT_OPTIONS),
  so "deposit already paid via booking" in W1/P5 has nothing to read yet.
- `coreRoutes.ts` is 93.5 KB — split it only where a slice touches it, not as a standalone refactor.

## Gates nothing in code can pass

| Gate | Why it blocks | Owner action |
|---|---|---|
| Taiwan e-invoice (統一發票) provider | A shop cannot drop its current POS until Mobler issues legal e-invoices | Pick a licensed e-invoice value-added center (加值中心), sign, get test credentials |
| Payment provider (PSP) | Card/wallet capture, refund, reconciliation | Pick PSP/acquirer + terminal model |
| Postgres host | Money ledgers need real transactions; JSON file is single-process only | Pick host (Supabase / Neon / Render Postgres / own) and give `DATABASE_URL` |
| Printer model | Kitchen/receipt printing outside the browser | Pick 1 receipt + 1 kitchen printer model for pilot |
| Pilot shops | Acceptance is per real shop type | 2–3 cafés in Taichung willing to parallel-run |

Until the e-invoice gate is passed, pilot shops **parallel-run**: Mobler POS for operations, old system for invoices.

## Database migration (JSON file → PostgreSQL)

1. Backup `backend/data/` (done once on 2026-12-14 → `Desktop/Claude xuất file/mobler-backup/`).
2. Add Postgres schema as numbered SQL migrations in `backend/migrations/` (UUID PKs, TIMESTAMPTZ, money as BIGINT minor units + currency code).
3. Keep the `db` object's method surface (`db.getBookingById`, …) and swap its implementation behind it, so routes change little.
4. One-shot importer: JSON → Postgres, idempotent, with row-count + money-sum reconciliation report.
5. Dry run on a copy, compare, then cut over with the JSON file kept read-only as rollback.
6. Booking overlap moves to a Postgres exclusion constraint (`tstzrange` per table); concurrency test must stay green.

Rollback: stop API, point back to the JSON file kept in step 5.

## Slices (each: migration + API + UI + tests + audit)

| # | Slice | Depends on |
|---|---|---|
| 0 | DONE: atomic DB writes + backup; order status transitions, cancel reason, status history, unique order codes | – |
| 1 | Staff accounts + roles (Owner / Manager / Cashier / Kitchen), shop-scoped | – |
| 2 | Postgres cutover (above) | Postgres host |
| 3 | Shift + cash session: open with float, cash in/out, close with counted vs expected | 1, 2 |
| 4 | Order lines with modifier groups (min/max/required), price snapshot, void-after-send with reason | 2 |
| 5 | KDS: stations, ticket per station, NEW→ACK→READY, bar screen in shop app | 4 |
| 6 | Payments: payment records (cash first), split tender, refund record linked to payment | 3, 4 |
| 7 | Floor editor + table sessions (open/transfer/merge), booking → table session link | 1, 2 |
| 8 | Receipt/kitchen printing via local print agent | printer choice, 5 |
| 9 | E-invoice adapter (issue / void / allowance) | e-invoice provider, 6 |
| 10 | PSP adapter (card/wallet) | PSP choice, 6 |
| 11 | Daily close + reports read from ledgers | 3, 6 |
| 12 | Inventory / recipes (only if pilot shops ask) | 4 |

Mobler features ride on POS data: a paid POS order linked to a booking/customer becomes the verified visit,
which unlocks review, Passport stamp and points — no separate flow.
