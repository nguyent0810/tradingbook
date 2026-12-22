/**
 * Whether the state of the market may stop a Paper Lab manager from trading.
 *
 * The managers' own rules name two kinds of market condition:
 *
 * 1. Gate 1, the scanner's market-health level (PASS / WARNING / FAIL):
 *    `strategy.entry.allowedGate1` and `portfolio.riskOnRiskOff.haltNewIn*`.
 * 2. The trend regime of the lab's own classifier (StrongBull … StrongBear):
 *    `identity.avoidedRegimes`, the "regime alignment" confirmation and
 *    `position.exit.regimeExitAtOrBelow`.
 *
 * Paper Lab exists to learn what the managers' stock-picking rules do in every
 * kind of market, so by default GATE 1 DOES NOT BLOCK a new entry. The level is
 * still read and stored with every decision; it is only not a condition. The
 * rules themselves are untouched in the DNA and apply again when the flag is on.
 *
 * This is Paper Lab only. The scanner, the Thiết lập page, the dashboard's
 * Gate 1 and the prospective recorder do not read these flags.
 */

/** "true" makes Gate 1 a condition for new entries again. Default: it is not. */
export const PAPER_LAB_GATE1_BLOCKS_ENV = "PAPER_LAB_GATE1_BLOCKS_ENTRIES";

/**
 * "false" stops the trend regime from blocking entries, from counting as a
 * confirmation that can be missing, and from forcing exits. Default: the trend
 * regime applies, as the DNA is written.
 */
export const PAPER_LAB_TREND_REGIME_ENV = "PAPER_LAB_TREND_REGIME_GATES";

export function gate1BlocksPaperLabEntries(): boolean {
  return process.env[PAPER_LAB_GATE1_BLOCKS_ENV] === "true";
}

export function trendRegimeGatesPaperLab(): boolean {
  return process.env[PAPER_LAB_TREND_REGIME_ENV] !== "false";
}

/** Stored with decisions, so a row can always be read against the policy it was made under. */
export function paperLabMarketGates(): { gate1BlocksEntries: boolean; trendRegimeGates: boolean } {
  return {
    gate1BlocksEntries: gate1BlocksPaperLabEntries(),
    trendRegimeGates: trendRegimeGatesPaperLab(),
  };
}
