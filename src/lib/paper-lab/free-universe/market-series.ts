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

/** The session's own row: the series columns plus what a fill needs. */
export type MarketSessionRow = MarketSeriesRow & {
  symbol: string;
  floor: string;
  type: string;
  ceilingPrice: number;
  floorPrice: number;
};

/**
 * @param rows oldest first; the last one is the session.
 * @returns the bars adjusted as of the session. Volume is scaled the other way,
 *          so price × volume of every bar is still the value that traded.
 */
export function rebaseToSession(rows: readonly MarketSeriesRow[]): Gate2BarInput[] {
  const session = rows.at(-1);
  if (!session) return [];
  const toSession = session.close / session.adClose;
  return rows.map((r, i) => {
    if (i === rows.length - 1) {
      return { date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.nmVolume };
    }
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
}

/** Feed prices carry three decimals; below this a difference is rounding. */
const ADJUSTMENT_STEP_TOLERANCE = 0.005;

/**
 * The factor by which the previous session's price was adjusted to be
 * comparable with the session's: 0.8 when the stock went ex-rights on the
 * session with a 20% adjustment. Null when there was none.
 *
 * A position held over such a session has its entry, stop and target in the
 * old price. Nothing here corrects them; the caller reports the symbol.
 */
export function adjustmentStepOnSession(rows: readonly MarketSeriesRow[]): number | null {
  if (rows.length < 2) return null;
  const session = rows.at(-1)!;
  const previous = rows.at(-2)!;
  const factor = (previous.adClose * (session.close / session.adClose)) / previous.close;
  return Math.abs(factor - 1) > ADJUSTMENT_STEP_TOLERANCE ? factor : null;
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
