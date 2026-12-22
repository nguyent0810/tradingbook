# stock_daily_bars: one (symbol_id, date) index instead of two

Migration `20261222170000_drop_stock_daily_bars_desc_index`. **Index only**: no row of any table is read, written or rewritten, and no column changes.

## What was there

| Index | Columns | Size on production, 22/12/2026 | Scans since the last stats reset |
|---|---|---|---|
| `stock_daily_bars_pkey` | `id` | 63.6 MB | 0 |
| `stock_daily_bars_symbol_id_date_key` (unique) | `symbol_id, date` | 64.7 MB | 6,556,597 |
| `stock_daily_bars_symbol_id_date_idx` | `symbol_id, date DESC` | 64.4 MB | 108,412 |
| `stock_daily_bars_date_idx` | `date` | 5.5 MB | 4,576 |

The two middle ones hold the same columns in the same order but **not the same sort direction**: the non-unique one has `date DESC`. They are not exact duplicates, and the second one was in use.

## Why it can go anyway

Postgres reads a B-tree in either direction. "The newest bars of one symbol" (`WHERE symbol_id = $1 ORDER BY date DESC LIMIT n`) is answered by the unique index read backwards, at the same cost. Every Prisma query of that shape is unaffected.

What the `date DESC` index alone could do is return rows in the mixed order `symbol_id ASC, date DESC` for many symbols at once. Four raw queries asked for exactly that (`DISTINCT ON (symbol_id) … ORDER BY symbol_id, date DESC`, and `ROW_NUMBER() OVER (PARTITION BY symbol_id ORDER BY date DESC)`), in `src/lib/dashboard/latest-close-by-symbol.ts` and `src/lib/trades/unrealized-from-close.ts`. Without the index and without a change they still return the right rows, but for a long list of symbols Postgres falls back to reading and sorting the whole table.

So the queries were rewritten first, in the commit before the migration: one index probe per symbol (`unnest(ids) CROSS JOIN LATERAL (… ORDER BY date DESC LIMIT 1)`). That shape does not need the dropped index, and it is faster than the old one was with the index, because it no longer reads a symbol's whole history to keep one bar.

Measured on a local Postgres 15 holding a copy of the 734,379 production rows (357 symbols), the non-unique index dropped:

| Query, all 357 symbols | Old SQL | New SQL |
|---|---|---|
| latest and previous close (dashboard) | 1,122 ms | 19 ms |
| latest two closes (trades) | 1,088 ms | 41 ms |

With the index still in place the old SQL took about 240 ms for 280 symbols. For lists up to about 80 symbols the old SQL had the same plan with and without the index.

The old and the new functions were run side by side on that database: 41 comparisons (3, 40 and 357 symbols; four cut-off dates including one before any bar; a symbol with one bar; a symbol with none; duplicate ids), all equal.

Not measured: production runs Postgres 17 on Neon; the plans there were not read.

## How it is dropped

`DROP INDEX CONCURRENTLY IF EXISTS`. Prisma sends a migration file as one query; Postgres only wraps a query in an implicit transaction when it holds more than one statement, so a file with this single statement runs outside a transaction and `CONCURRENTLY` is allowed. `prisma migrate deploy` was run with this file against a fresh local database (all migrations from the first): applied, index gone. A test (`scripts/lib/stock-daily-bars-index.test.mjs`) fails if a second statement is added to the file.

| | `DROP INDEX CONCURRENTLY` (chosen) | plain `DROP INDEX` |
|---|---|---|
| Lock on the table | `SHARE UPDATE EXCLUSIVE`: reads, inserts, updates go on | `ACCESS EXCLUSIVE`: everything waits |
| If a transaction on the table is open | waits for it; nobody else waits | waits for it, and every other query on the table queues behind the drop until it gets the lock |
| With the bar import running | the import continues; the drop finishes when its current statements end | the import and every page that reads bars stall for as long as the oldest open transaction lasts |
| If it is interrupted | the index is left marked invalid; it is not used, and the same statement drops it | nothing happened |

The price of `CONCURRENTLY`: if the statement fails or the build is killed during it, Prisma records the migration as failed and refuses the next deploy (P3009) until someone runs `prisma migrate resolve --rolled-back 20261222170000_drop_stock_daily_bars_desc_index` against production. The statement is `IF EXISTS`, so applying it again after that is safe in either state.

Deploy it outside the import windows anyway (the import is dispatched at 09:17 and 11:17 UTC and scheduled at 18:54 UTC, and runs up to 55 minutes): the drop has to wait for open transactions on the table, and the build waits with it.

## What it frees

64.4 MB of `pg_database_size` at once. Neon's "Storage" figure also counts the change history it keeps for point-in-time restore, so that figure follows later, not at once. How long the history is kept on this project's plan was not checked.

## Order of deploy

The query rewrite and the migration are separate commits on one branch and go out together. The other order would also work (the rewritten queries do not use the index); deploying the migration without the rewrite would not break anything but would slow the four queries for long symbol lists.
