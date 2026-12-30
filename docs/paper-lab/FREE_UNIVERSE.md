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

Before turning it on: migrations `20261222130000_add_market_daily_bars`, `20261222140000_add_paper_position_pending_exit`, `20261222150000_add_agent_decision_scanner_view`, `20261222160000_add_paper_position_corporate_action` and `20261222180000_add_paper_position_fraction_realized` applied, and `market_daily_bars` loaded with at least 200 sessions (`scripts/backfill-market-bars.ts`, see `docs/trading/market-daily-bars.md`). A session whose bars are not in `market_daily_bars` waits, as a session without equity bars does today.

## A session, step by step

1. **Read.** The session's rows of `market_daily_bars` and the 200 sessions before it, in two queries.
2. **Screen every stock** (type `STOCK`; ETFs and fund certificates are stored but not offered). Per symbol, once for all agents: the traded bar, MA20, MA50, ATR, and the scanner's own pure functions on these bars: gate2 setup, relative strength, early entry, tradability. Tradability and the gate2 verdict are recorded. Neither removes a symbol.
3. **Per agent:** keep the stocks that pass its entry rule (`setupPasses`, the function the evaluator itself uses); drop those the session could not have filled the agent's largest order in (below); order the rest (table below); take the first 15; put the symbols the agent holds in front. Bundles are built for those only.
4. **Before any agent decides:** positions held over a price adjustment are rescaled (Prices, below); then exits that were due on an earlier session and could not be filled are tried (What limits a fill, below).
5. **Decide** with the DNA evaluator, **fill** with the engine, under the limits below.
6. **Close out** as before: stops and targets, snapshots, metrics, rankings.

Steps 3 and 5 run agent by agent; step 4 runs once, between steps 2 and 3.

**A session that is run again** (the first run was killed, or failed) continues where it stopped. A decision, what it was shown and what it said are written in one transaction, so there is no half-written decision. An agent decides only on the symbols it has no decision for yet; a decision that already has an order, filled or refused, is not executed again; a rescale and a position check are each once per position per session.

**A decision that could not be stored** (the write failed) does not stop the symbols after it. But its session is not completed: after the agents, before close-out, the job fails the session. Its ledger row stays `STARTED`, the job answers `ok: false` ("… decision(s) could not be stored … the next run resumes it"), later sessions wait behind it, and the next run 15 minutes or more later resumes it as above.

**An agent executes only when all its decisions of the session are stored.** An agent with a decision missing executes nothing that run. Had the stored ones been filled, the resumed run would build the agent's view from a portfolio those fills had changed, the symbol whose decision was missing could be gone from that view, nobody would decide on it, and the session would complete without anyone noticing. The resumed run therefore sees the portfolio the first run saw, stores what is missing, and executes then. An agent that has begun to execute decides nothing more for the session.

**Three such failures and the session is completed without those decisions**, so that one failing write cannot hold every later session. The count is of this failure only (`decisionWriteFailures`, kept on the session's ledger row while it waits; runs that died for another reason are not counted). When it gives up, the session's summary lists the decisions in `decisionsNotWritten`, has `decisionWriteFailures: 3`, and a line in `errors` starting `GAVE UP:`. That list is written on the session's ledger row before the agent concerned executes anything, so a run that dies between the two does not lose it: the next run reads it back. These writes, and the one that completes the session, are made only while the run still owns the session: they are conditional on the ledger row's `attempts` as the run's own claim wrote it (not as read afterwards, when the row may already be another run's). A run that was taken over and carried on is refused and stops; its session is reported as failed, not completed.

**A session with decisions or orders is never skipped.** A session more than five sessions behind the newest is normally skipped. Not one that a run already stored decisions or orders for: it is resumed and closed out first, however old, because skipping it would leave fills with no close-out and no snapshot.

The session's ledger row carries `context_schema_version = 2.2.0` and its summary `universeMode: "free"`. Scan-universe sessions keep 2.1.0. The two kinds are not comparable; read one or the other.

## Prices

Indicators are computed on the history **adjusted as of the session**: the stored adjusted prices, rescaled until the session's bar is back at the price that traded. A corporate action after the session cannot change what an agent saw on it. Fills, stops, targets and cash use the traded price.

