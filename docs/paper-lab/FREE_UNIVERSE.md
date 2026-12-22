# Paper Lab free universe

**What it is.** A second way for the Paper Lab daily job to run a session. Each agent chooses from every stock of HOSE, HNX and UPCOM that has a bar on the session, by its own rule, instead of from the scanner's candidates. The purpose is data: trades in every kind of market, with what the scanner would have said stored next to each one, so that filters can be judged later.

**What it does not touch.** The scanner, the Thiết lập page, the dashboard's Gate 1, market context, the prospective recorder and `stock_daily_bars`. It is Paper Lab only.

**State.** Off by default. Not yet run against a database.

## Switches

| Variable | Default | Effect |
|---|---|---|
| `PAPER_LAB_FREE_UNIVERSE` | off | `true`: sessions are processed in the free universe |
| `PAPER_LAB_DNA_ENGINE` | off | must be `true` with it; the job refuses to run otherwise |
| `PAPER_LAB_GATE1_BLOCKS_ENTRIES` | off in the free universe; on otherwise | `true`: each manager's own Gate 1 rule applies again |
| `PAPER_LAB_TREND_REGIME_GATES` | off in the free universe; on otherwise | `true`: the trend regime applies again as each manager's rules are written: it blocks entries in an avoided regime, is a confirmation that can be missing, forces exits, and "dual uptrend" needs the VNINDEX above its MA50 |
| `EARLY_ENTRY_V1_ENABLED` | off | the scanner's flag; while off, Early Bird (`devils_advocate`) has no signal and never buys |

Before turning it on: migrations `20261222130000_add_market_daily_bars`, `20261222140000_add_paper_position_pending_exit` and `20261222150000_add_agent_decision_scanner_view` applied, and `market_daily_bars` loaded with at least 200 sessions (`scripts/backfill-market-bars.ts`, see `docs/trading/market-daily-bars.md`). A session whose bars are not in `market_daily_bars` waits, as a session without equity bars does today.

## A session, step by step

1. **Read.** The session's rows of `market_daily_bars` and the 200 sessions before it, in two queries.
2. **Screen every stock** (type `STOCK`; ETFs and fund certificates are stored but not offered). Per symbol, once for all agents: the traded bar, MA20, MA50, ATR, and the scanner's own pure functions on these bars: gate2 setup, relative strength, early entry, tradability. Tradability and the gate2 verdict are recorded. Neither removes a symbol.
3. **Per agent:** keep the stocks that pass its entry rule (`setupPasses`, the function the evaluator itself uses); drop those the session could not have filled the agent's largest order in (below); order the rest (table below); take the first 15; put the symbols the agent holds in front. Bundles are built for those only.
4. **Decide** with the DNA evaluator, **fill** with the engine, under the limits below.
5. **Close out** as before: stops and targets, snapshots, metrics, rankings.

The session's ledger row carries `context_schema_version = 2.2.0` and its summary `universeMode: "free"`. Scan-universe sessions keep 2.1.0. The two kinds are not comparable; read one or the other.

## Prices

Indicators are computed on the history **adjusted as of the session**: the stored adjusted prices, rescaled until the session's bar is back at the price that traded. A corporate action after the session cannot change what an agent saw on it. Fills, stops, targets and cash use the traded price.

A position held over an ex-rights, split or dividend date is brought onto the new price **before** the session is traded (`engine/corporate-actions.ts`). For an adjustment factor `f` (0.8 for a 20% adjustment): every price level of the position (average entry, stop, target, trailing stop, high-water mark, risk per share) is multiplied by `f`, the quantity is divided by `f` and rounded down to a whole share, and the fraction left over is paid in cash at the ex-date reference price. The position is worth the same before and after. It is done once per position per session (`paper_positions.corporate_action_session`), so a resumed session does not repeat it. The summary lists the symbols in `freeUniverse.heldWithAdjustment` and each rescaled position in `freeUniverse.corporateActionsApplied`.

Two things to know about it:

