# Market context Phase 1A — forward-only VCI foreign snapshots

**Status:** Implemented (data layer + ops only). Scanner, rankScore, tiering, and UI unchanged.

## Scope

Phase 1A persists **session-cumulative foreign flow** at each production bar import. It does **not** backfill history.

**Feed.** Until 2026-11-06 the rows came from `vnstock` **VCI `Trading.price_board`**. vnstock stopped authenticating on 2026-11-10 and nothing was stored after 2026-11-06. From 2026-12-22 the rows come from **VNDirect finfo** (`https://api-finfo.vndirect.com.vn/v4/foreigns`, public, one request per session for the whole market). The sessions in between have no foreign rows.

**What the figures include.** All foreign trading of the day: order-matched trades **and put-through (negotiated) trades and odd lots**. Both feeds measure this same thing: they agree to the share on 1,197 of 1,216 symbol-days compared (HOSE, August to November 2026), and on 60 of 60 HNX/UPCOM symbol-days. The price board calls its fields `match_foreign_*`; that name is misleading. A large net value can be a single negotiated block. Anything shown to a user should say "gồm cả thoả thuận".

**Backfilled sessions.** `scripts/backfill-foreign-finfo.ts --from D --to D` fills sessions that have no rows, from the same finfo endpoint. Without `--apply` it writes nothing and prints what it would store. It only adds: a session that already has any row is left as it is, existing rows are never changed or deleted, and a session finfo has no data for is skipped and listed. Its rows carry `source = "vndirect:finfo:backfill"` and a `captured_at` of the load itself, so they can always be told apart from rows captured on the evening of their session. It does not touch `market_context_daily`. `--from` and `--to` must be real calendar days; `2026-02-30` is refused.

Two things about backfilled sessions that are known and accepted:

