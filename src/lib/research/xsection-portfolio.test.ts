import { describe, expect, it } from "vitest";
import {
  analyseHypothesis,
  buildBarBook,
  buildMonthCalendar,
  checkDataSufficiency,
  describeHA,
  dropBestYear,
  evaluateVerdict,
  indexReturns,
  maxDrawdownAdditive,
  quarterClusterBootstrap,
  runXSectionStudy,
  simulatePortfolio,
  symbolMonth,
  type MonthInput,
  type MonthPlan,
  type MonthValue,
  type PortfolioBar,
  type PortfolioIndexBar,
  type PortfolioSymbol,
  type VerdictInput,
} from "./xsection-portfolio";

const bar = (date: string, open: number, close = open): PortfolioBar => ({
  date,
  open,
  close,
  high: Math.max(open, close),
  volume: 1_000_000,
});

const plan = (holdingMonth: string, T: string, e: string, x: string): MonthPlan => ({ holdingMonth, T, e, x });
const P1 = plan("2015-01", "2014-12-31", "2015-01-05", "2015-02-02");
const P2 = plan("2015-02", "2015-01-30", "2015-02-02", "2015-03-02");
const P3 = plan("2015-03", "2015-02-27", "2015-03-02", "2015-04-01");
const month = (p: MonthPlan, targets: string[], counts = true, nElig = 40): MonthInput => ({
  plan: p,
  nElig,
  counts,
  targets,
});
const sym = (ticker: string, bars: PortfolioBar[]): PortfolioSymbol => ({ ticker, bars });

describe("calendar (§1)", () => {
  it("decides at the last session of a month, executes next session, exits next month's e", () => {
    const idx = ["2014-12-30", "2014-12-31", "2015-01-05", "2015-01-30", "2015-02-02", "2015-02-27", "2015-03-02"].map(
      (date) => ({ date })
    );
    const cal = buildMonthCalendar(idx);
    expect(cal).toEqual([
      { holdingMonth: "2015-01", T: "2014-12-31", e: "2015-01-05", x: "2015-02-02" },
      { holdingMonth: "2015-02", T: "2015-01-30", e: "2015-02-02", x: "2015-03-02" },
    ]);
  });
  it("never treats the still-open last month as a decision month", () => {
    const idx = ["2015-01-30", "2015-02-02", "2015-02-03"].map((date) => ({ date }));
    expect(buildMonthCalendar(idx)).toEqual([]);
  });
  it("respects the fixed window", () => {
    const idx = ["2014-11-28", "2014-12-01", "2014-12-31", "2015-01-05", "2015-01-30", "2015-02-02"].map((date) => ({ date }));
    expect(buildMonthCalendar(idx).map((p) => p.holdingMonth)).toEqual(["2015-01"]);
  });
});

describe("VN-Index endpoint (§4)", () => {
  it("is open-to-open with previous-session close fallback, no cost", () => {
    const idx: PortfolioIndexBar[] = [
      { date: "2014-12-31", open: 90, close: 100 },
      { date: "2015-01-05", open: null, close: 101 }, // open missing -> previous close 100
      { date: "2015-01-30", open: 105, close: 110 },
      { date: "2015-02-02", open: 120, close: 121 },
    ];
    const r = indexReturns(idx, [P1]);
    expect(r.get("2015-01")).toBeCloseTo(120 / 100 - 1, 12);
  });
});

