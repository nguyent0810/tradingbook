# Cross-sectional momentum (H-B) and monthly MA200 core (H-A) — preregistration

**Date:** 2026-12-11 · **Status:** FROZEN before any outcome of H-B1 or H-B2 was computed.
**Issue:** #20 (parent #18) · **Scope:** offline research plus prospective recording. No
production file is changed; [`FORWARD-OOS-PROTOCOL.md`](FORWARD-OOS-PROTOCOL.md) is unaffected.

**Edits after the first H-B outcome is read are not permitted.** Any later change (another
lookback, decile instead of quintile, value weights, volatility scaling, another floor,
another benchmark) is a new study with its own preregistration and its own entry in the
trial count of §9.

---

## §0 What this study can and cannot do

- [`RESEARCH-CLOSURE-RECORD.md`](RESEARCH-CLOSURE-RECORD.md) closed the feasibility and M2
  hypotheses. This is a **new, separate hypothesis** about choosing *which* stocks to hold,
  not about the breakout-pullback scanner. It reopens nothing that is closed.
- All historical data is in-sample ([`OOS-DATA-AUDIT.md`](OOS-DATA-AUDIT.md)). A historical
  pass makes H-B1 or H-B2 a **candidate for prospective observation**, nothing more. No
  sentence in the results may call it validated, verified, or an edge.
- The historical test is **underpowered for realistic effect sizes** (§8). A fail is not
  evidence that the effect is absent; a pass at a realistic effect size implies the point
  estimate is probably inflated.
- ADR 0001 is unchanged: no real money on app signals. Any user-facing output carries the
  status **"Chưa kiểm chứng"** and descriptive wording (ADR 0003).

### What has already been seen — disclosed so it cannot be used silently

| seen before this freeze | consequence |
|---|---|
| VN-Index MA200 timing history, daily evaluation, 2015-01 → 2026-12 ([`GATE1-ALTERNATIVES-RESULTS.md`](GATE1-ALTERNATIVES-RESULTS.md) at `fc80080`: CAGR 8.0% vs 9.9%, max drawdown −28.0% vs −45.3%) | **H-A has no historical test** (§6) |
| Short-lookback RS (20/50 sessions), top quintile, 5–20 session horizons ([`EARLY-LEADERSHIP-STUDY.md`](EARLY-LEADERSHIP-STUDY.md) §F.5): strong in 2015–2021, ≈0 in 2022–2026 | different lookback, skip month and holding rule, but **the same family**. H-B is partially contaminated; the era criterion (P2) was not chosen because of it, and is exactly the criterion that result predicts H-B may fail |
| [`WHY-2022.md`](WHY-2022.md): from 2022 the cap-weighted index rose while the median stock fell | the primary benchmark (VN-Index) is known to be hard to beat for any equal-weighted basket in era B. This is why the equal-weight secondary (§4) is reported, and why it cannot rescue the primary |
| Horizon study of surfaced setups vs VN-Index (`bbeb308`) | unrelated selection rule; no H-B ranking was ever computed |

No H-B1 or H-B2 score, rank or portfolio return exists in this repository at the time of
this commit.

---

## §1 Data and calendar

- **Source:** `stock_daily_bars` and the VN-Index series as stored at run time, every source the importers accept (`vnstock:VCI`, `vndirect:dchart`,
  `dnse:entrade`; `(symbol, date)` is unique, so sources never duplicate a bar). *Edit 2026-12-11,
  before any outcome was computed:* the original text said `vnstock:VCI` only. Production
  replaced vnstock on 2026-12-08 (`f24158d`, same back-adjusted kVND basis, FPT within 0.06%),
  so that filter would have truncated the final months and made live symbols look delisted. The run records max bar date, row count and the commit SHA in `results.json`.
- **Session calendar:** VN-Index bar dates. **T** = the last VN-Index session of a calendar
  month (decision). **e** = the first VN-Index session after T (execution, at the open).
  **x** = the execution session of the next month (exit, at the open).
- **Historical window, fixed:** holding months **2015-01 through 2026-11** inclusive
  (decisions T = last session of 2014-12 through last session of 2026-10; final exit
  x = first session of 2026-12). At most 143 holding months.
- **Eras, by holding month:** era A = 2015-01 → 2021-12 (84 months); era B = 2022-01 →
  2026-11 (59 months). Same split as every earlier phase.
