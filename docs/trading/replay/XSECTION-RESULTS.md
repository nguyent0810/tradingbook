# Cross-sectional momentum (H-B1, H-B2): results

**Date:** 2026-12-11 · Executes [`XSECTION-PREREGISTRATION.md`](XSECTION-PREREGISTRATION.md),
frozen at **`95d49d0`** before any H-B outcome was computed. One dated §1 edit (source filter widened
from `vnstock:VCI` to every source the importers accept, made before any outcome was computed) is at **`0132f2d`**.
**Run:** `npx tsx scripts/replay/run-xsection-study.ts --from-cache` at **`f5e783f`**, clean tree.
**Data:** [`xsection/results.json`](xsection/results.json) · 732,699 stock bars + 4,158 VN-Index bars,
sources `vnstock:VCI`, `vndirect:dchart`, `dnse:entrade`, max bar date 2026-12-11 · duplicate
`(symbol, date)` bars **0** · 143 holding months 2015-01 → 2026-11, **93 counted, 50 skipped**.
**Reproducibility:** a second `--from-cache` run at the same commit gave identical JSON apart from `computedAt`.
Units: percent per holding month, after the 0.40% round-trip cost.

---

## Answer: `NO CANDIDATE`

| hypothesis | verdict (frozen `evaluateVerdict`, as written in `results.json`) |
|---|---|
| **H-B1**, 6-month momentum skipping one month | **`DATA NO-GO`** |
| **H-B2**, distance to 52-week high | **`DATA NO-GO`** |

Both fail the §7 data sufficiency check: **93 counted months (needs ≥ 96), 34 in era A (needs ≥ 36)**,
59 in era B. The window, the floors and the N_elig ≥ 30 minimum are **not relaxed** (§7).

The P1–P4 flags are computed anyway and are reported below. They carry no verdict, and they do not
point to a hidden pass. If sufficiency had held, the same function would have returned `NO EDGE` for both
hypotheses. H-B1 fails all four criteria. H-B2 fails P4, and that rules out `NOT DEMONSTRATED`.
The data shortfall therefore hides no pass. The JSON verdict and my reading of §7 agree.

## Main table

| | **H-B1** | **H-B2** |
|---|---|---|
| counted months (era A / era B) | 93 (34 / 59) | 93 (34 / 59) |
| k per month (min / mean / max) | 6 / 12.1 / 20 | 6 / 12.1 / 20 |
| **mean monthly excess vs VN-Index** | **−0.09%** | **+0.26%** |
| 97.5% quarter-cluster CI | [−1.11%, +0.96%] | [−0.81%, +1.34%] |
| mean monthly excess vs equal-weight universe (secondary) | +0.05% [−0.87%, +0.98%] | +0.41% [−0.76%, +1.64%] |
| months beating VN-Index | 43 / 93 | 50 / 93 |
| **P1** CI lower bound > 0 | ✗ (−1.11%) | ✗ (−0.81%) |
| **P2** era A > 0 and era B > 0 | ✗ (A +0.98%, B −0.71%) | ✓ (A +0.66%, B +0.04%) |
| **P3** mean without best year (2021) > 0 | ✗ (−0.77%) | ✓ (+0.0006%, 0.00% at two decimals) |
| **P4** max single-symbol contribution ≤ 10% of total excess | ✗ (VIC +22.17 pp against a total of −8.83 pp; no positive share exists) | ✗ (CTR +11.34 pp = **46.05%** of +24.62 pp) |
| max drawdown of cumulative excess | 48.29% | 28.09% |
| turnover: mean traded weight / cost drag per month | 82.53% / 0.17% | 101.78% / 0.20% |
| excluded symbol-months (> 16% one-session move) | 2 / 1,126 = 0.18%, no flag | 4 / 1,126 = 0.36%, no flag |
| not entered / stopped trading | 1 / 2 | 1 / 1 |

H-B2 passes P2 by +0.04% in era B and passes P3 by less than a hundredth of a basis point. Both
margins are noise. In H-B2, CTR, VIC, GEX, CVT and DGW each contribute more than 30% of the total
excess. The small total is concentrated in a few names.

**Per-year mean excess vs VN-Index:**

| | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| counted months | 5 | 6 | 11 | 12 | 12 | 12 | 12 | 12 | 11 |
| H-B1 | −0.87% | −0.44% | −1.19% | **+4.45%** | −1.99% | +0.05% | +1.07% | −0.31% | −2.54% |
| H-B2 | −0.30% | +1.48% | −0.86% | **+2.05%** | +0.44% | −1.17% | +0.82% | +0.54% | −0.50% |

2021 is the only strong year for either hypothesis. Without it, H-B1 falls to −0.77% and H-B2 to
zero.
H-B1 and H-B2 share 36.92% of their selected names on average.

### Skipped months

