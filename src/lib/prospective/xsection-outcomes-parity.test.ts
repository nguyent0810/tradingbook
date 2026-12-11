/**
 * The prospective outcome path must reproduce the backtest accounting (#24) exactly:
 * same synthetic months through simulatePortfolio/indexReturns/describeHA (backtest) and
 * through portfolioOutcome/indexReturn/buildXOutcomeRow chained month by month (prospective).
 */
import { describe, expect, it } from "vitest";
import {
  buildBarBook,
  describeHA,
  indexReturns,
  simulatePortfolio,
  type MonthPlan,
} from "../research/xsection-portfolio";
import { portfolioOutcome, indexReturn } from "./xsection-outcomes";
import { buildXOutcomeRow, type XSectionOutcomeRow } from "./xsection-store";
import { buildDecisionRows } from "./xsection-recorder";
import type { XSectionRankingResult } from "../research/xsection-ranking";

const P1: MonthPlan = { holdingMonth: "2026-01", T: "2025-12-31", e: "2026-01-02", x: "2026-02-02" };
const P2: MonthPlan = { holdingMonth: "2026-02", T: "2026-01-30", e: "2026-02-02", x: "2026-03-02" };

const b = (date: string, open: number, close = open) => ({ date, open, close, high: close, volume: 1 });
const SYMS = [
  // steady
  { ticker: "AAA", bars: [b("2025-12-31", 10), b("2026-01-02", 10), b("2026-01-30", 11), b("2026-02-02", 11), b("2026-03-02", 12)] },
  // stops trading mid month 1 (no bar on x), back for month 2
  { ticker: "BBB", bars: [b("2025-12-31", 20), b("2026-01-02", 20), b("2026-01-20", 21), b("2026-03-02", 22)] },
  // +30% one-session jump in month 1 -> excluded
  { ticker: "CCC", bars: [b("2025-12-31", 10), b("2026-01-02", 10), b("2026-01-05", 13), b("2026-01-30", 13), b("2026-02-02", 13), b("2026-03-02", 14)] },
  // no bar on e of month 1 -> not entered
  { ticker: "DDD", bars: [b("2025-12-31", 10), b("2026-01-30", 10), b("2026-02-02", 10), b("2026-03-02", 9)] },
];
const IDX = [
  { date: "2025-12-31", open: 1000, close: 1000 },
  { date: "2026-01-02", open: 1000, close: 1002 },
  { date: "2026-01-30", open: 1040, close: 1041 },
  { date: "2026-02-02", open: null, close: 1050 }, // missing open -> previous close
  { date: "2026-03-02", open: 1100, close: 1101 },
];
const TICKERS = SYMS.map((s) => s.ticker);
const barsByTicker = Object.fromEntries(
  SYMS.map((s) => [s.ticker, s.bars.map((x) => ({ date: x.date, open: x.open, close: x.close }))])
);

describe("prospective outcomes reuse the backtest accounting", () => {
  const back = simulatePortfolio({
    months: [P1, P2].map((plan) => ({ plan, nElig: 40, counts: true, targets: TICKERS })),
    book: buildBarBook(SYMS),
  });

  it("per-month R, gross and cost match, with drift chained month to month", () => {
    let drift: Record<string, number> | null = null;
    [P1, P2].forEach((p, i) => {
      const o = portfolioOutcome({ tickers: TICKERS, barsByTicker, T: p.T, e: p.e, x: p.x, prevDrift: drift });
      const m = back.months[i]!;
      expect(o.R).toBe(m.R);
      expect(o.gross).toBe(m.Rgross);
      expect(o.cost).toBe(m.cost);
      expect(o.excludedCount).toBe(m.excluded);
      expect(o.notEnteredCount).toBe(m.notEntered);
      expect(o.stoppedCount).toBe(m.stopped);
      drift = o.driftWeights;
    });
    expect(back.months[0]!.excluded).toBe(1);
    expect(back.months[0]!.stopped).toBe(1);
    expect(back.months[0]!.notEntered).toBe(1);
  });

  it("VN-Index open-to-open return matches, including the missing-open fallback", () => {
    const ref = indexReturns(IDX, [P1, P2]);
    expect(indexReturn(IDX, P1.T, P1.e, P1.x)).toBe(ref.get("2026-01"));
    expect(indexReturn(IDX, P2.T, P2.e, P2.x)).toBe(ref.get("2026-02"));
  });

  it("buildXOutcomeRow end to end (H-B1 and H-A) equals the backtest numbers", () => {
    const vni = indexReturns(IDX, [P1, P2]);
    const ranked = TICKERS.map((t, i) => ({ ticker: t, score: 1 - i / 10, rank: i + 1 }));
    const ranking = (T: string, state: "ON" | "OFF"): XSectionRankingResult => ({
      decisionDate: T, hA: { state, close: 1, sma200: 1, available: true }, nElig: 40, k: 4, counts: true,
      eligible: TICKERS, hB1: { ranked, selected: ranked }, hB2: { ranked, selected: ranked }, exclusions: [],
    });
    const ha = describeHA(
      [{ plan: P1, state: "ON", available: true }, { plan: P2, state: "OFF", available: true }], vni
    );
    const prev: Record<string, XSectionOutcomeRow | null> = { "H-A": null, "H-B1": null };
    const plans: Array<[MonthPlan, "ON" | "OFF"]> = [[P1, "ON"], [P2, "OFF"]];
    plans.forEach(([plan, state], i) => {
      const rows = buildDecisionRows({
        ranking: ranking(plan.T, state), recordedAt: `${plan.T}T10:00:00.000Z`, lastInputBarDate: plan.T,
        inputBarCount: 1, moduleBlobHashes: { a: "1" },
      });
      for (const h of ["H-A", "H-B1"] as const) {
        const row = buildXOutcomeRow({
          decision: rows.find((r) => r.hypothesis === h)!, e: plan.e, x: plan.x, barsByTicker,
          indexBars: IDX, prevOutcome: prev[h], outcomeRecordedAt: "2026-04-01T00:00:00.000Z",
        })!;
        expect(row.R_VNI).toBe(vni.get(plan.holdingMonth));
        if (h === "H-B1") {
          expect(row.R).toBe(back.months[i]!.R);
          expect(row.cost).toBe(back.months[i]!.cost);
          expect(row.excess).toBe(back.months[i]!.R - vni.get(plan.holdingMonth)!);
        } else {
          expect(row.R).toBe(ha.months[i]!.R);
        }
        prev[h] = row;
      }
    });
  });
});
