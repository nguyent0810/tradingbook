/**
 * Cross-sectional ranking at one decision session T — H-A, H-B1, H-B2.
 *
 * Implements docs/trading/replay/XSECTION-PREREGISTRATION.md (the SPEC, frozen) exactly.
 * PURE: no database, clock, filesystem or randomness. Hashing and recording belong to the
 * recorder, not here. Do not edit a definition here without a new preregistration.
 *
 * Look-ahead: only bars dated <= T are ever read (bars after T are filtered out, so a
 * caller that forgot to slice cannot leak the future).
 *
 * Ambiguity decisions (most conservative reading):
 *  - §2 E1-E9 are evaluated in table order; a symbol's single reported reason is the
 *    first rule it fails.
 *  - §2 E2: `resolvePointInTimeUniverse` needs activity rows. They are derived from the
 *    sliced bars the way replay-engine does (window = bars dated > T-300d and <= T,
 *    firstBarDateEver = first bar in the input), with no tactical rows.
 *  - §2: a symbol with duplicate-date bars, or a non-finite/non-positive price, or a
 *    negative/non-finite volume inside its 252-bar window, is excluded (`bad_bar_data`).
 *    The spec is silent; this refuses to guess a repair (§7 requires duplicates = 0).
 *  - §2 N_elig < 30: the month does not count. `ranked` is still returned (descriptive),
 *    `selected` is empty and `counts` is false; `k` is still floor(N/5) for reporting.
 *  - §3 H-A: if fewer than 200 index closes dated <= T exist, or the last index bar is
 *    not dated exactly T, the state is OFF with `available: false` (OFF is the
 *    no-exposure side) and sma200 is null.
 *  - §3 ties: exact floating-point equality of the score; remaining ties fall to ticker
 *    ascending by plain code-unit comparison (not locale).
 */
import { smaAt } from "./gate1-alternatives";
import {
  DEFAULT_PIT_UNIVERSE_OPTIONS,
  resolvePointInTimeUniverse,
  type SymbolActivityRow,
} from "../replay/point-in-time-universe";
import { equityPriceToVnd, tradedValueVnd } from "../scanner/price-units";
import {
  TRADABILITY_MAX_CALENDAR_GAP_DAYS,
  TRADABILITY_MIN_AVG_VALUE_VND_20,
  TRADABILITY_MIN_AVG_VOLUME_20,
  TRADABILITY_MIN_CLOSE_VND,
  TRADABILITY_ROLLING_DAYS,
  tradabilityLookbackFromDate,
} from "../scanner/tradability-constants";

/** §2 E4: bars needed ending at T. */
export const XSECTION_MIN_BARS = 252;
/** §2 E9: one-session move bound (GAP_FRAC convention of run-horizon-study.ts). */
export const XSECTION_MAX_ONE_DAY_MOVE = 0.16;
/** §2: minimum eligible count for a month to count. */
export const XSECTION_MIN_ELIGIBLE = 30;
/** §3: top quintile. */
export const XSECTION_SELECT_DIVISOR = 5;
/** §3 H-A. */
export const XSECTION_MA_LENGTH = 200;
/** §3 H-B1 offsets. */
export const H_B1_SKIP = 21;
export const H_B1_LOOKBACK = 126;

export type XSectionBar = {
  /** ISO calendar day, YYYY-MM-DD. */
  date: string;
  high: number;
  close: number;
  volume: number;
};

export type XSectionIndexBar = { date: string; close: number };

export type XSectionSymbolInput = { ticker: string; bars: readonly XSectionBar[] };

export type XSectionExclusionReason =
  | "not_three_letter_ticker" // E1
  | "not_in_pit_universe" // E2
  | "no_bar_at_T" // E3
  | "insufficient_bars" // E4
  | "bad_bar_data" // see header
  | "avg_volume_below_floor" // E5
  | "avg_value_below_floor" // E6
  | "price_below_floor" // E7
  | "calendar_gap" // E8
  | "one_day_move_over_16pct"; // E9

export type XSectionExclusion = {
  ticker: string;
  reason: XSectionExclusionReason;
  detail?: string;
};

export type XSectionRankRow = { ticker: string; score: number; rank: number };

export type XSectionHypothesisRanking = {
  /** Every eligible symbol, rank 1 = best, even when the month does not count. */
  ranked: XSectionRankRow[];
  /** Ranks 1..k; empty when the month does not count. */
  selected: XSectionRankRow[];
};