describe("symbol-month rules (§3)", () => {
  it("full exit at open of x", () => {
    const book = buildBarBook([sym("AAA", [bar("2015-01-05", 10), bar("2015-01-20", 11), bar("2015-02-02", 12)])]);
    expect(symbolMonth(book.get("AAA"), P1.e, P1.x)).toEqual({ kind: "full", r: 12 / 10 - 1 });
  });
  it("stopped trading: exits at last close dated in [e, x)", () => {
    const book = buildBarBook([sym("AAA", [bar("2015-01-05", 10), bar("2015-01-15", 10.5, 9), bar("2015-01-20", 9, 8)])]);
    const o = symbolMonth(book.get("AAA"), P1.e, P1.x);
    expect(o.kind).toBe("stopped");
    expect((o as { r: number }).r).toBeCloseTo(8 / 10 - 1, 12);
  });
  it("a bar on x with a non-positive open counts as no bar on x", () => {
    const book = buildBarBook([sym("AAA", [bar("2015-01-05", 10), bar("2015-01-30", 10, 11), bar("2015-02-02", 0, 12)])]);
    const o = symbolMonth(book.get("AAA"), P1.e, P1.x);
    expect(o).toMatchObject({ kind: "stopped" });
    expect((o as { r: number }).r).toBeCloseTo(11 / 10 - 1, 12);
  });
  it("no bar on e, or non-positive open on e: not entered", () => {
    const book = buildBarBook([
      sym("AAA", [bar("2015-01-06", 10), bar("2015-02-02", 12)]),
      sym("BBB", [bar("2015-01-05", 0, 10), bar("2015-02-02", 12)]),
    ]);
    expect(symbolMonth(book.get("AAA"), P1.e, P1.x).kind).toBe("not_entered");
    expect(symbolMonth(book.get("BBB"), P1.e, P1.x).kind).toBe("not_entered");
    expect(symbolMonth(undefined, P1.e, P1.x).kind).toBe("not_entered");
  });
  it("a >16% one-day close move inside [e, x] excludes the symbol-month", () => {
    const book = buildBarBook([sym("AAA", [bar("2015-01-05", 10), bar("2015-01-20", 10, 12), bar("2015-02-02", 12)])]);
    expect(symbolMonth(book.get("AAA"), P1.e, P1.x).kind).toBe("excluded");
  });
  it("a move of exactly 16% is not excluded", () => {
    const book = buildBarBook([sym("AAA", [bar("2015-01-05", 100), bar("2015-01-20", 100, 116), bar("2015-02-02", 116)])]);
    expect(symbolMonth(book.get("AAA"), P1.e, P1.x).kind).toBe("full");
  });
});

