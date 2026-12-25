# market_daily_bars: whole-market daily bars for Paper Lab

**What it is.** One row per instrument per session for all of HOSE, HNX and UPCOM (about 1,540 rows a session), from VNDirect finfo `v4/stock_prices`, one request per session. Table `market_daily_bars`, key `(symbol, date)`.

**Who reads it.** Paper Lab only. The scanner, the Thiết lập page, the breadth card, market context and the prospective recorder read `stock_daily_bars` and are not changed by anything here.

**Why a separate table.** The prospective recorder takes every symbol that has bars in `stock_daily_bars`, whatever its `active` flag. Putting the rest of the market there would change the recorder's input. So these bars live apart, are keyed by the ticker itself, and importing them never creates a `stock_symbols` row.

## Prices

All in thousands of VND.

| Columns | Meaning | Changes later? |
|---|---|---|
| `open`, `high`, `low`, `close` | what traded | never |
| `basic_price`, `ceiling_price`, `floor_price` | the session's reference price and limits | never |
| `ad_open`, `ad_high`, `ad_low`, `ad_close` | back-adjusted for splits and dividends, as of `adjusted_as_of` | reloaded after a corporate action |
| `nm_volume`, `nm_value` | order-matched volume and value (VND) | never |
| `pt_volume`, `pt_value` | put-through (negotiated) volume and value | never |

Use raw prices for fills, limits and order value. Use adjusted prices for indicators (moving averages, returns, breakouts).

`basic_price` is the previous close on HOSE and HNX. On UPCOM it is the previous session's average price, so it differs from the previous close for about 150 symbols on an ordinary day. It is not a sign of a corporate action.

## Keeping adjusted prices on one basis

finfo returns `ad_*` adjusted as of the request. A row stored on Monday keeps Monday's adjustment. When a stock goes ex-rights on Tuesday the feed re-adjusts its whole history: Tuesday's row is on the new basis, every stored row on the old one, and the series shows a fall that never happened. `stock_daily_bars` has exactly this fault (SSI: 33.35 stored for 2026-01-14, 26.10 for 2026-01-15; the stock really went 33.35 to 32.65).

So the adjusted prices are checked against the feed, and a symbol the feed has re-adjusted has its `ad_*` replaced for every stored date from the symbol's history, in one transaction, with `adjusted_as_of` set to the day of the reload. Raw columns are not in that update.

**The check looks at what is stored, not at what the last run did.** Every row says when its adjusted prices were read (`adjusted_as_of`). For each symbol the rows read longest ago are the stalest: any corporate action since then changed what the feed says for them. One of those rows is compared with the feed. If it agrees, no row of the symbol is stale; if not, the whole symbol is reloaded. A run that fails changes nothing in the table, so the next run finds the same symbol again. No run has to succeed for the series to end up right. (The proof that one row per symbol is enough is at the top of `src/lib/market/market-bars-reconcile.ts`.)

A stored price counts as re-adjusted when the feed's value is more than 0.0015 (one and a half rounding steps) and more than 0.02% away. Measured on 22 December 2026: four sessions read twice some hours apart agreed to the last digit in all 6,231 rows.

| Mode | Run by | Symbols | Limits |
|---|---|---|---|
| daily | the import, after storing a session | those with a row on the newest stored session | at most 150 symbols reloaded; at most 40 stored sessions read again, the others taking turns over the following days |
| full | the end of every history load; `scripts/reconcile-market-bars.ts` | every symbol | none |
| exact | `scripts/reconcile-market-bars.ts --exact` | every stored session, row by row | none |

After a history load nearly every symbol's stalest rows share one session, so the daily check is one request, plus one for each symbol that has since been listed or reloaded on a day of its own.

```bash
npx tsx scripts/reconcile-market-bars.ts                 # dry run: what would be reloaded
npx tsx scripts/reconcile-market-bars.ts --apply
npx tsx scripts/reconcile-market-bars.ts --exact --apply # one request per stored session, about 9 minutes for 300
```