A position held over an ex-rights, split or dividend date is brought onto the new price **before** the session is traded (`engine/corporate-actions.ts`). For an adjustment factor `f` (0.8 for a 20% adjustment): every price level of the position (average entry, stop, target, trailing stop, high-water mark, risk per share) is multiplied by `f`, the quantity is divided by `f` and rounded down to a whole share, and the fraction left over is paid in cash at the previous close in the new price. The position is worth the same before and after. It is done once per position per session (`paper_positions.corporate_action_session`), so a resumed session does not repeat it. The summary lists the symbols in `freeUniverse.heldWithAdjustment` and each rescaled position in `freeUniverse.corporateActionsApplied`, also those a run that did not finish had rescaled (each rescale leaves a `system_logs` row, job `paper-lab-corporate-action`, in the same transaction). The new quantity can be an odd lot: an agent's EXIT sells all of it, a REDUCE stays on 100-share lots.

**Which adjustment a position gets** (`free-universe/held-adjustments.ts`). Every position is in the price of one session: the one it was last rescaled on (`corporate_action_session`), or else the one it was opened on. The factor is the change, between that session's row of `market_daily_bars` and the current session's, of adjusted close ÷ close. It is not read from two neighbouring bars, so a symbol with no bar on its ex-date is rescaled on the next session that has one, once, and two adjustments since the position was opened are applied as one factor. An ex-date on the session itself that the stored rows do not show yet (below, "Where the factor comes from") is multiplied on top of that: a position that had missed an older adjustment and meets a new ex-date on the same session gets both. The rows are read once per session for all held symbols, not per position. A symbol with no bar on the session is left alone that session.

**The books after a fraction was paid.** The cash for the fraction comes off the cost of the shares that remain: cost before = cost after + cash, exactly, so the average entry of a position that was paid a fraction is slightly different from old entry × `f`. The gain or loss on the fraction is not a trade row of its own (a paper trade has a whole number of shares, and one row per corporate action would count as a win or a loss in every trade statistic); it is realized by the sale that closes the remaining shares. The position's open risk (`risk_amount_vnd`) is recomputed from the new entry, stop and quantity. Summed, trades, open risk and cash agree.

One exception. With few shares and a large gain the cash can be more than the remaining shares cost, or leave the entry at or under the rescaled stop (one share bought at 1, factor 0.6, paid at 60: an entry of −39). Then the entry is simply old entry × `f`, and the cash less the fraction's own cost is added to `paper_positions.fraction_realized_vnd`: a realized result that is in no trade row and in no trade statistic. It is also in the summary (`corporateActionsApplied[].fractionRealizedVnd`). In both cases: cash received = cost given up + that figure, to the dong.

After a partial sale, in either universe mode, `risk_amount_vnd` is recomputed for the shares still held.

**A position that could not be rescaled** (its factor is outside 0.05 to 20, the rescale would leave less than one share, the position changed twice while it was being written, or it cannot be told from the stored rows whether there was an adjustment at all: `adjustment_unknown`, factor null) stays in the old price, and the session does not trade it: no decision of the agent on that symbol is executed, and its stop and target are not checked. It is listed in `freeUniverse.positionsNotAdjusted` with the reason, and in the session's errors. The next session tries again.

Two things to know about it:

- **One rule for every kind of action.** The bar table gives the size of an adjustment, not its kind. A cash dividend is therefore treated like bonus shares: the holder gets shares worth the dividend instead of cash. The value is right; the share count of such a position is not what a real account would show, and it can be an odd lot.
- **Where the factor comes from.** Normally from the stored adjusted prices (`source: adjusted_prices`). If the import's reload step has not run for the symbol by the time Paper Lab processes the ex-date (it failed, or ran out of time), the stored history shows no adjustment. For HOSE and HNX the exchange's reference price of the session is then used: it equals the previous close except on an ex-date (`source: reference_price`); the session's indicators are computed with the same factor. This is done only when the symbol's last stored bar is the session right before this one. Against an older close the ratio is ordinary price movement, so nothing is inferred; for a held position the session's errors then say so. On UPCOM the reference price is an average price, not the previous close, so this fallback does not exist there: an UPCOM position is not rescaled until the reload has run, and if Paper Lab processes the ex-date first, its stop can be hit by the adjustment.

A factor outside 0.05 to 20 is not applied and is reported as an error of the session (see "A position that could not be rescaled").

**Turning the free universe on with positions already open.** A position opened under the scanner's universe has no `corporate_action_session`, so it is taken to be in the price of the session it was opened on, and every adjustment since then is applied on the first free-universe session. That is right for a position that has not been through an ex-date, and for one whose levels were never moved after it. A position that passed an ex-date AND had its trailing stop raised afterwards has levels in two prices; no rule can repair that. Check open positions against corporate actions since their opening before the switch, or start from a reset.