describe("portfolio accounting (§3)", () => {
  const two = buildBarBook([
    sym("AAA", [bar("2015-01-05", 100), bar("2015-02-02", 110), bar("2015-03-02", 110)]),
    sym("BBB", [bar("2015-01-05", 100), bar("2015-02-02", 100), bar("2015-03-02", 100)]),
  ]);

  it("charges 0.20% per side on traded weight versus DRIFTED weights", () => {
    const sim = simulatePortfolio({
      months: [month(P1, ["AAA", "BBB"]), month(P2, ["AAA", "BBB"])],
      book: two,
    });
    const [m1, m2] = sim.months;
    // month 1: full buy of weight 1.
    expect(m1!.traded).toBeCloseTo(1, 12);
    expect(m1!.cost).toBeCloseTo(0.002, 12);
    expect(m1!.Rgross).toBeCloseTo(0.05, 12);
    expect(m1!.R).toBeCloseTo(0.05 - 0.002, 12);
    // drift after month 1: AAA 0.5*1.1/1.05, BBB 0.5/1.05 ; target 0.5 each.
    const wA = (0.5 * 1.1) / 1.05;
    const wB = 0.5 / 1.05;
    expect(m2!.traded).toBeCloseTo(Math.abs(0.5 - wA) + Math.abs(0.5 - wB), 12);
    expect(m2!.cost).toBeCloseTo(0.002 * m2!.traded, 12);
    expect(m2!.traded).toBeLessThan(1); // not a full round trip
  });

  it("charges the sale of a name that leaves the portfolio", () => {
    const sim = simulatePortfolio({ months: [month(P1, ["AAA", "BBB"]), month(P2, ["BBB"])], book: two });
    const wA = (0.5 * 1.1) / 1.05;
    const wB = 0.5 / 1.05;
    expect(sim.months[1]!.traded).toBeCloseTo(wA + Math.abs(1 - wB), 12);
  });

  it("a symbol missing its bar on e stays as cash: its slice is 1/k at 0%, no cost", () => {
    const book = buildBarBook([
      sym("AAA", [bar("2015-01-05", 100), bar("2015-02-02", 110)]),
      sym("BBB", [bar("2015-01-06", 100), bar("2015-02-02", 150)]),
    ]);
    const sim = simulatePortfolio({ months: [month(P1, ["AAA", "BBB"])], book });
    const m = sim.months[0]!;
    expect(m.notEntered).toBe(1);
    expect(m.Rgross).toBeCloseTo(0.5 * 0.1, 12);
    expect(m.traded).toBeCloseTo(0.5, 12);
    expect(m.cost).toBeCloseTo(0.001, 12);
  });

  it("mid-month stop exits at the last close before x and parks proceeds in cash", () => {
    const book = buildBarBook([
      sym("AAA", [bar("2015-01-05", 100), bar("2015-01-20", 100, 90)]),
      sym("BBB", [bar("2015-01-05", 100), bar("2015-02-02", 108)]),
    ]);
    const sim = simulatePortfolio({ months: [month(P1, ["AAA", "BBB"])], book });
    const m = sim.months[0]!;
    expect(m.stopped).toBe(1);
    expect(m.Rgross).toBeCloseTo(0.5 * -0.1 + 0.5 * 0.08, 12);
  });

  it("renormalises over the remaining selected symbols when a symbol-month is excluded", () => {
    const book = buildBarBook([
      sym("AAA", [bar("2015-01-05", 100), bar("2015-01-20", 100, 130), bar("2015-02-02", 130)]), // +30% jump
      sym("BBB", [bar("2015-01-05", 100), bar("2015-02-02", 110)]),
      sym("CCC", [bar("2015-01-05", 100), bar("2015-02-02", 115)]),
    ]);
    const sim = simulatePortfolio({ months: [month(P1, ["AAA", "BBB", "CCC"])], book });
    const m = sim.months[0]!;
    expect(m.excluded).toBe(1);
    expect(m.Rgross).toBeCloseTo(0.5 * 0.1 + 0.5 * 0.15, 12);
    expect(m.traded).toBeCloseTo(1, 12);
    expect(sim.excludedSymbolMonths).toBe(1);
    expect(sim.selectedSymbolMonths).toBe(3);
    expect(sim.excludedFlag).toBe(true); // 1/3 > 2%
  });

  it("does not raise the flag at or below 2% of selected symbol-months", () => {
    const flat = (t: string) => sym(t, [bar("2015-01-05", 100), bar("2015-02-02", 100)]);
    const syms = Array.from({ length: 100 }, (_, i) => flat(`S${i}`));
    syms[0] = sym("S0", [bar("2015-01-05", 100), bar("2015-01-20", 100, 140), bar("2015-02-02", 140)]);
    syms[1] = sym("S1", [bar("2015-01-05", 100), bar("2015-01-20", 100, 140), bar("2015-02-02", 140)]);
    const sim = simulatePortfolio({ months: [month(P1, syms.map((s) => s.ticker))], book: buildBarBook(syms) });
    expect(sim.excludedSymbolMonths).toBe(2);
    expect(sim.excludedFlag).toBe(false); // exactly 2%
  });

  it("a skipped month does not count and the next counted month restarts from cash", () => {
    const book = buildBarBook([
      sym("AAA", [bar("2015-01-05", 100), bar("2015-02-02", 100), bar("2015-03-02", 100), bar("2015-04-01", 100)]),
    ]);
    const sim = simulatePortfolio({
      months: [month(P1, ["AAA"]), month(P2, [], false, 12), month(P3, ["AAA"])],
      book,
    });
    expect(sim.months.map((m) => m.holdingMonth)).toEqual(["2015-01", "2015-03"]);
    expect(sim.skipped).toEqual([{ holdingMonth: "2015-02", T: "2015-01-30", nElig: 12 }]);
    // Without the skip the second month would trade 0 (same weights); here it pays a full buy.
    expect(sim.months[1]!.traded).toBeCloseTo(1, 12);
    expect(sim.months[1]!.cost).toBeCloseTo(0.002, 12);
  });

  it("accumulates per-symbol contribution with the realised start weight", () => {
    const vni = new Map([["2015-01", 0.05]]);
    const sim = simulatePortfolio({ months: [month(P1, ["AAA", "BBB"])], book: two, vni });
    expect(sim.contributions.AAA).toBeCloseTo(0.5 * (0.1 - 0.05), 12);
    expect(sim.contributions.BBB).toBeCloseTo(0.5 * (0 - 0.05), 12);
  });
});

describe("quarter-cluster bootstrap (§5)", () => {
  const series: MonthValue[] = Array.from({ length: 36 }, (_, i) => {
    const y = 2015 + Math.floor(i / 12);
    const m = (i % 12) + 1;
    return { month: `${y}-${String(m).padStart(2, "0")}`, value: Math.sin(i) * 0.03 + 0.004 };
  });

  it("is deterministic for a fixed seed and differs across seeds", () => {
    const a = quarterClusterBootstrap(series, { resamples: 2000 });
    const b = quarterClusterBootstrap(series, { resamples: 2000 });
    expect(a).toEqual(b);
    const c = quarterClusterBootstrap(series, { resamples: 2000, seed: 1 });
    expect(c!.lower).not.toBe(a!.lower);
  });
  it("resamples whole quarters: a quarter-constant series gives that series' bounds", () => {
    const flat: MonthValue[] = [
      ...["2015-01", "2015-02", "2015-03"].map((month) => ({ month, value: 1 })),
      ...["2015-04", "2015-05", "2015-06"].map((month) => ({ month, value: 3 })),
    ];
    const r = quarterClusterBootstrap(flat, { resamples: 4000 })!;
    expect(r.quarters).toBe(2);
    expect(r.lower).toBe(1);
    expect(r.upper).toBe(3);
  });
  it("uses the preregistered defaults (20,000 resamples, seed 20261211, 97.5% CI)", () => {
    const r = quarterClusterBootstrap(series)!;
    const same = quarterClusterBootstrap(series, { resamples: 20000, seed: 20261211, alpha: 0.025 })!;
    expect(r).toEqual(same);
    expect(r.lower).toBeLessThan(r.mean);
    expect(r.upper).toBeGreaterThan(r.mean);
  });
  it("returns null on an empty series", () => {
    expect(quarterClusterBootstrap([])).toBeNull();
  });
});

