import { describe, expect, it } from "vitest";
import {
  computeXSectionRanking,
  type XSectionBar,
  type XSectionIndexBar,
  type XSectionSymbolInput,
} from "./xsection-ranking";

const T = "2021-12-31";
const DAY = 86_400_000;

function isoOffset(base: string, days: number): string {
  return new Date(Date.parse(base) + days * DAY).toISOString().slice(0, 10);
}

/** Dates for n bars, one per calendar day, the last one dated `end`. Optional hole before bar `holeAt`. */
function denseDates(n: number, end = T, hole?: { at: number; days: number }): string[] {
  const offsets: number[] = new Array(n);
  offsets[n - 1] = 0;
  for (let i = n - 2; i >= 0; i--) {
    const step = hole && i + 1 === hole.at ? hole.days : 1;
    offsets[i] = offsets[i + 1]! - step;
  }
  return offsets.map((o) => isoOffset(end, o));
}

type Spec = {
  ticker: string;
  n?: number;
  close?: (i: number, t: number) => number;
  high?: (i: number, t: number, close: number) => number;
  volume?: number;
  end?: string;
  hole?: { at: number; days: number };
  dates?: string[];
};

function sym(spec: Spec): XSectionSymbolInput {
  const n = spec.n ?? 300;
  const t = n - 1;
  const dates = spec.dates ?? denseDates(n, spec.end ?? T, spec.hole);
  const bars: XSectionBar[] = dates.map((date, i) => {
    const close = spec.close ? spec.close(i, t) : 20;
    return {
      date,
      close,
      high: spec.high ? spec.high(i, t, close) : close,
      volume: spec.volume ?? 1_000_000,
    };
  });
  return { ticker: spec.ticker, bars };
}

function letters(j: number): string {
  return "F" + String.fromCharCode(65 + Math.floor(j / 26)) + String.fromCharCode(65 + (j % 26));
}

/** `count` smooth risers; growth rate strictly increases with j. */
function fillers(count: number): XSectionSymbolInput[] {
  return Array.from({ length: count }, (_, j) => {
    const g = 0.0001 * (j + 1);
    return sym({ ticker: letters(j), close: (i) => 20 * Math.pow(1 + g, i) });
  });
}

function indexBars(n: number, close: (i: number) => number, end = T): XSectionIndexBar[] {
  return denseDates(n, end).map((date, i) => ({ date, close: close(i) }));
}

const FLAT_INDEX = indexBars(250, () => 1000);

function run(symbols: XSectionSymbolInput[], idx = FLAT_INDEX) {
  return computeXSectionRanking({ decisionDate: T, symbols, indexBars: idx });
}

describe("xsection ranking: formulas on a hand-computed fixture", () => {
  // n = 300 -> t = 299. H-B1 uses close[t-21 = 278] and close[t-126 = 173].
  const special = sym({
    ticker: "AAA",
    close: (i, t) => (i === t - 21 ? 22 : 20),
    high: (i, t, c) => (i === t - 100 ? 30 : c),
  });

  it("H-B1 = close[t-21]/close[t-126] - 1 and H-B2 = close[t]/max(high[t-251..t])", () => {
    const r = run([special, ...fillers(30)]);
    expect(r.nElig).toBe(31);
    const b1 = r.hB1.ranked.find((x) => x.ticker === "AAA")!;
    const b2 = r.hB2.ranked.find((x) => x.ticker === "AAA")!;
    expect(b1.score).toBeCloseTo(22 / 20 - 1, 12); // 0.1
    expect(b2.score).toBeCloseTo(20 / 30, 12);
  });

  it("H-B1 skips the most recent 21 bars and respects the 126-bar lookback", () => {
    // Spike only on the last bar must not change H-B1; a change at t-126 must.
    const a = sym({ ticker: "AAA", close: (i, t) => (i === t ? 21 : 20) });
    const b = sym({ ticker: "AAA", close: (i, t) => (i === t - 126 ? 18 : 20) });
    const withA = run([a, ...fillers(30)]).hB1.ranked.find((x) => x.ticker === "AAA")!;
    const withB = run([b, ...fillers(30)]).hB1.ranked.find((x) => x.ticker === "AAA")!;
    expect(withA.score).toBeCloseTo(0, 12);
    expect(withB.score).toBeCloseTo(20 / 18 - 1, 12);
  });

  it("H-B2 ignores highs older than 252 bars", () => {
    const old = sym({ ticker: "AAA", high: (i, t, c) => (i === t - 252 ? 100 : c) });
    const inside = sym({ ticker: "AAA", high: (i, t, c) => (i === t - 251 ? 100 : c) });
    expect(run([old, ...fillers(30)]).hB2.ranked.find((x) => x.ticker === "AAA")!.score).toBe(1);
    expect(
      run([inside, ...fillers(30)]).hB2.ranked.find((x) => x.ticker === "AAA")!.score
    ).toBeCloseTo(0.2, 12);
  });

  it("ranks descending, k = floor(N/5), selects ranks 1..k", () => {
    const r = run(fillers(35));
    expect(r.nElig).toBe(35);
    expect(r.k).toBe(7);
    expect(r.counts).toBe(true);
    // growth rate rises with j, so the top ranks are the highest j.
    expect(r.hB1.selected.map((x) => x.ticker)).toEqual(
      [34, 33, 32, 31, 30, 29, 28].map(letters)
    );
    expect(r.hB1.selected.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r.hB1.ranked).toHaveLength(35);
  });

  it("k boundaries: 30 -> 6, 34 -> 6, 35 -> 7", () => {
    expect(run(fillers(30)).k).toBe(6);
    expect(run(fillers(34)).k).toBe(6);
    expect(run(fillers(35)).k).toBe(7);
  });
});