All 50 skipped months fall in era A: every month of 2015-01 → 2017-12 (N_elig 0 – 27), then
2018-05/06/07/08/09/11/12, 2019-01/02/03/05/06/07 and 2020-01 (N_elig 23 – 29). In the counted
months of 2018–2019, N_elig sits at 30 – 35, so k = 6. That stretch is an equal-weight basket of six
names. §2 predicted this shortfall from [`OOS-DATA-AUDIT.md`](OOS-DATA-AUDIT.md), and it is the direct
cause of `DATA NO-GO`. N_elig peaks at 101 in 2021–2022 and runs between 50 and 82 from 2023.

## H-A: description only, not a test

MA200 history on VN-Index was seen at `fc80080`, so **nothing here passes, fails or supports H-A**
(§6). It is recomputed under this study's monthly convention (state at T, switch at the open of e,
0.20% per switch, 0% in cash, price index as the ETF proxy) over all 143 months:

| | final × | CAGR | max drawdown (monthly) | months ON | switches |
|---|---|---|---|---|---|
| VN-Index buy & hold | 3.03 | 9.75% | −44.18% | 100% | 0 |
| H-A monthly MA200 | 2.38 | 7.56% | −22.62% | 64.34% (92) | 24 |

This matches the daily-evaluation picture in [`GATE1-ALTERNATIVES-RESULTS.md`](GATE1-ALTERNATIVES-RESULTS.md):
about 2 points of annual return given up for roughly half the drawdown. H-A was OFF for holding months 2026-10 and 2026-11.

## What the numbers do and don't say

1. **Quarter-clustered limits.** 93 months fall in 34 resampled quarters. Both
   97.5% intervals are about 2.1 points wide and centred near zero. The data neither shows an effect
   nor rules out one smaller than about ±1%/month.
2. **Power (§8).** With the observed SD of monthly excess (5.69% for H-B1, 5.21% for H-B2) and 93 months,
   the minimum detectable effect is `3.083 σ √(1.2/93)` ≈ **1.99% and 1.82% per month**, about 24%
   and 22% a year over the index. The point estimates are −0.09% and +0.26%. A realistic long-only
   momentum premium (≤ 0.5%/month) was never detectable here. This result is a non-detection, not
   evidence of absence. The verdict still stands under §7.
3. **Multiple testing / MinBTL (§9).** This is the 18th or later exploratory phase. With N = 20
   trials, 7.75 counted years separate an in-sample information ratio from the best of noise only if
   IR ≳ 0.88. H-B2's realised IR is about 0.18 a year, and H-B1's is negative.
4. **Price-index vs adjusted-price bias (§4, §11.4).** Stock bars are back-adjusted, and VN-Index is a
   price index. To the extent the adjustment carries cash dividends, excess vs VN-Index is biased
   **upward**. The like-for-like secondary is not significant either: vs equal weight, H-B1 +0.05%,
   H-B2 +0.41%, both CIs span zero. The equal-weight universe itself averaged −0.15%/month against
   VN-Index (era A +0.46%, era B −0.50%). That is the [`WHY-2022.md`](WHY-2022.md) pattern, where the
   cap-weighted index beat the median stock from 2022.
5. **Survivorship and curated universe (§11.1–2).** Deregistered companies have no bars, and
   `stock_symbols` was assembled in 2025–2026. Both biases favour winners, so the true excess is if
   anything lower than shown.
6. **Execution (§11.5).** Fills are assumed at the open with no limit-lock and no impact, and cash
   earns 0%. Optimistic.
7. **Adjustment basis (§11.3).** Back-adjusted price × raw volume understates early traded value. That
   is part of why 2015–2017 had fewer than 30 eligible names.

## Hệ quả / Consequences

- **#28 (dashboard context panel) is not unblocked.** It requires an H-B `CANDIDATE`, and neither
  hypothesis is one. No H-B number may appear in the UI.
- **The historical H-B hypotheses are closed.** There is no re-run with a lower N_elig floor, an
  earlier window, another lookback, a decile cut or another weighting. Any such variant is a new study
  with its own preregistration, and it counts as a new trial under §9.
- **Prospective recording (#25) continues for H-A only** (§10). H-B1/H-B2 rows written before this
  commit stay in `xsection/decisions.ndjson` and are marked as belonging to a closed hypothesis. H-B
  rows after this commit are not counted, and no futility looks run for H-B. H-A is recorded monthly
  toward its descriptive 120-month comparison. It has no test and no verdict.
- **Production scanner unchanged (§12).** Since `95d49d0`, nothing under `src/lib/scanner/` has
  changed, `tradability-constants.ts` and `price-units.ts` included. Gate 1, Gate 2, tradability and
  scanner stops are untouched. The non-test `src/` diff outside `src/lib/research/` is **not empty**.
  It holds trade-logging and risk-lock work (#22, #29, #30) and the prospective modules (#25, #27).
  The scanner reads none of these files. The forward holdout of
  [`FORWARD-OOS-PROTOCOL.md`](FORWARD-OOS-PROTOCOL.md) does not restart.
- ADR 0001 is unchanged: no real money on app signals.