describe("drop-best-year, drawdown, sufficiency", () => {
  it("removes the year whose removal lowers the mean most; ties pick the earlier year", () => {
    const s: MonthValue[] = [
      { month: "2015-01", value: 0.01 },
      { month: "2016-01", value: 0.05 },
      { month: "2017-01", value: -0.01 },
    ];
    expect(dropBestYear(s)).toEqual({ year: "2016", meanWithout: 0 });
    const tie: MonthValue[] = [
      { month: "2015-01", value: 0.02 },
      { month: "2016-01", value: 0.02 },
      { month: "2017-01", value: 0 },
    ];
    expect(dropBestYear(tie)!.year).toBe("2015");
  });
  it("a single-year sample leaves nothing to average", () => {
    expect(dropBestYear([{ month: "2015-01", value: 0.01 }])).toEqual({ year: "2015", meanWithout: null });
  });
  it("max drawdown of the additive cumulative excess", () => {
    expect(maxDrawdownAdditive([0.02, -0.01, -0.03, 0.04])).toBeCloseTo(0.04, 12);
    expect(maxDrawdownAdditive([0.01, 0.01])).toBe(0);
  });
  it("DATA NO-GO thresholds: >=96 total, >=36 per era", () => {
    const months = (from: [number, number], n: number) =>
      Array.from({ length: n }, (_, i) => {
        const t = from[0] * 12 + (from[1] - 1) + i;
        return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
      });
    const ok = [...months([2015, 1], 60), ...months([2022, 1], 36)];
    expect(checkDataSufficiency(ok).ok).toBe(true);
    expect(checkDataSufficiency(ok.slice(1)).ok).toBe(false); // 95 total
    expect(checkDataSufficiency([...months([2015, 1], 35), ...months([2022, 1], 59)]).ok).toBe(false); // era A 35
    expect(checkDataSufficiency([...months([2015, 1], 84), ...months([2022, 1], 35)]).ok).toBe(false); // era B 35
    expect(checkDataSufficiency([...months([2015, 1], 36), ...months([2022, 1], 60)]).ok).toBe(true);
    expect(checkDataSufficiency(ok, 1).ok).toBe(false); // duplicate bars
  });
});

describe("verdict (§7)", () => {
  const good: VerdictInput = {
    sufficiency: { counted: 120, eraA: 70, eraB: 50, duplicateBars: 0, ok: true },
    ciLower: 0.001,
    meanAll: 0.01,
    meanEraA: 0.012,
    meanEraB: 0.006,
    meanWithoutBestYear: 0.008,
    maxSymbolContribution: 0.05,
    totalExcess: 1.2,
  };
  it("P1-P4 all hold -> CANDIDATE", () => {
    expect(evaluateVerdict(good).verdict).toBe("CANDIDATE — prospective only");
  });
  it("P2-P4 hold, mean > 0, CI lower <= 0 -> NOT DEMONSTRATED (including lower == 0)", () => {
    expect(evaluateVerdict({ ...good, ciLower: -0.001 }).verdict).toBe("NOT DEMONSTRATED");
    expect(evaluateVerdict({ ...good, ciLower: 0 }).verdict).toBe("NOT DEMONSTRATED");
  });
  it("era B <= 0 -> NO EDGE even with a positive CI", () => {
    expect(evaluateVerdict({ ...good, meanEraB: 0 }).verdict).toBe("NO EDGE");
    expect(evaluateVerdict({ ...good, meanEraA: -0.001 }).verdict).toBe("NO EDGE");
  });
  it("drop-best-year <= 0 -> NO EDGE; missing -> NO EDGE", () => {
    expect(evaluateVerdict({ ...good, meanWithoutBestYear: 0 }).verdict).toBe("NO EDGE");
    expect(evaluateVerdict({ ...good, meanWithoutBestYear: null }).verdict).toBe("NO EDGE");
  });
  it("one symbol above 10% of total excess -> NO EDGE; exactly 10% passes", () => {
    expect(evaluateVerdict({ ...good, maxSymbolContribution: 0.1201 }).verdict).toBe("NO EDGE");
    expect(evaluateVerdict({ ...good, maxSymbolContribution: 0.12 }).verdict).toBe("CANDIDATE — prospective only");
  });
  it("non-positive mean excess -> NO EDGE", () => {
    expect(evaluateVerdict({ ...good, meanAll: -0.002, ciLower: -0.01 }).verdict).toBe("NO EDGE");
  });
  it("insufficient data -> DATA NO-GO, whatever the numbers say", () => {
    const bad = { ...good, sufficiency: { ...good.sufficiency, ok: false, eraB: 20 } };
    expect(evaluateVerdict(bad).verdict).toBe("DATA NO-GO");
  });
});