describe("xsection ranking: H-A (VN-Index MA200)", () => {
  it("ON when the close is above the mean of the 200 closes ending at T", () => {
    const idx = indexBars(200, (i) => (i === 199 ? 200 : 100));
    const r = run([], idx).hA;
    expect(r.sma200).toBeCloseTo((199 * 100 + 200) / 200, 12);
    expect(r.close).toBe(200);
    expect(r.state).toBe("ON");
    expect(r.available).toBe(true);
  });

  it("equality is OFF", () => {
    const r = run([], indexBars(250, () => 100)).hA;
    expect(r.sma200).toBe(100);
    expect(r.close).toBe(100);
    expect(r.state).toBe("OFF");
  });

  it("uses exactly the last 200 closes, including T", () => {
    const idx = indexBars(201, (i) => (i === 0 ? 1000 : i === 200 ? 101 : 100));
    const r = run([], idx).hA;
    expect(r.sma200).toBeCloseTo((199 * 100 + 101) / 200, 12);
    expect(r.state).toBe("ON");
  });

  it("OFF and unavailable with fewer than 200 closes or no bar at T", () => {
    const short = run([], indexBars(199, () => 100)).hA;
    expect(short).toMatchObject({ state: "OFF", sma200: null, available: false });
    const stale = run([], indexBars(250, () => 100, isoOffset(T, -1))).hA;
    expect(stale).toMatchObject({ state: "OFF", sma200: null, close: null, available: false });
  });
});

