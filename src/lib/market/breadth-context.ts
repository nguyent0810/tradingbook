/**
 * Multi-axis market backdrop: what the cross-section of stocks is doing next to
 * what VN-Index is doing.
 *
 * DESCRIPTIVE ONLY. VN-Index is cap-weighted, so a few large names can hold it
 * up while most stocks fall. This module measures the two side by side and
 * counts the stocks pinned at their price floor. Nothing here predicts, ranks,
 * gates or sizes, and no threshold was chosen by looking at a forward return:
 * the regime is the frozen two-axis classification of
 * `src/lib/research/market-regime.ts`, used unchanged.
 */
import { classifyRegime, type Regime } from "@/lib/research/market-regime";
import { resolveExchange, sessionBand } from "@/lib/market/exchange-rules";

/** Fewer measurable symbols than this and no breadth figure is reported. */
export const BREADTH_MIN_UNIVERSE = 100;
/** Sessions in a 52-week window. */
export const YEAR_SESSIONS = 252;

export type BreadthBar = {
  /** UTC calendar day, YYYY-MM-DD. */
  date: string;
  /** Close in kVND, back-adjusted as stored. */
  close: number;
};

export type BreadthSymbolInput = {
  symbol: string;
  /** `StockSymbol.exchange` as stored; null means the board is unknown. */
  exchange: string | null;
  /** Ascending by date. */
  bars: readonly BreadthBar[];
};

export type RelativeWindow = {
  sessions: number;
  /** Mean of each stock's own return over the window, in percent. */
  equalWeightPct: number;
  indexPct: number;
  /** Stocks with a bar at both ends of the window. */
  n: number;
};

export type BreadthContext = {
  /** The VN-Index session everything is measured at, YYYY-MM-DD. */
  sessionDate: string;
  /** Symbols that traded this session, out of those supplied. */
  tradedN: number;
  suppliedN: number;
  /** Null when fewer than {@link BREADTH_MIN_UNIVERSE} symbols could be measured. */
  regime: Regime | null;
  index: {
    close: number;
    ma50: number | null;
    ma200: number | null;
  };
  /** Share of stocks above their own MA50 / MA200, with how many could be measured. */
  aboveMa50: { pct: number; n: number } | null;
  aboveMa200: { pct: number; n: number } | null;
  /** Closing 52-week highs and lows among stocks with a full year of bars. */
  yearExtremes: { highs: number; lows: number; n: number } | null;
  relative: RelativeWindow[];
  limitDown: {
    /** Stocks that closed at their floor price this session. */
    count: number;
    /** Of those, stocks that also closed at the floor in the session before. */
    runOfTwoOrMore: number;
    /** Stocks whose floor could be worked out: board on record, previous session's close known. */
    n: number;
    /**
     * Stocks left out because their band is not known: no board on record, or a
     * stored-HNX symbol in its first HOSE session. Their floor is never guessed.
     */
    unknownBand: number;
  };
};

function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function sma(closes: readonly number[], window: number): number | null {
  if (closes.length < window) return null;
  return mean(closes.slice(-window));
}

function pct(part: number, whole: number): number {
  return Number(((part / whole) * 100).toFixed(1));
}