describe("analyseHypothesis", () => {
  it("flags DATA NO-GO when too few months are counted", () => {
    const book = buildBarBook([sym("AAA", [bar("2015-01-05", 100), bar("2015-02-02", 110)])]);
    const vni = new Map([["2015-01", 0.05]]);
    const sim = simulatePortfolio({ months: [month(P1, ["AAA"])], book, vni });
    const a = analyseHypothesis({ sim, ew: sim, vni });
    expect(a.countedMonths).toBe(1);
    expect(a.verdict.verdict).toBe("DATA NO-GO");
    expect(a.meanExcessVsVni).toBeCloseTo(0.1 - 0.002 - 0.05, 12);
    expect(a.meanExcessVsEw).toBeCloseTo(0, 12);
  });
});

describe("H-A description (§6)", () => {
  it("starts in cash, pays 0.20% per switch, earns the index only when ON", () => {
    const vni = new Map([
      ["2015-01", 0.1],
      ["2015-02", -0.05],
      ["2015-03", 0.02],
    ]);
    const d = describeHA(
      [
        { plan: P1, state: "ON", available: true },
        { plan: P2, state: "ON", available: true },
        { plan: P3, state: "OFF", available: true },
      ],
      vni
    );
    expect(d.switches).toBe(2);
    expect(d.months.map((m) => m.R)).toEqual([0.1 - 0.002, -0.05, 0 - 0.002]);
    expect(d.label).toMatch(/DESCRIPTION ONLY/);
  });
});

describe("end to end on a synthetic market", () => {
  // Weekday calendar 2013-01-01 .. 2016-03-31; 40 liquid stocks, deterministic drift.
  const dates: string[] = [];
  for (let t = Date.UTC(2013, 0, 1); t <= Date.UTC(2016, 2, 31); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10));
  }
  const idx: PortfolioIndexBar[] = dates.map((date, i) => ({ date, open: 500 + i * 0.1, close: 500.05 + i * 0.1 }));
  const symbols: PortfolioSymbol[] = Array.from({ length: 40 }, (_, s) => ({
    ticker: `S${String.fromCharCode(65 + (s % 26))}${String.fromCharCode(65 + Math.floor(s / 26))}`,
    bars: dates.map((date, i) => {
      const px = 50 * (1 + (s % 7) * 0.0003 * i) * (1 + 0.01 * Math.sin(i / 5 + s));
      return { date, open: px, close: px * 1.001, high: px * 1.02, volume: 1_000_000 };
    }),
  }));

  it("is deterministic and reports skipped/short samples as DATA NO-GO", () => {
    const r1 = runXSectionStudy({ symbols, indexBars: idx });
    const r2 = runXSectionStudy({ symbols, indexBars: idx });
    expect(r1).toEqual(r2);
    expect(r1.calendar[0]!.holdingMonth).toBe("2015-01");
    expect(r1.calendar.length).toBe(14); // 2015-01 .. 2016-02
    const counted = r1.rankingsByMonth.filter((m) => m.counts);
    expect(counted.length).toBeGreaterThan(0);
    expect(counted[0]!.nElig).toBe(40);
    expect(counted[0]!.k).toBe(8);
    expect(r1.hB1.verdict.verdict).toBe("DATA NO-GO");
    expect(r1.hB1.monthly[0]!.nSelected).toBe(8);
    expect(r1.ew.monthly[0]!.nSelected).toBe(40);
    expect(r1.hA.months.length).toBe(14);
  });
});