**What such a position is worth.** Its quantity and cost are still in the old price while the session's close is in the new one, so close times quantity would be `factor` times its value (half, after a 2-for-1 split) and the NAV would jump. It is valued by an estimate instead (`src/lib/paper-lab/portfolio/position-valuation.ts`), and the estimate is named in the snapshot's holding (`valuation`) and in the summary's `positionsNotAdjusted` (`valuation`, `markKvnd`):

- `pre_adjustment_basis`: close / factor, the close put back on the position's own price. For `less_than_one_share` and `position_kept_changing`, where the factor is the real size of the adjustment.
- `carried_forward`: the mark of the portfolio's snapshot before the session (the position's cost if there is none). For `adjustment_unknown` (no factor) and for `factor_out_of_range`: a factor that was refused for the position as no corporate action is not then trusted for its value.

The estimates are made once, right after the adjustments and before any agent decides. The same valuation gives the NAV an agent is shown and its orders are sized on, the snapshot, the NAV of the performance row and the Arena page their figure. An estimated holding carries its position's id (`positionId`) in the snapshot; the page reads an estimate for that position only, never for another position in the same symbol. Nothing is stored on the position: the lookup starts from the position's own basis on every session, so a position that stays unadjusted is reported again, with its factor to date, and estimated again, until it is adjusted or closed. Every other position is at the session's close.

**A held stock with no bar on the session** (suspended, or missing from the import) is `carried_forward` too, in both universes: it keeps the mark of the snapshot before, and its cost only if it was never in one. Until 25 Dec 2026 it went back to its cost, so the NAV dropped the whole gain or loss until the bar returned. It is named in `heldWithoutBar`, not in `positionsNotAdjusted`.

**The two manual routes.** `POST /api/paper-lab/mark-to-market` reads the scanner's bars and knows no estimates, so on a session of the free universe it answers 409 (`paper_lab_free_universe_session`) and changes nothing. `POST /api/paper-lab/recalculate-performance` takes each NAV from the session's own snapshot, estimates included, in either universe; it answers 409 when the session has no snapshot or is not finished.

Limits of the estimate: a carried-forward mark does not move for as long as the position stays unadjusted; and an adjustment known only from the reference price (the rows not yet reloaded) is seen on the ex-date only, so if the reload has still not run by the next session the position is at close times old quantity for that session.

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

Such a waiting exit is tried **before the agents decide** on the next session, not at its close-out, in both universe modes. If it fills, the position is gone before the agent looks (the agent may buy the symbol again that same session if its rule says so). If it still cannot be filled, the position stays for sale: a BUY or ADD of the agent on that symbol is refused (`Exit pending (...)`), and an EXIT or REDUCE of the agent that does fill, in part or whole, is recorded with the original reason (for example `STOP_LOSS_HIT`), not as an agent exit.

A stop is filled at the stop price, unless the session opened at or below it: then it is filled at the open (`min(stop, open)`), because the stop price never traded. A target is filled at the target, unless the session opened at or above it: then at the open (`max(target, open)`). When a session opens above the target and later trades below the stop, it is a target exit at the open. This needs the session's opening price, which only the free universe's bars carry; the scanner-universe mode fills at the stop or target as before.

**A position is not checked on the session it was bought on**, in both universe modes. It is bought at the close, so that session's open, high and low are prices from before it: they cannot stop it out, reach its target or raise its trail. It is marked for the session, and its high-water mark starts at the price it was bought at. The next session checks it like any other. **An add** is also bought at the close, but the shares already held were there all session: they are checked on the levels they had before the add. If the session took them out, or raised their trail to the price of the add or above it, the add is refused (`Exit due this session (...)`, `Trailing stop at or above the price`). Otherwise the new entry, stop and target count from the next session, and the high-water mark starts again at the price of the add. Before 30/12/2026 new positions were checked on their own entry bar: of the 11 closed on 25, 28 and 29/12, five were closed by that (BSI, HAH, AMS, CMG, PAN). Those rows were left as they are.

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

**The confidence score still reads the market**, whatever the switches say (`dna/confidence.ts`): two of its five features are the trend regime's fit with the manager (`regime`: Gate 1 level, trend regime and the regime's own confidence) and "dual uptrend" including the index half (`dual`). The switches decide what may BLOCK a trade; they do not take these features out of the score. Where the score is used:

- it is stored as the decision's `confidence`, after the market-memory adjustment, clamped to the manager's floor and ceiling;
- it is 20% of the opportunity score with which the rotation rule compares a new candidate against the weakest holding (`dna/rotation.ts`), so in a weak market a candidate is somewhat less likely to displace a holding;
- it is not used for position size, for the entry rule, or for the order candidates are shown in.

The confidence score still has a "dual uptrend" feature and a regime feature (`dna/confidence.ts`): with the index below its MA50 a buy is made with a lower confidence, which changes the number stored with the decision, not whether the rule passes.

## What changed with the switch off

The free universe is off by default, but this work changed four things in the scanner-universe mode too. They are consequences of the fill limits, which apply in both modes.

- **Exits that were waiting are tried before the agents decide**, not at close-out (`settlePendingExits`). An exit that fills frees its cash before the agents look, and the agent may buy the same symbol again that session.
- **A position waiting to be sold takes no BUY or ADD**, and an EXIT or REDUCE of the agent that fills on it is recorded with the waiting exit's reason.
- **A session is resumed per symbol.** An agent that had stored some decisions before a crash is no longer passed over; a session with a decision that could not be stored is failed and resumed instead of completed, and an agent with a decision missing executes nothing until it is stored (above).
- **A session with decisions or orders is never skipped** for being too far behind or for missing bars (above).
- **Open risk after a partial sale** is for the quantity still held.

The order of the steps in both modes is pinned by `src/lib/paper-lab/jobs/session-step-order.test.ts`.

## Known limits

- Not run against a database. The session path is covered by unit tests with an in-memory stand-in for the tables it reads. The whole daily job has been run through an ex-date on a local Postgres with made-up bars (`scripts/paper-lab-ex-date-rehearsal.ts`, local hosts only; 32 checks: one position rescaled from the stored adjusted prices, one from the reference price, neither stopped out, a second run changes nothing, the next session rescales nothing; then a session on which the database refuses decisions once, and one on which it refuses them every time). It is a script, not part of the test suite: nothing in CI runs it.
- **The factor of an adjustment is read from rounded prices**, so it is right to three or four digits, not exactly. A 2-for-1 seen through a reference price of 15.16 against a close of 30.31 is 0.50016: 1,000 shares become 1,999 and the rest is paid in cash, where the company gave 2,000. The same holds for a factor read from stored adjusted prices (two decimals). The factor is not snapped to a round ratio, because there is no record of the official event to snap it to. The value of the position is unchanged either way.
- **Two small steps on one session are not applied.** An adjustment is applied when the combined factor differs from 1 by more than 0.5%. A reference-price step under 0.5% is not read as an adjustment at all (it cannot be told from rounding), so a stored change under 0.5% together with a reference-price step under 0.5%, up to almost 1% between them, is not applied on that session. The position is not stamped, so a later session applies them once the stored prices show both and their product passes 0.5%.
- **A stock halted for more than 30 calendar days.** On the first session it has a bar again, the row before the session is outside what is read, so a position in it is `adjustment_unknown` and sits that session out. The next session is ordinary.
- **The cost per share after an adjustment is rounded to six decimals** when no fraction is paid. On a large position the cost basis can differ from the exact figure by some tens of dong.
- **Money realized without a trade** (`paper_positions.fraction_realized_vnd`) is in the agent's realized total in the daily metrics. It is not in the per-trade attribution, which reads trade rows only.
- Corporate actions on held positions: a cash dividend is paid in shares, and an UPCOM ex-date whose adjusted prices were not reloaded in time is missed (above).
- The whole-market read is about 300,000 rows per session. Its time and memory on the production database have not been measured. In a dry run with the rows already in memory, reading and screening a session took about 2 s.
- The early-entry signal costs about 0.1 s a symbol (measured on ten liquid stocks with 200 bars). It is computed last and only for Early Bird: for stocks that pass the rest of its rule and could be bought, and for what it holds. Its `qualifying` count therefore equals its `fillable` count. Bundles of the other managers carry `earlyEntry: null`; their rules do not read it.
- An agent's decisions for a session are made on all its bundles at once; orders are then tried in order. A buy refused for volume does not count toward the day's new positions, so the next candidate is tried.
- Whether finfo keeps the history of delisted symbols was not checked.
