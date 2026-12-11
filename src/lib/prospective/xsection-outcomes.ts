/**
 * Minimal pure outcome accounting for the xsection prospective record
 * (XSECTION-PREREGISTRATION.md §3, §4, §10).
 *
 * RECONCILE WITH #24: `src/lib/research/xsection-portfolio.ts` did not exist on the
 * integration branch when this was written. This is a small, self-contained reading of
 * the §3 accounting. When #24 lands, the two must produce identical numbers on the same
 * inputs; if they differ, #24 (the frozen historical accounting) wins and this file is
 * the one to change - before any outcome row is counted.
 *
 * Interpretation choices where §3 is silent (all conservative, all listed):
 *  - Selected symbols that are not excluded form the held set E; target weight 1/|E|
 *    each (the spec's "renormalised over the remaining selected symbols").
 *  - A not-entered symbol stays in E at 0% (its slice stays in cash) and pays no cost.
 *  - Cost = 0.002 * sum |w_target - w_drift_prev| over entered symbols, plus 0.002 * the
 *    previous drifted weight of any previously held symbol that is not entered now.
 *    Without a previous month (`prevDrift` null) every entered weight is a full buy.
 *  - Drift weights = w(1+r) renormalised over E.
 *  - Index endpoint: open; a missing/non-positive open falls back to the previous
 *    session's close (§4).
 * PURE: no clock, database or filesystem.
 */
export const XSECTION_ROUND_TRIP_FEE_FRAC = 0.004;
export const XSECTION_FEE_PER_SIDE = XSECTION_ROUND_TRIP_FEE_FRAC / 2;
/** §3 exclusion bound; same constant as the ranking module's E9. */
export const XSECTION_OUTCOME_MAX_ONE_DAY_MOVE = 0.16;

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
  /** Σ w r before cost. */
  gross: number;
  cost: number;
  /** Net: gross - cost. */
  R: number;
  /** Drifted weights after the month, over the held set. */
  driftWeights: Record<string, number>;
  excludedCount: number;
  notEnteredCount: number;
  stoppedCount: number;
};

function posFinite(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

export function symbolOutcome(
  ticker: string,
  bars: readonly OutcomeBar[],
  e: string,
  x: string
): SymbolOutcome {
  const sorted = [...bars].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const barE = sorted.find((b) => b.date === e);
  if (!barE || !posFinite(barE.open)) return { ticker, exit: "not_entered", r: 0 };
  // Exclusion: any |close[k]/close[k-1]-1| > 0.16 for bars k dated in [e, x].
  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i]!;
    if (b.date < e || b.date > x) continue;
    const prev = sorted[i - 1]!;
    if (Math.abs(b.close / prev.close - 1) > XSECTION_OUTCOME_MAX_ONE_DAY_MOVE) {
      return { ticker, exit: "excluded_gap", r: null };
    }
  }
  const barX = sorted.find((b) => b.date === x);
  if (barX && posFinite(barX.open)) {
    return { ticker, exit: "held", r: barX.open / barE.open - 1 };
  }
  const inHold = sorted.filter((b) => b.date >= e && b.date < x);
  const last = inHold[inHold.length - 1]!;
  return { ticker, exit: "stopped_trading", r: last.close / barE.open - 1 };
}

export function portfolioOutcome(params: {
  tickers: readonly string[];
  barsByTicker: Readonly<Record<string, readonly OutcomeBar[]>>;
  e: string;
  x: string;
  /** Previous month's drifted weights if that month ended at this e; else null (cash). */
  prevDrift: Readonly<Record<string, number>> | null;
}): PortfolioOutcome {
  const symbols = params.tickers.map((t) =>
    symbolOutcome(t, params.barsByTicker[t] ?? [], params.e, params.x)
  );
  const held = symbols.filter((s) => s.exit !== "excluded_gap");
  const n = held.length;
  const w = n > 0 ? 1 / n : 0;
  let gross = 0;
  for (const s of held) gross += w * (s.r ?? 0);

  const prev = params.prevDrift ?? {};
  const entered = held.filter((s) => s.exit !== "not_entered");
  const enteredSet = new Set(entered.map((s) => s.ticker));
  let traded = 0;
  for (const s of entered) traded += Math.abs(w - (prev[s.ticker] ?? 0));
  for (const [t, pw] of Object.entries(prev)) if (!enteredSet.has(t)) traded += pw;
  const cost = XSECTION_FEE_PER_SIDE * traded;

  const v = held.map((s) => ({ ticker: s.ticker, v: w * (1 + (s.r ?? 0)) }));
  const total = v.reduce((a, b) => a + b.v, 0);
  const driftWeights: Record<string, number> = {};
  if (total > 0) for (const it of v) driftWeights[it.ticker] = it.v / total;

  return {
    symbols,
    gross,
    cost,
    R: gross - cost,
    driftWeights,
    excludedCount: symbols.filter((s) => s.exit === "excluded_gap").length,
    notEnteredCount: symbols.filter((s) => s.exit === "not_entered").length,
    stoppedCount: symbols.filter((s) => s.exit === "stopped_trading").length,
  };
}

/** §4 primary benchmark: open[e] -> open[x]; bad opens fall back to the previous close. */
export function indexReturn(
  indexBars: readonly (OutcomeBar & { close: number })[],
  e: string,
  x: string
): number | null {
  const sorted = [...indexBars].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const px = (d: string): number | null => {
    const i = sorted.findIndex((b) => b.date === d);
    if (i < 0) return null;
    if (posFinite(sorted[i]!.open)) return sorted[i]!.open;
    return i > 0 && posFinite(sorted[i - 1]!.close) ? sorted[i - 1]!.close : null;
  };
  const a = px(e);
  const b = px(x);
  return a === null || b === null ? null : b / a - 1;
}

/**
 * e = first index session after T; x = first index session of the calendar month after
 * e's month (the next month's execution session, §1). Null when x is not yet known.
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
