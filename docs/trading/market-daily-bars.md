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

So after storing a session the import reads the previous stored session again. A symbol whose adjusted close there no longer equals the stored one has been re-adjusted. Its `ad_*` are then replaced for every stored date from the symbol's history, in one transaction, and `adjusted_as_of` is set to the day of the reload. Raw columns are not in that update.

Limits:

- Only symbols that have a row on the previous stored session are checked. A symbol that did not trade or was not listed that session is not, until it has a row on a later one.
- If the feed's history lacks one of the symbol's stored dates, nothing is reloaded for it and the import exits 1 naming the symbol. Until someone looks, that symbol's adjusted series is on two bases.
- More than 150 re-adjusted symbols in one daily run is treated as a fault of the feed: nothing is reloaded and the import exits 1.
- `adjusted_as_of` differs between rows of one symbol in normal operation (each daily row carries its own day). Equal bases, different dates. It tells when a row's adjusted prices were read, not whether two rows agree.

## Daily import

Last step of `.github/workflows/production-bar-import.yml`, `continue-on-error`, 10-minute limit, after the scan has been triggered:

```bash
npx tsx scripts/import-market-bars.ts --session-date "$SESSION"
```

Exit 0 stored (or already stored); exit 3 nothing storable (the session is today and it is before 15:30 ICT, no rows, or fewer than 100 HOSE instruments traded), with `refusal=<reason>`; exit 1 error. Rows already stored for the session are never changed; a second run adds only missing symbols.

A session this step misses is not filled by the next day's run. Fill it with the history load below.

## History load

```bash
npx tsx scripts/backfill-market-bars.ts --sessions 300            # dry run
npx tsx scripts/backfill-market-bars.ts --sessions 300 --apply
npx tsx scripts/backfill-market-bars.ts --from 2026-12-01 --to 2026-12-21 --apply
```

Dry run by default. Only trading sessions (a VNINDEX bar in the database). A session that already has any row is skipped whole; one transaction per session; 0.4 s between sessions; can be run again. Rows carry `source = "vndirect:finfo:backfill"`. With `--apply`, if the table already held sessions, it ends with the same adjustment check against the newest of them, without the 150-symbol ceiling.

Size: about 1,540 rows a session; 300 sessions is about 460,000 rows.

## Not covered

- Instruments on other floors of the feed (OTC funds, Bloomberg indices, currencies, commodities) are not stored.
- Whether the feed keeps the history of delisted symbols was not checked; a history load may be missing them (survivorship).
