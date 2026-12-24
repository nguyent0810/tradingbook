/** Initial virtual capital per agent (VND). */
export const PAPER_INITIAL_CAPITAL_VND = 500_000_000;

export const PAPER_MAX_PORTFOLIO_EXPOSURE_PCT = 0.7;
export const PAPER_MAX_PER_TRADE_EXPOSURE_PCT = 0.2;
export const PAPER_BASE_RISK_PER_TRADE_PCT = 0.01;
export const PAPER_DEFAULT_FEE_BPS = 15;
export const PAPER_DEFAULT_SLIPPAGE_BPS = 10;
export const PAPER_VN_LIMIT_BAND_PCT = 0.07;
export const PAPER_MAX_NEW_POSITIONS_PER_DAY = 3;

/**
 * Version of the context an agent is handed (the market-context bundle), stored
 * in every bundle and on every session's ledger row.
 *
 * 2.1.0 (2026-12): the shape is unchanged; what the figures are computed from
 * is not. A bundle is now built from the LATEST 200 bars of the symbol and of
 * VNINDEX (2.0.0 took the OLDEST 200, so for most symbols its closes, moving
 * averages and relative strength were years stale), tradability is judged on
 * bars up to the session, and the scan is the session's own or an earlier one.
 * Decisions made on 2.0.0 bundles are not comparable with later ones.
 * {@link PAPER_BAR_WINDOW_FIXED_VERSION} marks the boundary.
 *
 * Nothing compares this string for equality; stored 2.0.0 bundles stay readable.
 */
export const PAPER_CONTEXT_SCHEMA_VERSION = "2.1.0" as const;
/** First context version built from the latest bars (see above). */
export const PAPER_BAR_WINDOW_FIXED_VERSION = "2.1.0" as const;

/**
 * Context version of a session processed in the free universe
 * (free-universe/free-universe-session.ts): the agents chose from the whole
 * market on market_daily_bars, Gate 1 was recorded rather than applied, and
 * fills obeyed the session's ceiling, floor and volume. Sessions of the scan
 * universe keep PAPER_CONTEXT_SCHEMA_VERSION. The two are not comparable: an
 * analysis reads one kind or the other, by the session's version.
 */
export const PAPER_FREE_UNIVERSE_VERSION = "2.2.0" as const;

/** True when `version` is `major.minor.patch` and not older than `minimum`. */
export function contextVersionAtLeast(version: string | null | undefined, minimum: string): boolean {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
  const a = version ? parse(version) : null;
  const b = parse(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!;
  }
  return true;
}
export const LAB_REGIME_SCHEMA_VERSION = "1.0.0" as const;
export const LAB_CIO_SCHEMA_VERSION = "2.0.0" as const;

export const PAPER_AGENT_SEEDS = [
  { slug: "safe_investor", displayName: "Safe Investor", style: "Defensive" },
  { slug: "aggressive_investor", displayName: "Aggressive Investor", style: "Offensive" },
  { slug: "trend_follower", displayName: "Trend Follower", style: "Trend" },
  { slug: "momentum_investor", displayName: "Momentum Investor", style: "Momentum" },
  { slug: "value_investor", displayName: "Value Investor", style: "Value" },
  { slug: "swing_trader", displayName: "Swing Trader", style: "Swing" },
  { slug: "mean_reversion_trader", displayName: "Mean Reversion Trader", style: "MeanRev" },
  { slug: "risk_manager", displayName: "Risk Manager", style: "Risk" },
  { slug: "devils_advocate", displayName: "Devil's Advocate", style: "Contrarian" },
  { slug: "cio", displayName: "CIO", style: "Meta" },
] as const;

export type PaperAgentSlug = (typeof PAPER_AGENT_SEEDS)[number]["slug"];
