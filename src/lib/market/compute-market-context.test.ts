import { describe, expect, it } from "vitest";
import {
  computeMarketForeignRollup,
  computeSymbolForeignRollup,
  computeSymbolVolumeContext,
  sessionWindow,
  type DailyBarPoint,
  type ForeignDailyPoint,
} from "@/lib/market/compute-market-context";
import { parseSessionDateUtc } from "@/lib/market/session-date";

function day(n: number): Date {
  return parseSessionDateUtc(`2026-01-${String(n).padStart(2, "0")}`);
}

function barsForDays(count: number, volume = 100_000): DailyBarPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    date: day(i + 1),
    open: 10,
    high: 11,
    low: 9,
    close: 10,
    volume,
  }));
}

function foreignPoint(n: number, net: number): ForeignDailyPoint {
  return {
    sessionDate: day(n),
    netValueVnd: net,
    dataQuality: "OK",
  };
}

describe("computeSymbolVolumeContext", () => {
  it("computes vol MA20 excluding eval bar", () => {
    const bars = barsForDays(25, 100_000);
    bars[24] = { ...bars[24]!, volume: 200_000 };
    const ctx = computeSymbolVolumeContext(bars, day(25));
    expect(ctx?.volMa20).toBe(100_000);
    expect(ctx?.volRatioMa20).toBe(2);
  });
});

/** Trading calendar: January 1..n, every day a session. */
const calendar = (n: number) => Array.from({ length: n }, (_, i) => day(i + 1));
/** A calendar with only the given days as sessions. */
const sessions = (...days: number[]) => days.map(day);

const okRollup = (net: number) => ({
  foreignNetValue1d: net,
  foreignNetValue5d: null,
  foreignNetValue10d: null,
  foreignDataQuality: "OK" as const,
});

describe("sessionWindow", () => {
  it("is the n sessions ending on the session, by the calendar", () => {
    expect(sessionWindow(sessions(2, 5, 6, 7, 8, 9), "2026-01-09", 5)).toEqual([
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
    ]);
  });

  it("is null when the calendar is too short or does not hold the session", () => {
    expect(sessionWindow(calendar(4), "2026-01-04", 5)).toBeNull();
    expect(sessionWindow(calendar(9), "2026-01-12", 5)).toBeNull();
  });
});

describe("computeSymbolForeignRollup", () => {
  it("sets 1d from OK row and null 5d/10d with insufficient history", () => {
    const rollup = computeSymbolForeignRollup([foreignPoint(1, 100)], day(1), calendar(1));
    expect(rollup.foreignNetValue1d).toBe(100);
    expect(rollup.foreignNetValue5d).toBeNull();
    expect(rollup.foreignNetValue10d).toBeNull();
  });

  it("computes 5d when the five sessions ending today all have a figure", () => {
    const history = [1, 2, 3, 4, 5].map((n) => foreignPoint(n, n * 10));
    const rollup = computeSymbolForeignRollup(history, day(5), calendar(5));
    expect(rollup.foreignNetValue5d).toBe(10 + 20 + 30 + 40 + 50);
    expect(rollup.foreignNetValue10d).toBeNull();
  });

  it("does not reach across sessions without data to make up five", () => {
    // Data on the 1st to 4th, nothing from the 5th to the 19th, then the 20th.
    // The old rule summed the 1st-4th with the 20th and called it "5 sessions".
    const history = [1, 2, 3, 4, 20].map((n) => foreignPoint(n, 100));
    const rollup = computeSymbolForeignRollup(history, day(20), calendar(20));
    expect(rollup.foreignNetValue1d).toBe(100);
    expect(rollup.foreignNetValue5d).toBeNull();
    expect(rollup.foreignNetValue10d).toBeNull();
  });

  it("is null when a single session inside the window has no row", () => {
    const history = [1, 2, 4, 5, 6].map((n) => foreignPoint(n, 100));
    const rollup = computeSymbolForeignRollup(history, day(6), calendar(6));
    expect(rollup.foreignNetValue5d).toBeNull();
  });

  it("days that are not trading sessions do not break the window", () => {
    // Sessions on the 2nd, 5th-9th (a weekend and a holiday in between).
    const history = [5, 6, 7, 8, 9].map((n) => foreignPoint(n, 100));
    const rollup = computeSymbolForeignRollup(history, day(9), sessions(2, 5, 6, 7, 8, 9));
    expect(rollup.foreignNetValue5d).toBe(500);
  });

  it("counts a session with no foreign trade in the symbol as zero", () => {
    const history: ForeignDailyPoint[] = [
      foreignPoint(1, 100),
      { sessionDate: day(2), netValueVnd: 0, dataQuality: "ALL_ZERO" },
      ...([3, 4, 5] as const).map((n) => foreignPoint(n, 100)),
    ];
    const rollup = computeSymbolForeignRollup(history, day(5), calendar(5));
    expect(rollup.foreignNetValue5d).toBe(400);
  });

  it("is null when a session in the window is PARTIAL", () => {
    const history: ForeignDailyPoint[] = [
      { sessionDate: day(1), netValueVnd: 50, dataQuality: "PARTIAL" },
      ...([2, 3, 4, 5] as const).map((n) => foreignPoint(n, 100)),
    ];
    const rollup = computeSymbolForeignRollup(history, day(5), calendar(5));
    expect(rollup.foreignNetValue5d).toBeNull();
  });
});

