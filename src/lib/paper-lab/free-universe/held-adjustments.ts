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
 *
 * Two things are multiplied: what the stored adjusted prices show since the
 * position's basis, and a step on the session itself that they do not show yet
 * (read from the exchange's reference price). Either can be absent.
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

    // 1. What the stored adjusted prices say happened since the position's basis.
    // Kept as it is, however small: whether it counts is decided on the
    // COMBINED factor below. Dropped here for being under the tolerance and
    // then stamped over by a step from the reference price, a small stored
    // change (0.996) would be lost for good.
    const stored =
      basis && basis.close > 0 && basis.adClose > 0 ? basis.adClose / basis.close / (session.adClose / session.close) : 1;

    // 2. What they may not say yet. On the evening of an ex-date the reload may
    // not have run: the stored ratio then does not move between the previous
    // row and the session's, while the exchange's reference price is already
    // below the previous close. That step is ON TOP of whatever (1) found: a
    // position that had missed an older adjustment and meets a new ex-date on
    // the same session needs both, or the new one is stamped away for good.
    let today = 1;
    if (REFERENCE_IS_PREVIOUS_CLOSE.has(session.floor) && session.basicPrice > 0) {
      if (!previous || !(previous.close > 0)) {
        return {
          issue: `has no stored bar before ${day(session.date)}: whether its price was adjusted on the session cannot be told, nothing was applied`,
        };
      }
      const storedStepToday =
        previous.adClose > 0 ? previous.adClose / previous.close / (session.adClose / session.close) : 1;
      // The stored series already shows a step on this session: it is in (1).
      if (!differs(storedStepToday)) {
        const fromReference = session.basicPrice / previous.close;
        if (differs(fromReference)) {
          const isPriorSession =
            deps.previousSession != null && previous.date.getTime() === deps.previousSession.getTime();
          if (!isPriorSession) {
            // A reference price is the close of the session before. Against an older
            // close the ratio is ordinary price movement, not an adjustment.
            return {
              issue:
                `reference price ${session.basicPrice} differs from its last stored close ${previous.close} of ${day(previous.date)}, ` +
                `which is not the session before ${day(session.date)}: no adjustment was inferred from it`,
            };
          }
          today = fromReference;
        }
      }
    }

    // The tolerance is for the factor that would be applied, the two together.
    const factor = stored * today;
    if (!differs(factor)) return null;
    if (today !== 1) {
      return { factor, source: "reference_price", exPriceKvnd: session.basicPrice };
    }
    return {
      factor: stored,
      source: "adjusted_prices",
      // The last close before the session, in the session's price.
      exPriceKvnd:
        previous && previous.adClose > 0
          ? (previous.adClose * session.close) / session.adClose
          : (basis as PriceRow).close * stored,
    };
  };
}

/**
 * The reads, on market_daily_bars: ONE query for every held symbol, made on the
 * first lookup and shared by all positions of all agents (two agents holding
 * the same stock do not read it twice). It covers the rows from
 * PREVIOUS_ROW_REACH_DAYS before the oldest basis among the open positions, up
 * to the session.
 *
 * Why before the oldest basis: the row right before the session must be in the
 * read too, and it can be older than every basis. A position opened on Monday
 * in a stock with no bar on Monday has Friday's row as its previous one; read
 * from Monday on, that row would be missing and the lookup would answer
 * "cannot be told" for a stock nothing happened to.
 */
export const PREVIOUS_ROW_REACH_DAYS = 30;

/** See above. */
export function heldAdjustmentReads(
  prisma: PrismaClient,
  sessionDate: Date
): Pick<HeldAdjustmentDeps, "basisRow" | "previousRow"> {
  let loading: Promise<Map<string, PriceRow[]>> | null = null;
  const rows = () =>
    (loading ??= (async () => {
      const bySymbol = new Map<string, PriceRow[]>();
      const held = await prisma.paperPosition.findMany({
        where: { status: { in: ["OPEN", "PARTIAL"] }, openedAt: { lt: sessionDate } },
        select: { symbol: true, openedAt: true, corporateActionSession: true },
      });
      if (held.length === 0) return bySymbol;
      const oldest = Math.min(...held.map((p) => (p.corporateActionSession ?? p.openedAt).getTime()));
      const bars = await prisma.marketDailyBar.findMany({
        where: {
          symbol: { in: [...new Set(held.map((p) => p.symbol))] },
          date: { gte: new Date(oldest - PREVIOUS_ROW_REACH_DAYS * 86_400_000), lt: sessionDate },
        },
        orderBy: { date: "asc" },
        select: { symbol: true, date: true, close: true, adClose: true },
      });
      for (const { symbol, ...row } of bars) {
        const list = bySymbol.get(symbol);
        if (list) list.push(row);
        else bySymbol.set(symbol, [row]);
      }
      return bySymbol;
    })());
  return {
    basisRow: async (symbol, from) =>
      (await rows()).get(symbol)?.find((r) => r.date.getTime() >= from.getTime()) ?? null,
    previousRow: async (symbol) => (await rows()).get(symbol)?.at(-1) ?? null,
  };
}