- Prices are in thousand VND as stored; floors compare through `equityPriceToVnd` and
  `tradedValueVnd` (`src/lib/scanner/price-units.ts`).

## §2 Eligible universe at decision session T

A symbol is **eligible at T** iff all hold, using only bars dated ≤ T:

| # | rule | source |
|---|---|---|
| E1 | ticker is exactly three letters A–Z (excludes ETFs, covered warrants, index rows); the `active` flag is **not** consulted | — |
| E2 | member of `resolvePointInTimeUniverse(T)` with `DEFAULT_PIT_UNIVERSE_OPTIONS` (300-day window, ≥120 bars in window, last bar ≤ 21 days stale) | `point-in-time-universe.ts` |
| E3 | has a bar dated **exactly T** | — |
| E4 | ≥ **252** bars dated ≤ T; let t be the index of T in the symbol's own bar series | — |
| E5 | 20-bar mean volume ending T ≥ `TRADABILITY_MIN_AVG_VOLUME_20` (100,000 shares) | `tradability-constants.ts` |
| E6 | 20-bar mean `tradedValueVnd(close, volume)` ending T ≥ `TRADABILITY_MIN_AVG_VALUE_VND_20` (2,000,000,000 VND) | same |
| E7 | `equityPriceToVnd(close[t])` ≥ `TRADABILITY_MIN_CLOSE_VND` (10,000 VND) | same |
| E8 | no gap > `TRADABILITY_MAX_CALENDAR_GAP_DAYS` (21) calendar days between consecutive bars t−251 … t | same |
| E9 | no one-session move \|close[k]/close[k−1] − 1\| > **0.16** for k = t−250 … t (unadjusted corporate action; `GAP_FRAC` convention of `run-horizon-study.ts`) | `run-horizon-study.ts` |

All constants are imported, not copied. None is modified.

**Minimum eligible count:** a month **counts** only if **N_elig ≥ 30**. A month with fewer
is skipped entirely — not scored as zero, not scored as cash — and listed in the results
with its N_elig. The portfolio after a skipped month restarts from cash (full entry cost).

> **Stated now, because it may bind:** [`OOS-DATA-AUDIT.md`](OOS-DATA-AUDIT.md) found only
> 18 of 146 symbols with bars ever cleared all three tradability floors in 2015 (135 of 269
> in 2021, 108 of 342 in 2025). Early era-A months may therefore be skipped. The floor is the
> issue's frozen choice and is **not** lowered to recover them; §7 decides what happens if
> too few months remain.

## §3 Frozen definitions

**H-B1 — 6-month momentum, skip one month.** `score = close[t−21] / close[t−126] − 1`,
offsets in the symbol's own bars.

**H-B2 — distance to 52-week high.** `score = close[t] / max(high[t−251 … t])`, in (0, 1].

**H-A — monthly MA200 on VN-Index.** `ON ⇔ close(T) > SMA200(T)`, SMA200 = mean of the 200
VN-Index closes ending at T inclusive. Equality is OFF.

**Ranking (H-B1 and H-B2 separately, same eligible set).** Sort by score descending. Ties:
higher 20-bar mean traded value first, then ticker ascending. **k = floor(N_elig / 5)**
(so k ≥ 6). Select ranks 1 … k.

**Portfolio.** Target weight 1/k per selected symbol at the open of e, buy-and-hold to the
open of x (weights drift within the month). Symbol return
`r = open_sym[x] / open_sym[e] − 1`, with these exits:

| case | rule |
|---|---|
| no bar on e, or open[e] ≤ 0 | position **not entered**; its 1/k stays in cash at 0% for the month; no cost |
| bar on e but no bar on x (stopped trading, suspended, delisted) | exit at the **last close dated in [e, x)**; proceeds in cash at 0% until x |
| any \|close[k]/close[k−1] − 1\| > 0.16 for bars k dated in [e, x] | symbol-month **excluded** (repo convention); weights renormalised over the remaining selected symbols. Count reported; if it exceeds 2% of selected symbol-months, a mandatory flag in the results |

Fills at the open are assumed even when the open is a limit price. This is optimistic and
stated as such.

