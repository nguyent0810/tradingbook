/**
 * The price adjustment a HELD position has not been through yet.
 *
 * It is not read from two neighbouring bars. A symbol with no bar on its
 * ex-date (suspended that day, or the session's rows arrived without it) would
 * show nothing on that day and nothing on the next, and the position would stay
 * in the old price for good. Instead every position carries the session whose
 * price it is in (`corporateActionSession`, or the session it was opened on),
 * and the factor is the change, between THAT session's row and the current
 * one, of the stored ratio adjusted close ÷ close. Whatever happened in
 * between, on whichever day, is in that ratio, once.
 *
 * The database is passed in as three reads.
 */
import type { HeldPosition, StepLookup } from "@/lib/paper-lab/engine/corporate-actions";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  ADJUSTMENT_STEP_TOLERANCE,
  REFERENCE_IS_PREVIOUS_CLOSE,
  type MarketSessionRow,
} from "@/lib/paper-lab/free-universe/market-series";

export type PriceRow = { date: Date; close: number; adClose: number };

export type HeldAdjustmentDeps = {
  /** The symbol's row on the session; null when it has none. */
  sessionRow: (symbol: string) => MarketSessionRow | null;
  /** The symbol's first row on or after `from` and before the session. */
  basisRow: (symbol: string, from: Date) => Promise<PriceRow | null>;
  /** The symbol's last row before the session. */
  previousRow: (symbol: string) => Promise<PriceRow | null>;
  /** The trading session before this one (VNINDEX); null when not known. */
  previousSession: Date | null;
};

const day = (d: Date) => d.toISOString().slice(0, 10);
const differs = (factor: number) => Math.abs(factor - 1) > ADJUSTMENT_STEP_TOLERANCE;

export function heldAdjustmentLookup(deps: HeldAdjustmentDeps): (position: HeldPosition) => Promise<StepLookup> {
  return async (position) => {
    const session = deps.sessionRow(position.symbol);
    // No bar on the session: nothing is traded or checked on it, and the
    // position keeps its basis, so the next session with a bar sees the whole change.
    if (!session || !(session.close > 0) || !(session.adClose > 0)) return null;

    const from = position.corporateActionSession ?? position.openedAt;
    const [basis, previous] = await Promise.all([
      deps.basisRow(position.symbol, from),
      deps.previousRow(position.symbol),
    ]);

    if (basis && basis.close > 0 && basis.adClose > 0) {
      const factor = basis.adClose / basis.close / (session.adClose / session.close);
      if (differs(factor)) {
        return {
          factor,
          source: "adjusted_prices",
          // The last close before the session, in the session's price.
          exPriceKvnd:
            previous && previous.adClose > 0
              ? (previous.adClose * session.close) / session.adClose
              : basis.close * factor,
        };
      }
    }

    // The stored adjusted prices show nothing. On the evening of an ex-date the
    // reload may not have run yet; the exchange's reference price then says so,
    // but only against the close of the session right before this one.
    if (!REFERENCE_IS_PREVIOUS_CLOSE.has(session.floor) || !(session.basicPrice > 0)) return null;
    if (!previous || !(previous.close > 0)) {
      return {
        issue: `has no stored bar before ${day(session.date)}: whether its price was adjusted on the session cannot be told, nothing was applied`,
      };
    }
    const fromReference = session.basicPrice / previous.close;
    if (!differs(fromReference)) return null;
    const isPriorSession = deps.previousSession != null && previous.date.getTime() === deps.previousSession.getTime();
    if (!isPriorSession) {
      // A reference price is the close of the session before. Against an older
      // close the ratio is ordinary price movement, not an adjustment.
      return {
        issue:
          `reference price ${session.basicPrice} differs from its last stored close ${previous.close} of ${day(previous.date)}, ` +
          `which is not the session before ${day(session.date)}: no adjustment was inferred from it`,
      };
    }
    return { factor: fromReference, source: "reference_price", exPriceKvnd: session.basicPrice };
  };
}

/** The three reads, on market_daily_bars. */
export function heldAdjustmentReads(
  prisma: PrismaClient,
  sessionDate: Date
): Pick<HeldAdjustmentDeps, "basisRow" | "previousRow"> {
  const select = { date: true, close: true, adClose: true } as const;
  return {
    basisRow: (symbol, from) =>
      prisma.marketDailyBar.findFirst({
        where: { symbol, date: { gte: from, lt: sessionDate } },
        orderBy: { date: "asc" },
        select,
      }),
    previousRow: (symbol) =>
      prisma.marketDailyBar.findFirst({
        where: { symbol, date: { lt: sessionDate } },
        orderBy: { date: "desc" },
        select,
      }),
  };
}
