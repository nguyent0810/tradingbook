# Gate 1 alternatives — results

**Date:** 2026-12-10 · Preregistered at `772f2a3` ([`GATE1-ALTERNATIVES-PREREGISTRATION.md`](GATE1-ALTERNATIVES-PREREGISTRATION.md))
**Data:** [`gate1-alt/results.json`](gate1-alt/results.json) · 2,979 sessions 2015-01 → 2026-12 · 645 candidates surfaced, 607 scored · 48 quarters · 0 guard violations

## Answer

**No alternative is a candidate.** None of MA200, Ichimoku cloud or full Ichimoku beats the
current Gate 1 on stock-signal outcomes by the frozen criteria. Production Gate 1 stays.

| id | filter | n | mean net% | median net% | win% | stop% | sessions ON | Δ vs F1 [98.33% CI] | verdict |
|---|---|---|---|---|---|---|---|---|---|
| F0 | none | 607 | +0.33 | −3.22 | 34.9 | 56.8 | 100% | −0.60 [−1.25, +0.19] | NO IMPROVEMENT |
| F1 | current Gate 1 | 413 | +0.93 | −3.15 | 36.8 | 55.2 | 89.4% | — | reference |
| F2 | MA200 | 464 | +0.47 | −3.28 | 34.9 | 57.3 | 64.9% | −0.46 [−1.15, +0.34] | NO IMPROVEMENT |
| F3 | Ichimoku cloud | 460 | +0.54 | −3.24 | 35.9 | 56.5 | 60.5% | −0.39 [−1.04, +0.35] | NO IMPROVEMENT |
| F4 | Ichimoku full | 390 | +1.05 | −2.95 | 37.4 | 54.9 | 46.9% | +0.12 [−0.61, +0.89] | NOT DEMONSTRATED |

F4 passes C1, C2 and C4 (ex-VNM +0.09, ex-2021 +0.24) but its interval spans zero by a wide
margin; a +0.12pp point estimate is noise at this n.

## What the numbers say beyond the verdict

1. **The median trade loses about 3% under every filter.** Market filters move the mean by
   tenths of a percent and leave the median untouched. The weakness is in the setup and
   exit, not in the market gate.
2. **2022–2024 and 2026 are negative under every filter.** No filter avoided them.
3. **Index timing, descriptive only (not a criterion):** holding VN-Index only while each
   filter is ON, 0.20% per switch.

| filter | final × | CAGR | max drawdown | time in market | switches |
|---|---|---|---|---|---|
| buy & hold | 3.07 | 9.9% | −45.3% | 100% | 0 |
| current Gate 1 (not FAIL) | 1.60 | 4.0% | −48.9% | 89.4% | 347 |
| MA200 | 2.51 | 8.0% | −28.0% | 64.9% | 76 |
| Ichimoku cloud | 1.94 | 5.7% | −25.2% | 60.5% | 132 |
| Ichimoku full | 1.11 | 0.9% | −34.7% | 46.9% | 172 |

MA200 gave up ~1.9 points of annual return for ~40% less drawdown with few switches. That is
a risk-budget observation about the index, consistent with long-known trend-filter
behaviour; it was not preregistered as a pass criterion and is in-sample.

## State on the last bar (2026-12-09)

VN-Index 1,671.98 · MA200 1,775.99 (below) · cloud 1,735–1,776 (below) · Tenkan 1,659.6 <
Kijun 1,687.6 · close 26 sessions ago 1,710.7. **All three alternative filters are OFF.**
Gate 1: WARNING.

## Consequences

- Production Gate 1 unchanged; forward holdout unaffected.
- Next research should target the setup and exit (median −3%), not the market filter.