**Cost.** `ROUND_TRIP_FEE_FRAC` = **0.40% round trip**, i.e. 0.20% per side, charged on
traded weight: `cost_m = 0.002 × Σ_s |w_target,s − w_drift,s|`, with w_drift the previous
month's weights after that month's returns (excluded and not-entered symbols drift at 0%).
A first month or a month after a skip pays 0.20% (full buy). Net portfolio return
`R_m = Σ_s w_s r_s − cost_m`.

## §4 Benchmarks and endpoints

| | definition | cost |
|---|---|---|
| **VN-Index** (primary) | `open_idx[x] / open_idx[e] − 1`; if an index open is missing or ≤ 0, that endpoint uses the previous session's index close | none |
| **Equal-weight universe** (secondary) | every eligible symbol at 1/N_elig, the same exit, exclusion and cost rules as §3 | yes, same formula |

**Primary endpoint, each of H-B1 and H-B2:** mean over counted months of
`excess_m = R_m − R_VNI,m` (percentage points per month, after cost).
**Secondary:** the same against the equal-weight universe. **It cannot rescue a failed
primary** and carries no verdict.

Descriptive, reported always: N_elig and k per month, skipped months, turnover and cost
drag, excluded symbol-months, not-entered and stopped-trading counts, per-year mean excess,
max drawdown of the cumulative excess, H-B1/H-B2 overlap (share of common names), and H-A's
re-description (§6). Sector is **untestable** (no sector field), declared rather than skipped.

**Known bias in the primary, direction stated:** VN-Index is a price index; stock bars are
back-adjusted. To the extent the adjustment includes cash dividends, they are in the portfolio
and not in the benchmark, biasing excess **upward** by up to roughly the index dividend yield. The equal-weight secondary is
like-for-like and is the check on this.

## §5 Inference

- **Unit:** the monthly excess series. Months are **not** independent.
- **Quarter-cluster bootstrap:** resample whole calendar quarters (of the holding month)
  with replacement, all counted months of a quarter together; statistic = pooled mean of
  the resampled months. **20,000 resamples**, **seed 20261211**, PRNG `mulberry32` as in
  `run-horizon-study.ts`, re-seeded for each hypothesis × endpoint so H-B1 and H-B2 see the
  same quarter draws.
- **Interval:** two hypotheses, Bonferroni **α = 0.05 / 2 = 0.025** → two-sided **97.5%**
  percentile CI: lower = sorted[floor(0.0125 × B)], upper = sorted[floor(0.9875 × B)].
- No p-value hunting: one primary interval per hypothesis; the secondary interval is
  reported at the same 97.5% for symmetry.

## §6 H-A — no historical test

MA200 history on VN-Index was seen at `fc80080`. **No historical result for H-A can pass,
fail or support anything.** The A4 run may recompute H-A under this document's monthly
convention (state at T, execute at the open of e, 0.20% per switch, 0% in cash, VN-Index
price index as the ETF proxy) **for description only**, labelled as such. The prior evidence
for H-A is the literature (Faber 2007, monthly 10-month MA), not this repository.

## §7 Pass criteria — H-B1 and H-B2 separately

The study first checks data sufficiency: **≥ 96 counted months in total, ≥ 36 in era A,
≥ 36 in era B.** Otherwise `DATA NO-GO` for that hypothesis; the window, floor and minimum
eligible count are not relaxed.

| # | criterion |
|---|---|
| **P1** | lower bound of the 97.5% quarter-cluster CI of mean monthly excess vs VN-Index **> 0** |
| **P2** | mean monthly excess vs VN-Index **> 0 in era A and > 0 in era B** (point estimates) |
| **P3** | after removing every counted month of the **best calendar year** — the year whose removal lowers the full-sample mean the most (ties: earlier year) — the mean monthly excess is still **> 0** |
| **P4** | **no symbol contributes > 10%** of total excess: `c_s = Σ_m w_s,m (r_s,m − R_VNI,m)` with w the realised start-of-month weight; require `max_s c_s ≤ 0.10 × Σ_m excess_m` |

| outcome | verdict |
|---|---|
| P1–P4 all hold | `CANDIDATE — prospective only` |
| P2–P4 hold, mean excess > 0, P1's lower bound ≤ 0 | `NOT DEMONSTRATED` |
| anything else | `NO EDGE` |