describe("computeMarketForeignRollup", () => {
  it("sums OK-only symbol 1d values", () => {
    const market = computeMarketForeignRollup({
      symbolRollups: [
        okRollup(100),
        { foreignNetValue1d: null, foreignNetValue5d: null, foreignNetValue10d: null, foreignDataQuality: "ALL_ZERO" },
        okRollup(50),
      ],
      marketHistory1d: [],
      sessionDate: day(1),
      tradingDays: calendar(1),
    });
    expect(market.foreignNetValue1d).toBe(150);
    expect(market.foreignSymbolsOk).toBe(2);
    expect(market.foreignSymbolsTotal).toBe(3);
    expect(market.foreignNetValue5d).toBeNull();
  });

  it("computes market 5d from the four sessions before today and today", () => {
    const market = computeMarketForeignRollup({
      symbolRollups: [okRollup(10)],
      marketHistory1d: [1, 2, 3, 4].map((n) => ({ sessionDate: day(n), foreignNetValue1d: n })),
      sessionDate: day(5),
      tradingDays: calendar(5),
    });
    expect(market.foreignNetValue1d).toBe(10);
    expect(market.foreignNetValue5d).toBe(1 + 2 + 3 + 4 + 10);
  });

  it("is null across a stretch of sessions with no foreign figure", () => {
    // 2026-11-06 was the last session with data before the feed changed: rows
    // for the sessions after it exist, with a null 1d.
    const market = computeMarketForeignRollup({
      symbolRollups: [okRollup(10)],
      marketHistory1d: [
        ...[1, 2, 3, 4].map((n) => ({ sessionDate: day(n), foreignNetValue1d: 100 })),
        ...[5, 6, 7, 8, 9].map((n) => ({ sessionDate: day(n), foreignNetValue1d: null })),
      ],
      sessionDate: day(10),
      tradingDays: calendar(10),
    });
    expect(market.foreignNetValue1d).toBe(10);
    expect(market.foreignNetValue5d).toBeNull();
    expect(market.foreignNetValue10d).toBeNull();
  });

  it("is null when a session in the window has no market row at all", () => {
    const market = computeMarketForeignRollup({
      symbolRollups: [okRollup(10)],
      marketHistory1d: [1, 2, 4].map((n) => ({ sessionDate: day(n), foreignNetValue1d: 100 })),
      sessionDate: day(5),
      tradingDays: calendar(5),
    });
    expect(market.foreignNetValue5d).toBeNull();
  });

  it("is null for today's windows when today has no foreign figure", () => {
    const market = computeMarketForeignRollup({
      symbolRollups: [],
      marketHistory1d: [1, 2, 3, 4].map((n) => ({ sessionDate: day(n), foreignNetValue1d: 100 })),
      sessionDate: day(5),
      tradingDays: calendar(5),
    });
    expect(market.foreignNetValue1d).toBeNull();
    expect(market.foreignNetValue5d).toBeNull();
  });
});