describe("xsection ranking: exclusion reasons (one per rule, first failing rule wins)", () => {
  const base = fillers(30);
  const reasonOf = (s: XSectionSymbolInput) => {
    const r = run([...base, s]);
    const ex = r.exclusions.find((e) => e.ticker === s.ticker);
    return { r, ex };
  };

  it("E1 non three-letter ticker", () => {
    for (const t of ["ABCD", "AB", "AB1", "abc"]) {
      expect(reasonOf(sym({ ticker: t })).ex?.reason).toBe("not_three_letter_ticker");
    }
  });

  it("E2 not in point-in-time universe (too few bars in the 300-day window)", () => {
    // 252 bars three calendar days apart: bar at T, but only ~100 inside the window.
    const dates = Array.from({ length: 252 }, (_, i) => isoOffset(T, -3 * (251 - i)));
    expect(reasonOf(sym({ ticker: "SPA", n: 252, dates })).ex?.reason).toBe("not_in_pit_universe");
  });

  it("E3 no bar dated exactly T", () => {
    expect(reasonOf(sym({ ticker: "LAT", end: isoOffset(T, -1) })).ex?.reason).toBe("no_bar_at_T");
  });

  it("E4 fewer than 252 bars", () => {
    expect(reasonOf(sym({ ticker: "SHT", n: 251 })).ex?.reason).toBe("insufficient_bars");
    expect(reasonOf(sym({ ticker: "OKK", n: 252 })).ex).toBeUndefined();
  });

  it("bad bar data (zero close, duplicate date)", () => {
    expect(reasonOf(sym({ ticker: "BAD", close: (i, t) => (i === t - 5 ? 0 : 20) })).ex?.reason).toBe(
      "bad_bar_data"
    );
    const dup = sym({ ticker: "DUP" });
    dup.bars = [...dup.bars, { ...dup.bars[dup.bars.length - 1]! }];
    expect(reasonOf(dup).ex?.reason).toBe("bad_bar_data");
  });

  it("E5 20-bar average volume below 100,000", () => {
    expect(reasonOf(sym({ ticker: "VOL", volume: 99_999 })).ex?.reason).toBe(
      "avg_volume_below_floor"
    );
  });

  it("E6 20-bar average traded value below 2e9 VND", () => {
    // close 15 (15,000 VND) x 100,000 sh = 1.5e9
    expect(reasonOf(sym({ ticker: "VAL", close: () => 15, volume: 100_000 })).ex?.reason).toBe(
      "avg_value_below_floor"
    );
    // exactly 2e9 passes: 20 (20,000 VND) x 100,000 sh
    expect(reasonOf(sym({ ticker: "EQL", volume: 100_000 })).ex).toBeUndefined();
  });

  it("E7 close below 10,000 VND", () => {
    expect(reasonOf(sym({ ticker: "LOW", close: () => 9.99, volume: 50_000_000 })).ex?.reason).toBe(
      "price_below_floor"
    );
    expect(reasonOf(sym({ ticker: "TEN", close: () => 10, volume: 50_000_000 })).ex).toBeUndefined();
  });

  it("E8 calendar gap over 21 days inside the 252-bar window", () => {
    expect(
      reasonOf(sym({ ticker: "GAP", hole: { at: 200, days: 22 } })).ex?.reason
    ).toBe("calendar_gap");
    expect(reasonOf(sym({ ticker: "GTO", hole: { at: 200, days: 21 } })).ex).toBeUndefined();
    // a hole older than the 252-bar window does not matter (bar index 20 < t-251 = 48)
    expect(reasonOf(sym({ ticker: "GOL", hole: { at: 20, days: 40 } })).ex).toBeUndefined();
  });

  it("E9 one-session move over 16% inside the window, not before it", () => {
    // t = 299; the window's first move is close[t-250]/close[t-251]
    const jumpAt = (idx: number) => (i: number) => (i >= idx ? 24 : 20);
    expect(reasonOf(sym({ ticker: "JMP", close: jumpAt(299 - 100) })).ex?.reason).toBe(
      "one_day_move_over_16pct"
    );
    expect(reasonOf(sym({ ticker: "JIN", close: jumpAt(299 - 250) })).ex?.reason).toBe(
      "one_day_move_over_16pct"
    );
    expect(reasonOf(sym({ ticker: "JOU", close: jumpAt(299 - 251) })).ex).toBeUndefined();
    expect(reasonOf(sym({ ticker: "SML", close: (i) => (i >= 100 ? 22 : 20) })).ex).toBeUndefined();
  });

  it("reports one entry per excluded symbol, sorted by ticker, and excludes them from the ranks", () => {
    const r = run([...base, sym({ ticker: "ZZZ", n: 100 }), sym({ ticker: "ABCD" })]);
    expect(r.exclusions.map((e) => e.ticker)).toEqual(["ABCD", "ZZZ"]);
    expect(r.nElig).toBe(30);
    expect(r.hB1.ranked.map((x) => x.ticker)).not.toContain("ZZZ");
  });
});

describe("xsection ranking: tie-breaks", () => {
  // Constant series: every score ties (H-B1 = 0, H-B2 = 1).
  const flat = (ticker: string, volume = 1_000_000) => sym({ ticker, volume });

  it("equal score and traded value: ticker ascending, independent of input order", () => {
    const tickers = Array.from({ length: 30 }, (_, j) => letters(j));
    const forward = run(tickers.map((t) => flat(t)));
    const backward = run([...tickers].reverse().map((t) => flat(t)));
    expect(forward.hB1.ranked.map((x) => x.ticker)).toEqual(tickers);
    expect(forward.hB2.ranked.map((x) => x.ticker)).toEqual(tickers);
    expect(backward).toEqual(forward);
  });

  it("equal score: higher 20-bar traded value first, then ticker", () => {
    const tickers = Array.from({ length: 30 }, (_, j) => letters(j));
    // Reverse the volume order so value fights the alphabet: the last ticker trades most.
    const syms = tickers.map((t, j) => flat(t, 1_000_000 + j * 1000));
    const r = run(syms);
    expect(r.hB1.ranked.map((x) => x.ticker)).toEqual([...tickers].reverse());
    // two equal-value names inside the tie keep alphabetical order
    const r2 = run([...syms.slice(0, 28), flat("ZZA", 5_000_000), flat("ZZB", 5_000_000)]);
    expect(r2.hB2.ranked.slice(0, 2).map((x) => x.ticker)).toEqual(["ZZA", "ZZB"]);
  });
});