`GO WITH CONDITIONS` does not exist. Only a `CANDIDATE` continues to prospective recording
past the result commit and may feed the context panel (A7), as context, "Chưa kiểm chứng".
`NOT DEMONSTRATED` and `NO EDGE` **close the hypothesis**: no new lookback, no decile, no
weighting change, no new floor. Prospective rows written before the result commit stay in
the file, marked as belonging to a closed hypothesis.

**Integrity, any failure ⇒ `DATA NO-GO`:** an automated poison test in A2 overwrites every
bar dated after T with garbage and asserts the eligible set, scores and ranks at T are
byte-identical; duplicate (symbol, date) bars = 0; a module test asserts the constants in
§2 are imported from `tradability-constants.ts`, not redefined.

## §8 Power — from stated assumptions, not repository outcomes

Assumptions, chosen before any H-B number exists:

- **σ = 5.0% per month** tracking error of an equal-weighted top-quintile basket vs a
  cap-weighted index dominated by a few large caps (≈17% a year). Sensitivity 4% and 6%.
- **Design effect 1.2** for quarter clustering (3 months per quarter, assumed within-quarter
  correlation 0.10: 1 + 2 × 0.10).
- One-sided α = 0.0125 (the lower bound of a 97.5% CI), power 80%:
  z = 2.2414 + 0.8416 = **3.0830**. `N_months = 1.2 × (3.083 σ / δ)²`.

| true excess δ / month | σ = 4% | **σ = 5%** | σ = 6% |
|---|---|---|---|
| **+0.5%** | 730 mo (61 y) | **1,141 mo (95 y)** | 1,642 mo (137 y) |
| +1.0% | 182 mo (15 y) | 285 mo (24 y) | 411 mo (34 y) |
| +1.5% | 81 mo (7 y) | 127 mo (11 y) | 182 mo (15 y) |

Minimum detectable effect, `MDE = 3.083 σ √(1.2 / N)`:

| months | σ = 4% | σ = 5% | σ = 6% |
|---|---|---|---|
| 12 | 3.90% | 4.87% | 5.85% |
| 24 | 2.76% | 3.45% | 4.14% |
| 120 | 1.23% | 1.54% | 1.85% |
| **143** (whole history, if no month is skipped) | 1.13% | **1.41%** | 1.69% |

Read plainly: **the historical test can only detect ≈ +1.4% a month (≈ 17% a year) over the
index.** Jegadeesh–Titman's ≈ 1%/month is a long-short spread in the US; a long-only top
quintile against its own market is typically a fraction of that, and the Asian and
Vietnamese evidence (Chui–Titman–Wei 2010; Le & Bertrand 2023; Truong et al. 2023) is weak
or reversed. A true +0.5%/month needs about **95 years** of monthly data to be detected with
80% power. Neither history nor any prospective record within a human time frame can
confirm an effect of that size; this is stated so that no later reader mistakes a
non-rejection or an early positive run for verification.

## §9 Multiple testing and MinBTL

This is at least the **18th exploratory phase** in this project
([`RESEARCH-CLOSURE-RECORD.md`](RESEARCH-CLOSURE-RECORD.md) counted seventeen before the
Gate 1 alternatives and horizon studies). Bonferroni over H-B1/H-B2 corrects only within
this study. Using the MinBTL approximation (Bailey et al. 2014), the expected best Sharpe of
N worthless trials is ≈ √(2 ln N); with N = 20 trials a backtest needs ≈ 2 ln 20 / IR² years
before an in-sample information ratio IR is distinguishable from the best of noise:
**6 years at IR 1.0, 24 at IR 0.5, 49 at IR 0.35** (the +0.5%/month, σ = 5% case). The ≈ 11.9
years available clear that bar only for IR ≥ 0.71. A `CANDIDATE` verdict must quote this.

## §10 Prospective record (A5)

Runs for **H-A, H-B1 and H-B2** from the first month-end after the A5 recorder lands, independent of the
historical result, then continues only for H-A and for H-B hypotheses with a `CANDIDATE`
verdict (§7). Conventions follow [`PROSPECTIVE-REGISTRY-PLAN.md`](PROSPECTIVE-REGISTRY-PLAN.md).

