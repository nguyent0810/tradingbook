/**
 * Prospective outcome accounting for the xsection record (XSECTION-PREREGISTRATION.md
 * §3, §4, §10).
 *
 * This file contains NO accounting of its own. Every number comes from
 * `src/lib/research/xsection-portfolio.ts` (#24), the single source of truth for §3:
 * entry at the e open, exit at the x open, cost on drifted weights, missing-bar cash,
 * mid-month stop, >16% exclusion with renormalisation, and the VN-Index open-to-open
 * return. This module only adapts bars and carries state between months.
 *
 * Prospective-only rule (not in the historical study): drifted weights chain only from a
 * previous outcome whose x equals this e; otherwise the portfolio restarts from cash.
 * PURE: no clock, database or filesystem.
 */
import {
  buildBarBook,
  indexReturns,
  simulatePortfolio,
  symbolMonth,
  type MonthPlan,
} from "../research/xsection-portfolio";

export type OutcomeBar = { date: string; open: number; close: number };

export type ExitCase = "held" | "stopped_trading" | "not_entered" | "excluded_gap";

export type SymbolOutcome = {
  ticker: string;
  exit: ExitCase;
  /** Return from open[e]; 0 for not_entered, null for excluded_gap. */
  r: number | null;
};

export type PortfolioOutcome = {
  symbols: SymbolOutcome[];
  gross: number;
  cost: number;
  /** Net: gross - cost. */
  R: number;
  /** Drifted weights after the month (input to next month's cost). */
  driftWeights: Record<string, number>;
  excludedCount: number;
  notEnteredCount: number;
  stoppedCount: number;
};

const planOf = (T: string, e: string, x: string): MonthPlan => ({
  holdingMonth: e.slice(0, 7),
  T,
  e,
  x,
});

/** One month of an equal-weight portfolio over `tickers`, via #24's simulatePortfolio. */
export function portfolioOutcome(params: {
  tickers: readonly string[];
  barsByTicker: Readonly<Record<string, readonly OutcomeBar[]>>;
  T: string;
  e: string;
  x: string;
  /** Previous month's drifted weights if that month ended at this e; else null (cash). */
  prevDrift: Readonly<Record<string, number>> | null;
}): PortfolioOutcome {
  const plan = planOf(params.T, params.e, params.x);
  // The portfolio module reads open/close/date only; high and volume are inert here.
  const book = buildBarBook(
    params.tickers.map((ticker) => ({
      ticker,
      bars: (params.barsByTicker[ticker] ?? []).map((b) => ({
        date: b.date, open: b.open, close: b.close, high: b.close, volume: 0,
      })),
    }))
  );
  const sim = simulatePortfolio({
    months: [{ plan, nElig: params.tickers.length, counts: true, targets: params.tickers }],
    book,
    initialDrift: new Map(Object.entries(params.prevDrift ?? {})),
  });
  const m = sim.months[0]!;
  const symbols = params.tickers.map((ticker): SymbolOutcome => {
    const o = symbolMonth(book.get(ticker), params.e, params.x);
    switch (o.kind) {
      case "not_entered": return { ticker, exit: "not_entered", r: 0 };
      case "excluded": return { ticker, exit: "excluded_gap", r: null };
      case "stopped": return { ticker, exit: "stopped_trading", r: o.r };
      default: return { ticker, exit: "held", r: o.r };
    }
  });
  return {
    symbols,
    gross: m.Rgross,
    cost: m.cost,
    R: m.R,
    driftWeights: Object.fromEntries(sim.finalDrift),
    excludedCount: m.excluded,
    notEnteredCount: m.notEntered,
    stoppedCount: m.stopped,
  };
}

/** §4 primary benchmark via #24's indexReturns. Null when an endpoint is unusable. */
export function indexReturn(
  indexBars: readonly { date: string; open: number | null; close: number }[],
  T: string,
  e: string,
  x: string
): number | null {
  const plan = planOf(T, e, x);
  return indexReturns(indexBars, [plan]).get(plan.holdingMonth) ?? null;
}

/**
 * e = first index session after T; x = first index session of the calendar month after
 * e's month (the next month's execution session, §1). Null when x is not yet known.
 * Same definition as #24's buildMonthCalendar.
 */
export function deriveExecutionSessions(
  indexDates: readonly string[],
  T: string
): { e: string; x: string } | null {
  const sorted = [...indexDates].sort();
  const e = sorted.find((d) => d > T);
  if (!e) return null;
  const x = sorted.find((d) => d.slice(0, 7) > e.slice(0, 7));
  return x ? { e, x } : null;
}