Limits:

- A symbol with no row on the newest stored session (suspended, delisted) is not checked by the daily run. It is checked on the day it has a row again, and by the full check.
- `adjusted_as_of` is a day. A row read on the very day of a corporate action, before the feed had re-adjusted, looks like one read after. Only `--exact` finds it. Run `--exact` after a history load that was made on a trading day.
- If the feed's history lacks one of the symbol's stored dates, nothing is reloaded for it; the run exits 1 and names the symbol, every day, until someone looks.
- More than 150 re-adjusted symbols in one daily run is treated as a fault of the feed: nothing is reloaded and the run exits 1, every day, until the full check is run by hand.
- `adjusted_as_of` differs between rows of one symbol in normal operation (each daily row carries its own day). Equal bases, different dates.

Above 40 stored sessions to read again in one daily run, the session shared by the most symbols is always read and the others take turns, counted in working days (the workflow runs Monday to Friday): each is read within `ceil(others / 39)` consecutive working-day runs. A run that leaves sessions for later says how many in a warning.

Accepted limit of the threshold: a change of one dong (0.001) in the adjusted price of a stock priced near 1,000 dong is below the absolute part (0.0015) and is not seen.

The one case the daily check cannot see (a session read on the day of a corporate action before the feed re-adjusted, when other rows of the symbol were read later that same calendar day) is covered by `.github/workflows/market-bars-exact-check.yml`: every Saturday it reads every stored session again as a dry run (`reconcile-market-bars.ts --exact`, nothing written), prints the symbols it finds in a warning and ends red if there are any. A person then runs the same command with `--apply`.

When the daily step leaves something undone it prints a GitHub annotation (`::warning title=market_daily_bars adjusted prices::...`) naming the symbols or sessions, because the step itself is allowed to fail.

## Daily import

Last step of `.github/workflows/production-bar-import.yml`, `continue-on-error`, after the scan has been triggered:

```bash
npx tsx scripts/import-market-bars.ts --session-date "$SESSION" --budget-seconds 240 --deadline-epoch "$DEADLINE"
```

In order, each run:

1. stores its own session, first, so that an older session that fails slowly cannot use up the time before today's is reached;
2. looks at the ten trading sessions before its own (VNINDEX bars) and loads every one that has no row in the table, oldest first. A session an earlier run missed (feed down, answer refused, the fallback run cancelled as redundant before this step) is therefore loaded by the next run that gets here. A session read on a later day is stored with source `vndirect:finfo:backfill` and that day's `adjusted_as_of`. Sessions that have rows are not touched;
3. makes the adjustment check above.

One session failing does not stop the others. A session that is still missing afterwards is named in `::warning title=market_daily_bars sessions::...` and the step exits 1. Paper Lab's free universe waits for a session with no bars, so this warning means it is waiting.

**Time.** `continue-on-error` does not cover the job's timeout, and a job that times out is not `success`: `prospective-recorder.yml` runs only after a successful import, so the prospective record of that session would not be written by that run. The job took 27 to 36 minutes in the eight successful runs from 8 to 21 December 2026 (before the foreign-trade and market-bars steps existed). The step therefore stops itself: it starts no new session and no new symbol reload after 240 seconds, or after minute 48 of the job, whichever is earlier, and does not start at all past minute 48. Its own timeout is 6 minutes, as a backstop: an operation already in progress at the deadline is not interrupted by the deadline, only by that timeout. The job's limit is therefore 60 minutes (it was 45, then 55): minute 48 is counted from a step that runs after checkout, and 48 + 6 plus those first minutes has to fit with five minutes to spare, or a step that started late would time the job out and cost the prospective record after all. A reload in progress is finished (one transaction per symbol). What was not started is named in a warning and done by the next run that gets as far as this step, which works from what is stored.