function dateOf(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/**
 * Did `close` end the session on its floor, given the previous close? False when
 * the floor cannot be worked out. A stored close can differ from the traded one
 * by float noise, so a close within 0.05% of the floor counts: that is under
 * half a tick at every price, so one tick above the floor never counts, and
 * neither does a close below the floor (bad or adjusted data, not a floor close).
 */
function closedAtFloor(prevClose: number, close: number, exchange: "HOSE" | "HNX" | "UPCOM"): boolean {
  let floor: number;
  try {
    floor = sessionBand(prevClose, exchange).floor;
  } catch {
    return false;
  }
  return Math.abs(close - floor) < floor * 0.0005;
}

/**
 * Measures the backdrop at the latest index session. `indexBars` and every
 * symbol's `bars` are ascending by date. Only symbols with a bar ON that session
 * are counted, so a suspended or stale symbol never carries an old price in.
 * Returns null when there is no index bar at all.
 */
export function computeBreadthContext(
  indexBars: readonly BreadthBar[],
  symbols: readonly BreadthSymbolInput[]
): BreadthContext | null {
  const last = indexBars.at(-1);
  if (!last) return null;
  const sessionDate = last.date;
  const indexCloses = indexBars.map((b) => b.close);
  const indexDates = indexBars.map((b) => b.date);

  let tradedN = 0;
  let n50 = 0;
  let above50 = 0;
  let n200 = 0;
  let above200 = 0;
  let nYear = 0;
  let highs = 0;
  let lows = 0;
  let floorN = 0;
  let floorCount = 0;
  let floorRun = 0;
  let unknownBand = 0;
  const windows = [20, 60];
  const windowReturns = new Map<number, number[]>(windows.map((w) => [w, []]));

  for (const s of symbols) {
    const cut = s.bars.findLastIndex((b) => b.date <= sessionDate);
    if (cut < 0 || s.bars[cut]!.date !== sessionDate) continue;
    const bars = s.bars.slice(0, cut + 1);
    const closes = bars.map((b) => b.close);
    const close = closes.at(-1)!;
    if (!(close > 0)) continue;
    tradedN += 1;

    const ma50 = sma(closes, 50);
    if (ma50 != null) {
      n50 += 1;
      // `>=`, as in the research code the frozen regime was defined on.
      if (close >= ma50) above50 += 1;
    }
    const ma200 = sma(closes, 200);
    if (ma200 != null) {
      n200 += 1;
      if (close >= ma200) above200 += 1;
    }
    if (closes.length >= YEAR_SESSIONS) {
      const year = closes.slice(-YEAR_SESSIONS);
      nYear += 1;
      if (close >= Math.max(...year)) highs += 1;
      if (close <= Math.min(...year)) lows += 1;
    }

    // Equal-weight return over the SAME calendar window as the index: the stock
    // needs a bar on the index session that opens the window.
    for (const w of windows) {
      const startDate = indexDates.at(-1 - w);
      if (!startDate) continue;
      const start = bars.find((b) => b.date === startDate);
      if (start && start.close > 0) windowReturns.get(w)!.push((close / start.close - 1) * 100);
    }

    // Limit-down needs the previous INDEX session's close for this stock, so a
    // gap in its bars is never mistaken for one session's move.
    const prevDate = indexDates.at(-2);
    const prev = prevDate ? bars.at(-2) : undefined;
    if (!prevDate || !prev || prev.date !== prevDate) continue;
    const board = resolveExchange(s.exchange, dateOf(sessionDate));
    // No board on record, or a band not yet announced: the floor is not guessed.
    if (board.assumed) {
      unknownBand += 1;
      continue;
    }
    floorN += 1;
    if (!closedAtFloor(prev.close, close, board.exchange)) continue;
    floorCount += 1;
    const prevPrevDate = indexDates.at(-3);
    const prevPrev = bars.at(-3);
    if (!prevPrevDate || !prevPrev || prevPrev.date !== prevPrevDate) continue;
    const prevBoard = resolveExchange(s.exchange, dateOf(prevDate));
    if (!prevBoard.assumed && closedAtFloor(prevPrev.close, prev.close, prevBoard.exchange)) floorRun += 1;
  }

  const indexMa50 = sma(indexCloses, 50);
  const measurable = n50 >= BREADTH_MIN_UNIVERSE;
  const pctAbove50 = measurable ? pct(above50, n50) : null;
  // Classify on the unrounded share, so 49.96% is never read as a majority.
  const classification = classifyRegime(
    { indexClose: last.close, indexMa50, pctAboveMa50: measurable ? (above50 / n50) * 100 : null, universeN: n50 },
    { minUniverse: BREADTH_MIN_UNIVERSE }
  );

  const relative: RelativeWindow[] = [];
  for (const w of windows) {
    const start = indexCloses.at(-1 - w);
    const returns = windowReturns.get(w)!;
    if (start == null || !(start > 0) || returns.length < BREADTH_MIN_UNIVERSE) continue;
    relative.push({
      sessions: w,
      equalWeightPct: Number(mean(returns).toFixed(2)),
      indexPct: Number(((last.close / start - 1) * 100).toFixed(2)),
      n: returns.length,
    });
  }

  return {
    sessionDate,
    tradedN,
    suppliedN: symbols.length,
    regime: classification?.regime ?? null,
    index: { close: last.close, ma50: indexMa50, ma200: sma(indexCloses, 200) },
    aboveMa50: pctAbove50 != null ? { pct: pctAbove50, n: n50 } : null,
    aboveMa200: n200 >= BREADTH_MIN_UNIVERSE ? { pct: pct(above200, n200), n: n200 } : null,
    yearExtremes: nYear >= BREADTH_MIN_UNIVERSE ? { highs, lows, n: nYear } : null,
    relative,
    limitDown: { count: floorCount, runOfTwoOrMore: floorRun, n: floorN, unknownBand },
  };
}
