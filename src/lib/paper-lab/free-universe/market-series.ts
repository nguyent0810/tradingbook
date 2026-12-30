/**
 * A symbol's price history as Paper Lab reads it from market_daily_bars.
 *
 * The table holds two prices per row: what traded, and the back-adjusted price
 * as of the day the row was last read from the feed. Neither can be used as is
 * for a session in the past:
 * - raw prices jump at every split or dividend, and an average over a jump is
 *   meaningless;
 * - the stored adjusted prices may already contain a corporate action that
 *   happened AFTER the session, so the session's own "adjusted close" is no
 *   longer the price anyone saw that day.
 *
 * So the adjusted series is rescaled until the session's bar is back at its raw
 * price. The result is the history adjusted as of the session: continuous, with
 * the last bar equal to what traded, and unchanged by anything that happened
 * later. Indicators are computed on it; fills use the raw row.
 */
import type { Gate2BarInput } from "@/lib/scanner/gate2/types";
import type { CorporateActionStep } from "@/lib/paper-lab/engine/corporate-actions";
import type { SessionBar } from "@/lib/paper-lab/engine/fill-constraints";

/** One row of market_daily_bars, the columns Paper Lab reads. Prices in thousands of VND. */
export type MarketSeriesRow = {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  adOpen: number;
  adHigh: number;
  adLow: number;
  adClose: number;
  nmVolume: number;
};

/**
 * A row before the session. Its raw open, high and low are not read from the
 * database: the indicators use the adjusted ones, and only the raw close is
 * needed beside them (for the volume and for an adjustment on the session).
 */
export type MarketHistoryRow = Omit<MarketSeriesRow, "open" | "high" | "low">;

/** The session's own row: the series columns plus what a fill needs. */
export type MarketSessionRow = MarketSeriesRow & {
  symbol: string;
  floor: string;
  type: string;
  ceilingPrice: number;
  floorPrice: number;
  /** The exchange's reference price of the session. */
  basicPrice: number;
};

/**
 * @param history the rows before the session, oldest first.
 * @param pendingFactor an adjustment made on the session that the stored
 *          adjusted prices of the EARLIER rows do not contain yet (see
 *          corporateActionOnSession, source `reference_price`). Default 1.
 * @returns the bars adjusted as of the session. Volume is scaled the other way,
 *          so price × volume of every bar is still the value that traded.
 */
export function rebaseToSession(
  history: readonly MarketHistoryRow[],
  session: MarketSeriesRow,
  pendingFactor = 1
): Gate2BarInput[] {
  const toSession = (session.close / session.adClose) * pendingFactor;
  const earlier = history.map((r) => {
    const priceFactor = (r.adClose * toSession) / r.close;
    return {
      date: r.date,
      open: r.adOpen * toSession,
      high: r.adHigh * toSession,
      low: r.adLow * toSession,
      close: r.adClose * toSession,
      volume: priceFactor > 0 ? r.nmVolume / priceFactor : r.nmVolume,
    };
  });
  const { date, open, high, low, close, nmVolume } = session;
  return [...earlier, { date, open, high, low, close, volume: nmVolume }];
}

/** Feed prices carry three decimals; below this a difference is rounding. */
export const ADJUSTMENT_STEP_TOLERANCE = 0.005;

/**
 * The factor by which the previous session's price was adjusted to be
 * comparable with the session's: 0.8 when the stock went ex-rights on the
 * session with a 20% adjustment. Null when there was none.
 *
 * A position held over such a session has its entry, stop and target in the
 * old price: see corporateActionOnSession and engine/corporate-actions.ts.
 */
export function adjustmentStepOnSession(rows: readonly Pick<MarketSeriesRow, "close" | "adClose">[]): number | null {
  if (rows.length < 2) return null;
  const session = rows.at(-1)!;
  const previous = rows.at(-2)!;
  const factor = (previous.adClose * (session.close / session.adClose)) / previous.close;
  return Math.abs(factor - 1) > ADJUSTMENT_STEP_TOLERANCE ? factor : null;
}

/** Floors whose reference price is the previous close (UPCOM's is an average price). */
export const REFERENCE_IS_PREVIOUS_CLOSE: ReadonlySet<string> = new Set(["HOSE", "HNX"]);

/**
 * The price adjustment made on the session, if any, for the indicators of the
 * session. (A held position is not adjusted from this: see held-adjustments.ts.)
 *
 * Normally it is read from the stored adjusted prices. Those are re-adjusted by
 * the import's reload step; on the evening of an ex-date that step may not have
 * run for the symbol (it failed, or ran out of time). The earlier rows are then
 * still on the old basis and show no adjustment at all, while the session's
 * prices are on the new one. For HOSE and HNX the exchange's own reference
 * price of the session says so: it is the previous close, except on an ex-date,
 * where it is the previous close adjusted. That ratio is then used instead,
 * but only when the last stored row IS the session before this one: against an
 * older close the ratio is ordinary price movement, and using it would invent
 * an adjustment.
 *
 * @param previousSession the trading session before this one (VNINDEX).
 */
export function corporateActionOnSession(
  history: readonly MarketHistoryRow[],
  session: MarketSessionRow,
  previousSession: Date | null
): CorporateActionStep | null {
  const previous = history.at(-1);
  if (!previous || !(previous.close > 0)) return null;
  const fromAdjusted = adjustmentStepOnSession([previous, session]);
  if (fromAdjusted != null) {
    return { factor: fromAdjusted, source: "adjusted_prices", exPriceKvnd: previous.close * fromAdjusted };
  }
  if (!REFERENCE_IS_PREVIOUS_CLOSE.has(session.floor) || !(session.basicPrice > 0)) return null;
  if (previousSession == null || previous.date.getTime() !== previousSession.getTime()) return null;
  const fromReference = session.basicPrice / previous.close;
  return Math.abs(fromReference - 1) > ADJUSTMENT_STEP_TOLERANCE
    ? { factor: fromReference, source: "reference_price", exPriceKvnd: session.basicPrice }
    : null;
}

/** The session's bar as the engine fills against it: raw prices, real limits, matched volume. */
export function toSessionBar(row: MarketSessionRow): SessionBar {
  return {
    // A row with no order-matched trade has no opening price to fill at.
    open: row.open > 0 ? row.open : null,
    low: row.low,
    high: row.high,
    close: row.close,
    ceilingKvnd: row.ceilingPrice,
    floorKvnd: row.floorPrice,
    matchedVolume: row.nmVolume,
  };
}
