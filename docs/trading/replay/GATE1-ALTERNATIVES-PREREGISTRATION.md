# Gate 1 alternatives — preregistration (Ichimoku, MA200)

**Date:** 2026-12-10 · **Status:** FROZEN before any outcome of these filters was computed.
**Scope:** offline, exploratory. Production Gate 1 is not changed by this study.

## Why

[`GATE1-AND-STOP-AUDIT.md`](GATE1-AND-STOP-AUDIT.md) found Gate 1 inverted on the same tier
(PASS −0.38% vs bullish-non-PASS +1.41%, CI crossing zero) and declined to propose a
replacement. The user asked whether classic technical-analysis market filters do better.
Two families are testable without discretion: **Ichimoku** (fully formula-defined) and a
**long moving-average trend filter**. SMC is excluded: its terms have no single numeric
definition.

## What this study can and cannot do

- [`RESEARCH-CLOSURE-RECORD.md`](RESEARCH-CLOSURE-RECORD.md) closed the feasibility and M2
  hypotheses. This is a **new, separate hypothesis** about the market filter only. It does
  not reopen either closed question.
- All data here is in-sample ([`OOS-DATA-AUDIT.md`](OOS-DATA-AUDIT.md)). A pass makes a
  filter a **candidate for prospective shadow observation**, nothing more.
- [`FORWARD-OOS-PROTOCOL.md`](FORWARD-OOS-PROTOCOL.md) freezes production Gate 1. Changing
  it restarts the holdout, so no result here ships to production.
- ADR 0001 is unchanged: no real money on app signals before the checkpoint.

## Population

Every **valid Gate 2 candidate** (Tier A and B) from the replay engine, with the executable
stop floor (v2), scored by the existing trade model (entry next open, stop-first else close
of session 20). Candidates are surfaced **regardless of Gate 1** (new engine option
`surfaceAllCandidates`), so each filter is applied to the same population afterwards.

Sessions from **2015-01-01** (MA200 and Ichimoku 52+26 need warm-up; 2014 is lost to it).

## Filters — computed on VN-Index bars through T only

| id | name | ON when | surfaces when ON | when OFF |
|---|---|---|---|---|
| F0 | none | always | A + B | — |
| F1 | **current Gate 1** | PASS / WARNING | PASS: A+B · WARNING: A only | FAIL: nothing |
| F2 | MA200 | close(T) > SMA200(T) | A + B | nothing |
| F3 | Ichimoku cloud | close(T) > max(SpanA, SpanB) at T | A + B | nothing |
| F4 | Ichimoku full | F3 AND Tenkan(T) > Kijun(T) AND close(T) > close(T−26) | A + B | nothing |

Ichimoku standard 9/26/52. Tenkan = (HH9 + LL9)/2, Kijun = (HH26 + LL26)/2.
Span A at T = (Tenkan(T−26) + Kijun(T−26))/2. Span B at T = (HH52 + LL52)/2 over the 52 bars
ending T−26. No parameter is tuned; these are the textbook values.

## Metrics

Per trade: `net% = returnPct − 0.40` (repo `ROUND_TRIP_FEE_FRAC`).
Per filter: n, mean net%, median net%, win% (net > 0), stop%, share of sessions ON.
Uncertainty: quarter-clustered bootstrap (10,000 resamples, fixed seed 20261210) for the
**difference in mean net% vs F1**. Three alternatives are tested, so the interval is
**98.33%** (Bonferroni 0.05/3).

Secondary, descriptive only: (a) Tier A only; (b) index-timing illustration — hold VN-Index
close-to-close while the filter is ON, 0.20% cost per switch, vs buy-and-hold.

## Pass criteria — all must hold for a filter to be called a candidate

| # | criterion |
|---|---|
| C1 | n scored ≥ 100 |
| C2 | mean net% > 0 |
| C3 | mean net% − F1 > 0 **and** the 98.33% CI lower bound > 0 |
| C4 | still beats F1 on mean net% after removing its single largest-contributing symbol, and again after removing its single best year |

Outcomes: all four → `CANDIDATE — prospective shadow only`. C1–C2 and C4 but C3's CI
crossing zero → `NOT DEMONSTRATED`. Anything else → `NO IMPROVEMENT`.

**Edits after the first result is read are not permitted.** Any later change is a new
study with its own preregistration.