- **One rule for every kind of action.** The bar table gives the size of an adjustment, not its kind. A cash dividend is therefore treated like bonus shares: the holder gets shares worth the dividend instead of cash. The value is right; the share count of such a position is not what a real account would show, and it can be an odd lot.
- **Where the factor comes from.** Normally from the stored adjusted prices (`source: adjusted_prices`). If the import's reload step has not run for the symbol by the time Paper Lab processes the ex-date (it failed, or ran out of time), the stored history shows no adjustment. For HOSE and HNX the exchange's reference price of the session is then used: it equals the previous close except on an ex-date (`source: reference_price`); the session's indicators are computed with the same factor. On UPCOM the reference price is an average price, not the previous close, so this fallback does not exist there: an UPCOM position is not rescaled until the reload has run, and if Paper Lab processes the ex-date first, its stop can be hit by the adjustment.

A factor outside 0.05 to 20 is not applied and is reported as an error of the session.

## Shown only what could have been bought

A candidate must be a stock the session could have filled the agent's **largest allowed order** in: the session did not close at the ceiling, and a tenth of its matched value covers `NAV × min(the agent's cap per symbol, 20%)`. With 500 m of capital that is a session with 600 m to 1 bn matched, depending on the agent.

This is not the scanner's tradability rule (a fixed floor on 20-session averages); the threshold is the agent's own order against that session's own trading. It was added after a dry run on 20 real sessions (23 Nov to 21 Dec 2026) without it: the RS Rotator had about 430 qualifying stocks a session, the first 15 by RS50 were almost all illiquid, and 176 of its 195 buy decisions were refused for volume; Mean-Reversion Dip lost 113 of 146 the same way.

Held symbols are always shown. The summary gives, per agent, `qualifying` (passed the rule), `fillable` (of those, could have been bought) and `shown`.

## The order an agent is shown its candidates in

The DNA says which stocks qualify, not which of two qualifying stocks comes first. This order is an addition, defined in `free-universe/agent-ranking.ts`:

| Agent | Its rule | Order |
|---|---|---|
| `aggressive_investor` (Breakout Hunter) | gate2 A, RS20 ≥ 0, volume ≥ 1.5 × MA20 | gate2 rank score, then volume ratio |
| `swing_trader` (Swing Tactician) | gate2 A or B, volume ≥ 1.2 × MA20 | gate2 rank score, then volume ratio |
| `safe_investor` (All-Weather) | gate2 A, above MA50 | gate2 rank score |
| `risk_manager` (Risk Warden) | gate2 A, above MA50 | gate2 rank score |
| `momentum_investor` (RS Rotator) | above MA50, RS20 ≥ 0, RS50 ≥ 5 | RS50, then RS20 |
| `value_investor` (Pullback Operator) | dual uptrend, above MA50, RS50 ≥ 0, close in the pullback zone | RS50 |
| `mean_reversion_trader` | above MA50 and close ≤ 95% of MA20 | close ÷ MA20, lowest first |
| `devils_advocate` (Early Bird) | early-entry signal acceptable, RS20 ≥ 0 | RS20 |
| `trend_follower` (Trend Rider) | dual uptrend, above MA50 | average traded value of 20 sessions |

Ties are broken by the symbol. Trend Rider's rule has no quantity to order by; traded value says nothing about the strategy and only prefers what can be filled. It is marked `ruleHasNoQuantity` in the code.

## What limits a fill

These apply to orders, not to which stocks an agent may look at (`engine/fill-constraints.ts`):

- no bar on the session: no order;
- a buy is not filled in a session that closed at the ceiling price (`at_ceiling`);
- a sell is not filled in a session that closed at the floor price (`at_floor`);
- an order above 10% of the session's order-matched volume is refused whole, not cut down (`exceeds_volume_cap`);
- the entry price must lie between the session's real floor and ceiling.

A refused order is stored `REJECTED` with the code at the start of its reason.

A stop or target exit that the session does not allow stays on the position (`pending_exit_reason`, `pending_exit_since`), is listed in the summary's `blockedExits`, and is tried again on every following session. When it goes through it sells at that session's close, even if the price is back above the stop. An agent's own EXIT or REDUCE that is refused is not carried over: the agent decides again next session.

A stop is filled at the stop price, unless the session opened at or below it: then it is filled at the open (`min(stop, open)`), because the stop price never traded. A target is filled at the target, unless the session opened at or above it: then at the open (`max(target, open)`). When a session opens above the target and later trades below the stop, it is a target exit at the open. This needs the session's opening price, which only the free universe's bars carry; the scanner-universe mode fills at the stop or target as before.

Tradability does not stop an order in the free universe.

## What is stored with each buy

`agent_decisions.scanner_view` (BUY and ADD of free-universe sessions; null elsewhere):

| Field | Meaning |
|---|---|
| `inScannerUniverse` | the symbol is `active` in `stock_symbols` |
| `tradabilityPassed`, `tradabilityReasons` | the scanner's tradability rule on these bars |
| `gate2Quality`, `gate2TerminalCode` | the scanner's gate2 function on these bars |
| `scanCandidateQuality` | the tier the scanner's own scan of the session gave it, if it surfaced it |
| `gate1Level`, `gate1OnRecord` | Gate 1 of the session; `gate1OnRecord: false` means none was stored and WARNING was assumed |
| `trendRegime` | the lab's trend regime of the session |
| `indexAboveMa50` | VNINDEX close above its MA50 on the session (null if it could not be computed) |
| `marketGates` | which market conditions applied to the decision |
| `floor` | HOSE, HNX or UPCOM |
| `candidateRank`, `qualifyingForAgent`, `fillableForAgent`, `rankKeys` | where the symbol stood in the agent's order, how many passed its rule, how many of those could have been bought, and the numbers it was ordered by |
| `avgValueVnd20` | average matched value of 20 sessions |

`gate2Quality` is computed on `market_daily_bars`. The scanner runs on `stock_daily_bars`, whose adjusted prices are spliced for many symbols, so the two can disagree; `scanCandidateQuality` is what the scanner actually said.

## Market conditions inside the rules

Gate 1 and the trend regime (`avoidedRegimes`, the regime-alignment confirmation, `regimeExitAtOrBelow`) are both off by default in the free universe, by the user's decision of 22 December 2026. With the scanner's universe (`PAPER_LAB_FREE_UNIVERSE` not `true`) an unset flag means the DNA as written, both rules on, so a deployment that sets none of these variables behaves as before; `true` or `false` set explicitly decides in either universe. In the free universe regime alignment is taken as given. Both are still stored with every decision.

`requireDualUptrend` (Trend Rider, Pullback Operator) is two conditions: the stock above its own MA50, and the VNINDEX above its MA50. The stock's half is stock picking and always applies. The index's half is a market condition and, by the user's decision of 22 December 2026, is under the same switch as the trend regime: off by default, on with `PAPER_LAB_TREND_REGIME_GATES=true`. Where the index stood is stored with every buy (`indexAboveMa50`). With the switch off, "dual uptrend" in the table above reads "above MA50".

The confidence score still has a "dual uptrend" feature and a regime feature (`dna/confidence.ts`): with the index below its MA50 a buy is made with a lower confidence, which changes the number stored with the decision, not whether the rule passes.

## Known limits

- Not run against a database. The session path is covered by unit tests with an in-memory stand-in for the tables it reads.
- Corporate actions on held positions: a cash dividend is paid in shares, and an UPCOM ex-date whose adjusted prices were not reloaded in time is missed (above).
- The whole-market read is about 300,000 rows per session. Its time and memory on the production database have not been measured. In a dry run with the rows already in memory, reading and screening a session took about 2 s.
- The early-entry signal costs about 0.1 s a symbol (measured on ten liquid stocks with 200 bars). It is computed last and only for Early Bird: for stocks that pass the rest of its rule and could be bought, and for what it holds. Its `qualifying` count therefore equals its `fillable` count. Bundles of the other managers carry `earlyEntry: null`; their rules do not read it.
- An agent's decisions for a session are made on all its bundles at once; orders are then tried in order. A buy refused for volume does not count toward the day's new positions, so the next candidate is tried.
- Whether finfo keeps the history of delisted symbols was not checked.
