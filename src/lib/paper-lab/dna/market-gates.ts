/**
 * Whether the state of the market may stop a Paper Lab manager from trading.
 *
 * The managers' own rules name two kinds of market condition:
 *
 * 1. Gate 1, the scanner's market-health level (PASS / WARNING / FAIL):
 *    `strategy.entry.allowedGate1` and `portfolio.riskOnRiskOff.haltNewIn*`.
 * 2. The trend regime of the lab's own classifier (StrongBull … StrongBear):
 *    `identity.avoidedRegimes`, the "regime alignment" confirmation and
 *    `position.exit.regimeExitAtOrBelow`; and with it the market half of
 *    `strategy.entry.requireDualUptrend` (VNINDEX above its MA50). The stock's
 *    half of that rule (the stock above its own MA50) is stock picking and
 *    always applies.
 *
 * Paper Lab exists to learn what the managers' stock-picking rules do in every
 * kind of market, so by default NEITHER IS A CONDITION: Gate 1 does not block a
 * new entry, and the trend regime does not block an entry, does not count as a
 * missing confirmation (it is taken as given) and does not force an exit. Both
 * are still read and stored with every decision. The rules themselves are
 * untouched in the DNA and apply again when the matching flag is on.
 * (Decided by the user, 22 Dec 2026.)
 *
 * This is Paper Lab only. The scanner, the Thiết lập page, the dashboard's
 * Gate 1 and the prospective recorder do not read these flags.
 */

/** "true" makes Gate 1 a condition for new entries again. Default: it is not. */
export const PAPER_LAB_GATE1_BLOCKS_ENV = "PAPER_LAB_GATE1_BLOCKS_ENTRIES";

/**
 * "true" makes the trend regime a condition again, as the DNA is written: it
 * blocks entries in an avoided regime, is a confirmation that can be missing,
 * forces exits at or below a manager's exit regime, and "dual uptrend" needs
 * VNINDEX above its MA50. Default: none of that.
 */
export const PAPER_LAB_TREND_REGIME_ENV = "PAPER_LAB_TREND_REGIME_GATES";

export function gate1BlocksPaperLabEntries(): boolean {
  return process.env[PAPER_LAB_GATE1_BLOCKS_ENV] === "true";
}

export function trendRegimeGatesPaperLab(): boolean {
  return process.env[PAPER_LAB_TREND_REGIME_ENV] === "true";
}

/** Stored with decisions, so a row can always be read against the policy it was made under. */
export function paperLabMarketGates(): { gate1BlocksEntries: boolean; trendRegimeGates: boolean } {
  return {
    gate1BlocksEntries: gate1BlocksPaperLabEntries(),
    trendRegimeGates: trendRegimeGatesPaperLab(),
  };
}