**Files, append-only, on the `prospective-registry` branch** (never on `main`, so each append is a separately timestamped commit and recording never triggers a deploy): `xsection/decisions.ndjson` (written
once per hypothesis per T, never reopened) and `xsection/outcomes.ndjson` (appended after x,
references the decision's `entryHash`). Written by the existing `prospective-recorder.yml` workflow.

**Decision row:** `hypothesis` (`H-A` | `H-B1` | `H-B2`), `decisionDate` T, `recordedAt`
(UTC wall clock), `lastInputBarDate`, `inputBarCount`, `nElig`, `k`, `eligibleHash`
(SHA-256 of the sorted eligible tickers), `ranked` (ticker, score, rank, for every eligible
symbol), `selected`, for H-A `indexClose`, `sma200`, `state`; `moduleBlobHashes`
(`git hash-object` of the ranking module and `tradability-constants.ts`); `entryHash`
(SHA-256 over every field above).

**Outcome row:** `entryHash`, e, x, per-symbol r and exit case, exclusions, `cost`, `R`,
`R_VNI`, `R_EW`, `excess`, `excessEW`.

**A month counts prospectively only if** its decision row's `recordedAt` precedes 09:00
Asia/Ho_Chi_Minh on e, N_elig ≥ 30, and all module blob hashes match the first row. A late
row is marked `LATE` and never counted; nothing is backfilled. A changed blob hash **restarts
the count** under a new cohort; it does not continue with a note.

### Futility looks — pre-specified, futility only

At **12 and 24 counted prospective months**, for each `CANDIDATE` H-B hypothesis:
`SE = s × √(1.2 / N)`, s the sample SD of monthly excess vs VN-Index. **Stop if
`mean + 1.645 × SE < 0`** (the one-sided 95% upper bound is below zero). At σ = 5% that is
a mean below about −2.60%/month at 12 months and −1.84%/month at 24.

| a futility look **can** conclude | it **cannot** conclude |
|---|---|
| stop: forward excess is significantly negative | that the hypothesis is verified, validated or has an edge |
| | that it has no effect, if the boundary is not crossed (MDE at 12 months ≈ 4.9%/month) |

The looks cannot stop for success; no alpha is spent on the efficacy side. No other interim
interval, p-value or verdict is published; descriptive counts may be.

**Final prospective analysis:** at **120 counted months**, P1–P4 of §7 with era A/B replaced
by the first and last 60 counted months, quarter bootstrap as §5. MDE there ≈ 1.5%/month
(§8). **Other stop conditions:** a futility trigger; a change of data source; closure under
§7.

**H-A prospective.** Recorded monthly, no futility look, no statistical test (too few state
changes in any feasible window). At 120 months it is reported against two descriptive
comparisons with VN-Index buy-and-hold over the same months: max drawdown ratio
H-A / buy-and-hold **≤ 0.75**, and annualised return shortfall **≤ 2.0 percentage points**.
These thresholds were set with knowledge of the historical MA200 numbers, which is why they
are descriptive and carry no verdict beyond `CONSISTENT WITH PRIOR` / `NOT CONSISTENT`.

## §11 Known limitations, carried in every result

1. **Survivorship at the data layer.** Only 3 of 355 symbols with bars are absent from
   today's listing; deregistered companies have no bars at all. PIT resolution cannot fix
   this. History is survivor-conditional, biased toward winners holding up.
2. **Curated universe.** `stock_symbols` was assembled in 2025–2026; names were partly chosen
   for later prominence — a look-ahead selection beyond delisting.
3. **Adjustment basis.** Back-adjusted prices × raw volume: traded value and the 10,000 VND
   floor are understated for older bars, so the early universe is narrower and larger-cap
   than a trader then would have seen ([`OOS-DATA-AUDIT.md`](OOS-DATA-AUDIT.md) blocker 4).
   Kept unchanged, as in [`FORWARD-OOS-PROTOCOL.md`](FORWARD-OOS-PROTOCOL.md).
4. **Price-index benchmark** (§4): excess is biased upward by the dividend yield.
5. **Execution.** Fills at the open, no limit-lock, no market impact, cash at 0%.
6. **Multiple testing** across 18+ phases (§9); partial contamination from the leadership
   study (§0).
7. **Power** (§8): the history cannot detect a realistic effect.

## §12 Production invariant

The ranking module lives under `src/lib/research/`. No scanner, gate, tradability, stop or
constant file changes; `git diff` over non-test `src/` outside `src/lib/research/` against
the A1 commit is reported empty in the results. The forward holdout of
[`FORWARD-OOS-PROTOCOL.md`](FORWARD-OOS-PROTOCOL.md) does not restart.