describe("xsection ranking: fewer than 30 eligible", () => {
  it("does not count: ranked is reported, nothing is selected", () => {
    const r = run(fillers(29));
    expect(r.nElig).toBe(29);
    expect(r.k).toBe(5);
    expect(r.counts).toBe(false);
    expect(r.hB1.ranked).toHaveLength(29);
    expect(r.hB1.selected).toEqual([]);
    expect(r.hB2.selected).toEqual([]);
  });

  it("exactly 30 counts", () => {
    const r = run(fillers(30));
    expect(r.counts).toBe(true);
    expect(r.hB1.selected).toHaveLength(6);
  });
});

describe("xsection ranking: look-ahead poison", () => {
  const poisonBars = (s: XSectionSymbolInput): XSectionSymbolInput => ({
    ticker: s.ticker,
    bars: [
      ...s.bars,
      ...Array.from({ length: 45 }, (_, i) => ({
        date: isoOffset(T, i + 1),
        close: 1e9 * (i % 2 === 0 ? 1 : 1e-6),
        high: 1e12,
        volume: 1e13,
      })),
    ],
  });

  const symbols = [
    sym({
      ticker: "AAA",
      close: (i, t) => (i === t - 21 ? 22 : 20),
      high: (i, t, c) => (i === t - 100 ? 30 : c),
    }),
    sym({ ticker: "LAT", end: isoOffset(T, -1) }), // excluded at T; must stay excluded
    ...fillers(40),
  ];
  const idx = indexBars(260, (i) => 1000 + i);

  it("post-T garbage changes nothing at T (and the fixture really selects)", () => {
    const clean = run(symbols, idx);
    // guard against a vacuous comparison
    expect(clean.nElig).toBeGreaterThanOrEqual(30);
    expect(clean.hB1.selected.length).toBeGreaterThan(0);
    expect(clean.hB2.selected.length).toBeGreaterThan(0);
    expect(clean.hA.available).toBe(true);
    expect(clean.hA.state).toBe("ON");
    expect(clean.exclusions.some((e) => e.ticker === "LAT")).toBe(true);

    const poisoned = run(symbols.map(poisonBars), [
      ...idx,
      ...Array.from({ length: 45 }, (_, i) => ({ date: isoOffset(T, i + 1), close: 1e-9 })),
    ]);
    expect(poisoned).toEqual(clean);
    expect(JSON.stringify(poisoned)).toBe(JSON.stringify(clean));
  });

  it("a symbol whose only T bar is missing cannot be rescued by later bars", () => {
    const late = poisonBars(sym({ ticker: "LAT", end: isoOffset(T, -1) }));
    const r = run([late, ...fillers(30)]);
    expect(r.exclusions.find((e) => e.ticker === "LAT")?.reason).toBe("no_bar_at_T");
  });
});

// §7 integrity check: the §2 floors come from tradability-constants.ts and are never copied.
describe("§7 constants are imported, not redefined", () => {
  it("ranking and portfolio modules import the shared constants and redefine none of them", async () => {
    const { readFileSync } = await import("node:fs");
    const ranking = readFileSync("src/lib/research/xsection-ranking.ts", "utf8");
    const portfolio = readFileSync("src/lib/research/xsection-portfolio.ts", "utf8");
    expect(ranking).toMatch(/from "\.\.\/scanner\/tradability-constants"/);
    for (const name of [
      "TRADABILITY_MAX_CALENDAR_GAP_DAYS",
      "TRADABILITY_MIN_AVG_VALUE_VND_20",
      "TRADABILITY_MIN_AVG_VOLUME_20",
      "TRADABILITY_MIN_CLOSE_VND",
      "TRADABILITY_ROLLING_DAYS",
    ]) {
      for (const src of [ranking, portfolio]) {
        expect(src).not.toMatch(new RegExp(`(const|let|var)\\s+${name}\\b`));
      }
    }
    expect(portfolio).toMatch(/import \{ ROUND_TRIP_FEE_FRAC \} from "\.\.\/scanner\/stop-feasibility"/);
    expect(portfolio).not.toMatch(/const\s+ROUND_TRIP_FEE_FRAC\b/);
  });
});