export type XSectionHA = {
  state: "ON" | "OFF";
  close: number | null;
  sma200: number | null;
  /** false => OFF because the index data could not support the rule. */
  available: boolean;
};

export type XSectionRankingResult = {
  decisionDate: string;
  hA: XSectionHA;
  nElig: number;
  k: number;
  /** nElig >= 30 (§2). */
  counts: boolean;
  /** Sorted eligible tickers. */
  eligible: string[];
  hB1: XSectionHypothesisRanking;
  hB2: XSectionHypothesisRanking;
  /** Sorted by ticker. */
  exclusions: XSectionExclusion[];
};

const THREE_LETTERS = /^[A-Z]{3}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function finitePositive(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

function computeHA(indexBars: readonly XSectionIndexBar[], T: string): XSectionHA {
  const bars = indexBars.filter((b) => b.date <= T).sort((a, b) => cmpStr(a.date, b.date));
  const last = bars[bars.length - 1];
  const closeAtT = last && last.date === T ? last.close : null;
  if (!last || last.date !== T || bars.length < XSECTION_MA_LENGTH) {
    return { state: "OFF", close: closeAtT, sma200: null, available: false };
  }
  if (!bars.slice(-XSECTION_MA_LENGTH).every((b) => finitePositive(b.close))) {
    return { state: "OFF", close: closeAtT, sma200: null, available: false };
  }
  // smaAt reads `.close` only; the other IndexBar fields are not touched.
  const sma = smaAt(
    bars as unknown as Parameters<typeof smaAt>[0],
    bars.length - 1,
    XSECTION_MA_LENGTH
  );
  if (sma === null) return { state: "OFF", close: closeAtT, sma200: null, available: false };
  // §3: equality is OFF.
  return { state: last.close > sma ? "ON" : "OFF", close: last.close, sma200: sma, available: true };
}

type Evaluated =
  | { ok: true; ticker: string; b1: number; b2: number; avgValue: number }
  | { ok: false; exclusion: XSectionExclusion };

function rank(
  items: Array<{ ticker: string; score: number; avgValue: number }>
): XSectionRankRow[] {
  return [...items]
    .sort((a, b) => {
      if (a.score !== b.score) return a.score > b.score ? -1 : 1;
      if (a.avgValue !== b.avgValue) return a.avgValue > b.avgValue ? -1 : 1;
      return cmpStr(a.ticker, b.ticker);
    })
    .map((x, i) => ({ ticker: x.ticker, score: x.score, rank: i + 1 }));
}

export function computeXSectionRanking(params: {
  /** Decision session T, YYYY-MM-DD. */
  decisionDate: string;
  symbols: readonly XSectionSymbolInput[];
  indexBars: readonly XSectionIndexBar[];
}): XSectionRankingResult {
  const T = params.decisionDate;
  if (!ISO_DAY.test(T)) throw new Error(`decisionDate must be YYYY-MM-DD, got ${T}`);

  const lookbackFrom = tradabilityLookbackFromDate(new Date(`${T}T00:00:00.000Z`))
    .toISOString()
    .slice(0, 10);

  // Slice at T and sort. Nothing dated after T survives this step.
  const prepared = params.symbols.map((s) => {
    const bars = s.bars.filter((b) => b.date <= T).sort((a, b) => cmpStr(a.date, b.date));
    let dup = false;
    for (let i = 1; i < bars.length; i++) if (bars[i]!.date === bars[i - 1]!.date) dup = true;
    return { ticker: s.ticker, bars, dup };
  });

  // E2 via the production PIT resolver, on activity rows derived from the sliced bars.
  const activity: SymbolActivityRow[] = prepared.map((p) => {
    const last = p.bars[p.bars.length - 1];
    return {
      symbolId: p.ticker,
      symbol: p.ticker,
      barsInWindow: p.bars.filter((b) => b.date > lookbackFrom).length,
      lastBarDate: last ? last.date : null,
      firstBarDateEver: p.bars.length ? p.bars[0]!.date : null,
    };
  });
  const universe = resolvePointInTimeUniverse({
    sessionDate: T,
    activity,
    tactical: [],
    options: DEFAULT_PIT_UNIVERSE_OPTIONS,
  });
  const pitReason = new Map(universe.excluded.map((e) => [e.symbol, e.reason]));

  const evaluated: Evaluated[] = prepared.map((p): Evaluated => {
    const ex = (reason: XSectionExclusionReason, detail?: string): Evaluated => ({
      ok: false,
      exclusion:
        detail === undefined ? { ticker: p.ticker, reason } : { ticker: p.ticker, reason, detail },
    });
    // E1
    if (!THREE_LETTERS.test(p.ticker)) return ex("not_three_letter_ticker");
    // E2
    if (pitReason.has(p.ticker)) return ex("not_in_pit_universe", pitReason.get(p.ticker));
    // E3
    const t = p.bars.length - 1;
    if (t < 0 || p.bars[t]!.date !== T) return ex("no_bar_at_T");
    // E4
    if (p.bars.length < XSECTION_MIN_BARS) return ex("insufficient_bars", `${p.bars.length}`);
    if (p.dup) return ex("bad_bar_data", "duplicate_date");
    const w = p.bars.slice(t - (XSECTION_MIN_BARS - 1)); // t-251 .. t
    if (
      !w.every(
        (b) =>
          finitePositive(b.close) &&
          finitePositive(b.high) &&
          Number.isFinite(b.volume) &&
          b.volume >= 0
      )
    ) {
      return ex("bad_bar_data");
    }
    // E5, E6: 20-bar means ending T
    const last20 = w.slice(-TRADABILITY_ROLLING_DAYS);
    const avgVol = last20.reduce((s, b) => s + b.volume, 0) / TRADABILITY_ROLLING_DAYS;
    if (avgVol < TRADABILITY_MIN_AVG_VOLUME_20) return ex("avg_volume_below_floor");
    const avgValue =
      last20.reduce((s, b) => s + tradedValueVnd(b.close, b.volume), 0) /
      TRADABILITY_ROLLING_DAYS;
    if (avgValue < TRADABILITY_MIN_AVG_VALUE_VND_20) return ex("avg_value_below_floor");
    // E7
    if (equityPriceToVnd(w[w.length - 1]!.close) < TRADABILITY_MIN_CLOSE_VND) {
      return ex("price_below_floor");
    }
    // E8: consecutive bars t-251 .. t
    for (let i = 1; i < w.length; i++) {
      if (daysBetween(w[i - 1]!.date, w[i]!.date) > TRADABILITY_MAX_CALENDAR_GAP_DAYS) {
        return ex("calendar_gap", w[i]!.date);
      }
    }
    // E9: k = t-250 .. t, i.e. every consecutive pair inside the window
    for (let i = 1; i < w.length; i++) {
      if (Math.abs(w[i]!.close / w[i - 1]!.close - 1) > XSECTION_MAX_ONE_DAY_MOVE) {
        return ex("one_day_move_over_16pct", w[i]!.date);
      }
    }
    // Scores (§3), offsets in the symbol's own bars.
    const b1 = p.bars[t - H_B1_SKIP]!.close / p.bars[t - H_B1_LOOKBACK]!.close - 1;
    let maxHigh = -Infinity;
    for (const b of w) if (b.high > maxHigh) maxHigh = b.high;
    const b2 = w[w.length - 1]!.close / maxHigh;
    return { ok: true, ticker: p.ticker, b1, b2, avgValue };
  });

  const eligible = evaluated.filter((e): e is Extract<Evaluated, { ok: true }> => e.ok);
  const exclusions: XSectionExclusion[] = [];
  for (const e of evaluated) if (!e.ok) exclusions.push(e.exclusion);
  exclusions.sort((a, b) => cmpStr(a.ticker, b.ticker));

  const nElig = eligible.length;
  const k = Math.floor(nElig / XSECTION_SELECT_DIVISOR);
  const counts = nElig >= XSECTION_MIN_ELIGIBLE;

  const build = (pick: (e: (typeof eligible)[number]) => number): XSectionHypothesisRanking => {
    const ranked = rank(
      eligible.map((e) => ({ ticker: e.ticker, score: pick(e), avgValue: e.avgValue }))
    );
    return { ranked, selected: counts ? ranked.slice(0, k) : [] };
  };

  return {
    decisionDate: T,
    hA: computeHA(params.indexBars, T),
    nElig,
    k,
    counts,
    eligible: eligible.map((e) => e.ticker).sort(cmpStr),
    hB1: build((e) => e.b1),
    hB2: build((e) => e.b2),
    exclusions,
  };
}