**Why minute 48.** The limit was minute 41 until 22 December 2026. On that day, the first run with every step in place, the steps before this one took 39 minutes (the equity fetch alone 30 min 27 s) and the step began two minutes before its limit; it then needed 36 seconds. Minute 48 leaves nine. 

**A session the step missed.** The later scheduled run of the same day used to be cancelled by its gate as soon as the session was imported and scanned, whether or not `market_daily_bars` had it, so a missed session waited for the next day's run, after that evening's Paper Lab run. The gate now also asks for the session's rows in `market_daily_bars` (`--require-market-bars`, under the same condition as this step). When they are the only thing missing, the run loads them in a step of its own right after the gate ("Load only the whole-market bars") and is then cancelled like a redundant run: nothing is imported or scanned again, and the prospective recorder is not triggered a second time. If that load fails too, the next day's run catches the session up.

The alternative, a workflow of its own started when the import completes (as `prospective-recorder.yml` is), was not taken: it would repeat the checkout, the installs and the production-target checks for a step of 36 seconds, it could only be tried once it is on the default branch, and it would add a third workflow to the chain. It becomes the better choice if the steps before this one come to need more than about 45 minutes.

Exit 0 stored (or already stored) and the adjustment check complete; exit 3 nothing storable (the session is today and it is before 15:30 ICT, no rows, or fewer than 100 HOSE instruments traded), with `refusal=<reason>`; exit 1 error, or the session is stored and the adjustment check was not completed.

A session is refused whole (exit 1, nothing stored) when the feed's answer is not known to be complete (the rows received are not as many as its `totalElements`) or when an instrument with matched volume has a zero price. Rows already stored for the session are never changed; a second run adds only missing symbols.

A session missed for more than ten trading sessions is not filled by the daily run. Fill it with the history load below.

**Accepted limits.** A session the feed answered with some symbols missing, but which still passed the checks (at least 100 HOSE instruments traded, as many rows as `totalElements`), is not completed later: an earlier session that has any row is never touched. A symbol present on a caught-up session but absent from the newest stored one is not looked at by the daily adjustment check; it is covered by the full check and by the weekly `--exact` run.

## History load

```bash
npx tsx scripts/backfill-market-bars.ts --sessions 300            # dry run
npx tsx scripts/backfill-market-bars.ts --sessions 300 --apply
npx tsx scripts/backfill-market-bars.ts --from 2026-12-01 --to 2026-12-21 --apply
```

**Measured on production, 22 December 2026** (300 sessions, 8 October 2025 to 21 December 2026, 469,496 rows, 1,642 symbols):

| Run | Time |
|---|---|
| `backfill --sessions 300`, dry run | 4 min 31 s |
| `backfill --sessions 300 --apply` | 23 min 10 s: writing is about five times the reading |
| `reconcile --exact`, dry run | 8 min 41 s |

The table then held 121 MB (heap 101, indexes 19), about 258 bytes a row. The Saturday `--exact` job has 30 minutes and stops reading by itself after 20 (`--budget-seconds 1200`), so that it still prints what it found and how many sessions it left; at 300 sessions it uses about a third of that, setup included. The stored history grows by about 21 sessions a month and the check reads every one, so the job's limit has to be looked at again before the table holds about 800 sessions.

Dry run by default. Only trading sessions (a VNINDEX bar in the database). A session that already has any row is skipped whole; one transaction per session; 0.4 s between sessions; can be run again. Rows carry `source = "vndirect:finfo:backfill"`. Every call, also one that stores nothing, ends with the full adjustment check; with `--apply` the symbols found are reloaded.

Size: about 1,540 rows a session; 300 sessions is about 460,000 rows.

## Not covered

- Instruments on other floors of the feed (OTC funds, Bloomberg indices, currencies, commodities) are not stored.
- Whether the feed keeps the history of delisted symbols was not checked; a history load may be missing them (survivorship).