- If the daily importer is later run for a session the backfill filled, it refreshes those rows (they are finfo's own) and their `source` becomes `vndirect:finfo` again, with the `captured_at` of that run. The figures come from the same endpoint, so nothing is lost but the mark that the session was loaded after the fact.
- If a backfill stops on an error part-way, the sessions stored before the error stay stored, the exit code is not 0, and the per-session report of those stored sessions is not printed. Run it again without `--apply` to see what is there: stored sessions show as `already_has_rows`.

**After a backfill, what is complete and what is not.** `build-market-context.ts` builds the latest VNINDEX session only; it refuses any other `--session-date`. Per-symbol 5- and 10-session totals are summed from `foreign_trade_daily`, so they are complete from the next build on. The market 5- and 10-session totals are summed from the stored market total (`foreign_net_value_1d`) of each earlier session's `market_context_daily` row, and those rows stay empty for the filled sessions: the market 5-session total returns after 5 sessions built with foreign data, the 10-session total after 10. Old rows are not rebuilt on purpose. A rebuild would rewrite every column of the row, not only the foreign ones, from the universe and the bars as they are on the day of the rebuild, not as they were on the session.

**The session calendar is the VNINDEX bars in the database.** "Consecutive sessions" means consecutive dates that have a VNINDEX bar. If a VNINDEX bar is missing in the middle, the window silently reaches one session further back; nothing reports it.

**Missing days.** finfo sometimes has a trading day with every instrument at zero (known: 2025-01-24, 2026-08-28, 2026-11-23). Such a session is refused by the fetch and again by the import: it gets **no rows**, never zero rows.

### Tables

| Table | Role |
|-------|------|
| `foreign_trade_daily` | Raw EOD foreign snapshot per symbol/session |
| `market_context_daily` | VNINDEX-derived benchmark + market foreign rollups |
| `symbol_market_context_daily` | Per-symbol vol MA20 context + foreign rollups |

### Foreign fields

- **Volume:** share counts (`buyVolume`, `sellVolume`, `netVolume`)
- **Value:** full VND nominal (`buyValueVnd`, `sellValueVnd`, `netValueVnd`) — not thousand-VND/share
- **Source / capture method:** `vnstock:VCI` / `PRICE_BOARD_EOD_SNAPSHOT` (to 2026-11-06), `vndirect:finfo` / `VNDIRECT_FINFO_EOD` (from 2026-12-22)
- **Symbols stored:** the import universe (`export-active-symbol-keys.ts`). The finfo importer never creates a symbol.

### Rollups

| Field | When populated |
|-------|----------------|
| `foreignNetValue1d` | Immediately when `dataQuality = OK` |
| `foreignNetValue5d` | Sum over the **5 consecutive trading sessions** (VNINDEX calendar) ending on the session; `null` if any one of them has no figure |
| `foreignNetValue10d` | Same, 10 sessions |

A 5- or 10-session figure never reaches back across sessions without data to
make up its count (before 2026-12-22 it summed "the last N rows that had a
value", whatever their dates). For a symbol, a session with `ALL_ZERO` counts as
zero; a missing, `PARTIAL` or `ERROR` row makes the window `null`. For the
market, each session's figure is that session's `foreignNetValue1d`.
Rows already stored are not recomputed.

Market aggregates sum **OK-only** symbol 1d values.

## Pipeline (GHA)

After equity bar import in `production-bar-import.yml`:

1. `print-expected-session-day.ts` → `sessionDate`
2. `fetch-foreign-finfo.ts` (exits 3, writing no file, when the session is still open or the feed has no data for it)
3. `import-foreign-finfo.ts` (only if step 2 wrote a file). It stores the session in one transaction, all rows or none. It refuses a file whose `fetchedAt` is before 15:30 ICT of its session. It refreshes rows finfo itself stored and never changes a row of another feed (`PRICE_BOARD_EOD_SNAPSHOT`); those symbols are printed as `keptFromOtherFeed`.
4. `build-market-context.ts`
5. `verify-market-context-health.ts` (non-blocking: `|| true`)

Daily scan trigger is unchanged and **does not read** market context tables.

## Local commands

```bash
# After bars are imported and DATABASE_URL is set:
SESSION=$(npx tsx scripts/print-expected-session-day.ts)
npx tsx scripts/export-active-symbol-keys.ts --out data/active-symbol-keys.json
npx tsx scripts/fetch-foreign-finfo.ts --session-date "$SESSION" --output data/foreign-finfo.json
npx tsx scripts/import-foreign-finfo.ts data/foreign-finfo.json \
  --symbols-file data/active-symbol-keys.json --expect-session "$SESSION"
npx tsx scripts/build-market-context.ts --session-date "$SESSION"
npx tsx scripts/verify-market-context-health.ts --session-date "$SESSION" --json
```

npm shortcuts: `fetch:foreign`, `import:foreign`, `build:market-context`, `ops:verify-market-context`.

## Migration

`20260603120000_market_context_phase1a`

Deploy with existing runbook: `npm run db:migrate:deploy` before first GHA run that imports foreign snapshots.

## Ops risks

1. **Guest rate limit (~20 req/min):** full universe needs batching (`--batch-size 10`) and `--sleep 3.2`. Burst fetch can hard-stop the process.
2. **No historical backfill:** 5D/10D stay null until enough forward captures exist (~5–10 trading sessions).
3. **Session timing:** capture runs post-close in GHA (~19:30 ICT). Intraday re-runs overwrite the same `(symbolId, sessionDate)` row.
4. **VNINDEX excluded:** index foreign fields are always zero via `price_board`; market aggregate is universe sum only.
5. **Foreign failure is non-blocking:** health warnings do not fail the workflow; scan still runs on bars only.
6. **First deploy:** migration must land before import scripts run against production.

## Step 0 reference

See `scripts/spike_foreign_trade.py` and `data/spike-foreign-trade-report.json` for API probe results that led to this design.

## Out of scope (Phase 1A)

- Decision Cockpit / Setups UI chips
- Gate 2 / rankScore / tier changes
- `SetupCandidate.reasons` enrichment
- `vnstock_data` historical foreign API
