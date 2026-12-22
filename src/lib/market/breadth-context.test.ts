import { describe, expect, it } from "vitest";
import { computeBreadthContext, type BreadthBar, type BreadthSymbolInput } from "./breadth-context";

/** `n` consecutive calendar days ending 2026-06-30, ascending. */
function days(n: number): string[] {
  const end = Date.UTC(2026, 5, 30);
  return Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

function series(dates: string[], closeAt: (i: number) => number): BreadthBar[] {
  return dates.map((date, i) => ({ date, close: closeAt(i) }));
}

const DATES = days(260);
const rising = (i: number) => 20 + i * 0.05;
const falling = (i: number) => 40 - i * 0.05;

function universe(risingN: number, fallingN: number, exchange: string | null = "HOSE"): BreadthSymbolInput[] {
  return [
    ...Array.from({ length: risingN }, (_, k) => ({ symbol: `UP${k}`, exchange, bars: series(DATES, rising) })),
    ...Array.from({ length: fallingN }, (_, k) => ({ symbol: `DN${k}`, exchange, bars: series(DATES, falling) })),
  ];
}

describe("computeBreadthContext", () => {
  it("returns null without an index bar", () => {
    expect(computeBreadthContext([], universe(120, 0))).toBeNull();
  });

  it("sees a narrow rally: index up, most stocks below their MA50", () => {
    const ctx = computeBreadthContext(series(DATES, rising), universe(30, 90))!;
    expect(ctx.sessionDate).toBe("2026-06-30");
    expect(ctx.regime).toBe("NARROW_RALLY");
    expect(ctx.aboveMa50).toEqual({ pct: 25, n: 120 });
    expect(ctx.aboveMa200).toEqual({ pct: 25, n: 120 });
    expect(ctx.yearExtremes).toEqual({ highs: 30, lows: 90, n: 120 });
    expect(ctx.index.ma200).not.toBeNull();
  });

  it("names the other three regimes", () => {
    expect(computeBreadthContext(series(DATES, rising), universe(90, 30))!.regime).toBe("BROAD_ADVANCE");
    expect(computeBreadthContext(series(DATES, falling), universe(90, 30))!.regime).toBe("RECOVERY_UNDERNEATH");
    expect(computeBreadthContext(series(DATES, falling), universe(30, 90))!.regime).toBe("SYSTEMIC_WEAKNESS");
  });

  it("reports no breadth and no regime on a thin universe", () => {
    const ctx = computeBreadthContext(series(DATES, rising), universe(40, 40))!;
    expect(ctx.regime).toBeNull();
    expect(ctx.aboveMa50).toBeNull();
    expect(ctx.relative).toEqual([]);
    expect(ctx.tradedN).toBe(80);
  });

  it("ignores a symbol that did not trade the session, and never looks past it", () => {
    const stale = { symbol: "OLD", exchange: "HOSE", bars: series(DATES.slice(0, -1), rising) };
    const base = computeBreadthContext(series(DATES, rising), universe(120, 0))!;
    const withStale = computeBreadthContext(series(DATES, rising), [...universe(120, 0), stale])!;
    expect(withStale.tradedN).toBe(120);
    expect(withStale.suppliedN).toBe(121);
    expect(withStale.aboveMa50).toEqual(base.aboveMa50);

    // Bars after the index session must not change anything (no look-ahead).
    const future = universe(120, 0).map((s) => ({
      ...s,
      bars: [...s.bars, { date: "2026-07-01", close: 1 }],
    }));
    expect(computeBreadthContext(series(DATES, rising), future)).toEqual(base);
  });

  it("compares the equal-weight return with the index over the same window", () => {
    const ctx = computeBreadthContext(series(DATES, rising), universe(60, 60))!;
    const w20 = ctx.relative.find((r) => r.sessions === 20)!;
    const upRet = (rising(259) / rising(239) - 1) * 100;
    const dnRet = (falling(259) / falling(239) - 1) * 100;
    expect(w20.n).toBe(120);
    expect(w20.indexPct).toBeCloseTo(upRet, 2);
    expect(w20.equalWeightPct).toBeCloseTo((upRet + dnRet) / 2, 2);
    expect(ctx.relative.map((r) => r.sessions)).toEqual([20, 60]);
  });

  it("counts stocks closing at the floor, and runs of two sessions", () => {
    // HOSE band is 7%: 20.00 -> floor 18.60 -> floor 17.30.
    const flat = () => 20;
    const oneDay = series(DATES, (i) => (i === 259 ? 18.6 : 20));
    const twoDays = series(DATES, (i) => (i === 258 ? 18.6 : i === 259 ? 17.3 : 20));
    const small = series(DATES, (i) => (i === 259 ? 19.5 : 20));
    // One tick above the floor, and a close below it, are not floor closes.
    const tickAbove = series(DATES, (i) => (i === 259 ? 18.65 : 20));
    const below = series(DATES, (i) => (i === 259 ? 17 : 20));
    const symbols: BreadthSymbolInput[] = [
      ...Array.from({ length: 100 }, (_, k) => ({ symbol: `F${k}`, exchange: "HOSE", bars: series(DATES, flat) })),
      { symbol: "ONE", exchange: "HOSE", bars: oneDay },
      { symbol: "TWO", exchange: "HOSE", bars: twoDays },
      { symbol: "DIP", exchange: "HOSE", bars: small },
      { symbol: "TICK", exchange: "HOSE", bars: tickAbove },
      { symbol: "LOW", exchange: "HOSE", bars: below },
    ];
    const ctx = computeBreadthContext(series(DATES, rising), symbols)!;
    expect(ctx.limitDown).toEqual({ count: 2, runOfTwoOrMore: 1, n: 105, unknownBand: 0 });
  });

  it("does not guess a floor for a symbol with no board on record", () => {
    const atFloor = (i: number) => (i === 259 ? 18.6 : 20);
    const symbols: BreadthSymbolInput[] = [
      ...universe(100, 0, null),
      { symbol: "NOBOARD", exchange: null, bars: series(DATES, atFloor) },
    ];
    const ctx = computeBreadthContext(series(DATES, rising), symbols)!;
    expect(ctx.limitDown).toEqual({ count: 0, runOfTwoOrMore: 0, n: 0, unknownBand: 101 });
  });

  it("does not read a gap in a stock's bars as one session's move", () => {
    const atFloor = (i: number) => (i === 259 ? 18.6 : 20);
    const gapped = series(DATES, atFloor).filter((b) => b.date !== DATES[258]);
    const symbols: BreadthSymbolInput[] = [...universe(100, 0), { symbol: "GAP", exchange: "HOSE", bars: gapped }];
    const ctx = computeBreadthContext(series(DATES, rising), symbols)!;
    expect(ctx.limitDown.count).toBe(0);
    expect(ctx.limitDown.n).toBe(100);
  });

  it("leaves out a stored-HNX symbol in its first HOSE session", () => {
    // 2026-12-28 is the first HOSE session of the HNX transfer: band not announced.
    const end = Date.UTC(2026, 11, 28);
    const dates = Array.from({ length: 260 }, (_, i) => new Date(end - (259 - i) * 86_400_000).toISOString().slice(0, 10));
    const symbols: BreadthSymbolInput[] = Array.from({ length: 100 }, (_, k) => ({
      symbol: `H${k}`,
      exchange: "HNX",
      bars: series(dates, rising),
    }));
    const ctx = computeBreadthContext(series(dates, rising), symbols)!;
    expect(ctx.limitDown).toEqual({ count: 0, runOfTwoOrMore: 0, n: 0, unknownBand: 100 });
  });
});
