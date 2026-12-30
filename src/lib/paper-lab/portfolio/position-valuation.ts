/**
 * What an open position is worth: the one place that says so.
 *
 * Ordinarily: the session's close × the quantity. Used by the portfolio state
 * (NAV), by the snapshot's holdings and, through the NAV, by the performance
 * row; the Arena page reads the same rule.
 *
 * The exception is a position a price adjustment could NOT be put on
 * (corporate-actions.ts, `notAdjusted`). It still has its old quantity and its
 * old cost, while the session's close is in the new price: close × quantity
 * would be `factor` times what the position is worth (half, after a 2-for-1
 * split), and the NAV would jump by the difference. Such a position is valued
 * by an ESTIMATE instead, and the estimate is named:
 *
 *   pre_adjustment_basis  close ÷ factor: the close put back on the price the
 *                         position is still in. Used when the factor is known
 *                         and is an ordinary one.
 *   carried_forward       the mark of the session before, unchanged. Used when
 *                         the factor is not known (`adjustment_unknown`) or is
 *                         outside what a corporate action does
 *                         (`factor_out_of_range`): a factor that was refused
 *                         for the position is not then trusted for its value.
 *
 * For how long: the lookup that finds the adjustment starts from the position's
 * own basis (the day it was opened, or its last adjustment) on every session,
 * so a position that stays unadjusted is reported, with its factor to date, on
 * every later session too, and is valued this way until it is adjusted or
 * closed. Nothing is stored on the position for it.
 *
 * Within the session too: the estimates are made once, right after the
 * adjustments, and the NAV an agent is shown, the NAV its orders are sized on
 * and the NAV that is written all come from them.
 *
 * The other exception, in either universe, is a position whose symbol has NO
 * BAR on the session (suspended, or missing from the import). There is no
 * close to value it at. It keeps the mark of the session before, also named
 * `carried_forward` (loadMarksWithoutClose). It used to go back to its entry
 * price, so the NAV lost the whole gain or loss for as long as the bar was
 * missing and got it back in one jump afterwards. The entry is used only for a
 * position that has never been in a snapshot.
 *
 * Every other position is at the session's close: no override, no estimate.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { unrealizedPnlVnd } from "@/lib/paper-lab/engine/order-validator";
import { computeNotionalVnd } from "@/lib/paper-lab/engine/units";

export type PositionValuation = "pre_adjustment_basis" | "carried_forward";

export type MarkOverride = { markKvnd: number; valuation: PositionValuation };
/** By position id. */
export type MarkOverrides = ReadonlyMap<string, MarkOverride>;

export type ValuedPosition = {
  markKvnd: number;
  /** Null: the ordinary mark (the close, or the entry when there is no close). */
  valuation: PositionValuation | null;
  notionalVnd: number;
  unrealizedPnlVnd: number;
};

/** The value of one open position. Pure. */
export function valuePosition(
  pos: { id: string; symbol: string; quantity: number; avgEntryKvnd: number },
  marks: ReadonlyMap<string, number>,
  overrides?: MarkOverrides
): ValuedPosition {
  const override = overrides?.get(pos.id);
  const markKvnd = override ? override.markKvnd : (marks.get(pos.symbol) ?? pos.avgEntryKvnd);
  return {
    markKvnd,
    valuation: override ? override.valuation : null,
    notionalVnd: computeNotionalVnd(markKvnd, pos.quantity),
    unrealizedPnlVnd: unrealizedPnlVnd(pos.avgEntryKvnd, markKvnd, pos.quantity),
  };
}

type NotAdjusted = { positionId: string; factor: number | null; why: string };

/** Reasons for which the reported factor is the real size of the adjustment. */
const FACTOR_IS_TRUSTED = new Set(["less_than_one_share", "position_kept_changing"]);

/**
 * The estimate for one unadjusted position. Pure.
 *
 * @param closeKvnd        the session's close (new price); undefined without a bar
 * @param previousMarkKvnd the position's mark on the session before; undefined when none is stored
 */
export function estimateUnadjustedMark(
  n: Pick<NotAdjusted, "factor" | "why">,
  closeKvnd: number | undefined,
  previousMarkKvnd: number | undefined,
  avgEntryKvnd: number
): MarkOverride {
  const f = n.factor;
  if (FACTOR_IS_TRUSTED.has(n.why) && f != null && Number.isFinite(f) && f > 0 && closeKvnd != null && closeKvnd > 0) {
    return { markKvnd: closeKvnd / f, valuation: "pre_adjustment_basis" };
  }
  // No earlier mark (the position has never been in a snapshot): its cost.
  return { markKvnd: previousMarkKvnd ?? avgEntryKvnd, valuation: "carried_forward" };
}

type Holding = { symbol?: unknown; markKVnd?: unknown; valuation?: unknown; positionId?: unknown };

const holdings = (holdingsJson: unknown): Holding[] =>
  Array.isArray(holdingsJson) ? (holdingsJson as Holding[]).filter((h) => h != null && typeof h === "object") : [];
const markOf = (h: Holding) => (typeof h.markKVnd === "number" && Number.isFinite(h.markKVnd) ? h.markKVnd : null);
const valuationOf = (h: Holding): PositionValuation | null =>
  h.valuation === "pre_adjustment_basis" || h.valuation === "carried_forward" ? h.valuation : null;

/**
 * The estimate a snapshot holds for THIS position, or null.
 *
 * By position id, never by symbol: an estimated position can be closed and
 * the portfolio can open a new one in the same symbol before the next
 * snapshot, and the new one is an ordinary position at the latest close. An
 * estimated holding carries its position's id for this (an ordinary holding
 * does not, and is never an estimate).
 */
export function snapshotEstimate(holdingsJson: unknown, positionId: string): MarkOverride | null {
  for (const entry of holdings(holdingsJson)) {
    if (entry.positionId !== positionId) continue;
    const markKvnd = markOf(entry);
    const valuation = valuationOf(entry);
    return markKvnd != null && valuation ? { markKvnd, valuation } : null;
  }
  return null;
}

/**
 * The mark a snapshot holds for a position, to carry forward: its own entry
 * when the snapshot names the position (it was an estimate there too), else
 * the symbol's ordinary entry. Null when the snapshot has neither.
 */
export function snapshotMark(holdingsJson: unknown, pos: { id: string; symbol: string }): number | null {
  const list = holdings(holdingsJson);
  const own = list.find((h) => h.positionId === pos.id);
  if (own) return markOf(own);
  const bySymbol = list.find((h) => h.symbol === pos.symbol && h.positionId === undefined);
  return bySymbol ? markOf(bySymbol) : null;
}

/** The holdings of a portfolio's newest snapshot before the session, each read once. */
function previousHoldings(prisma: PrismaClient, sessionDate: Date): (portfolioId: string) => Promise<unknown> {
  const read = new Map<string, unknown>();
  return async (portfolioId) => {
    if (!read.has(portfolioId)) {
      const snap = await prisma.portfolioSnapshot.findFirst({
        where: { portfolioId, sessionDate: { lt: sessionDate } },
        orderBy: { sessionDate: "desc" },
        select: { holdingsJson: true },
      });
      read.set(portfolioId, snap?.holdingsJson ?? null);
    }
    return read.get(portfolioId);
  };
}

/**
 * `estimates` plus one for every open position whose symbol has no close on
 * the session: the mark of the session before, unchanged. A position that
 * already has an estimate keeps it. Reads only.
 */
export async function loadMarksWithoutClose(
  prisma: PrismaClient,
  sessionDate: Date,
  closeMarks: ReadonlyMap<string, number>,
  estimates: MarkOverrides = new Map()
): Promise<Map<string, MarkOverride>> {
  const out = new Map(estimates);
  const open = await prisma.paperPosition.findMany({
    where: { status: { in: ["OPEN", "PARTIAL"] } },
    select: { id: true, symbol: true, portfolioId: true, avgEntryKvnd: true },
  });
  const holdingsBefore = previousHoldings(prisma, sessionDate);
  for (const pos of open) {
    if (closeMarks.has(pos.symbol) || out.has(pos.id)) continue;
    const before = snapshotMark(await holdingsBefore(pos.portfolioId), pos);
    out.set(pos.id, { markKvnd: before ?? pos.avgEntryKvnd, valuation: "carried_forward" });
  }
  return out;
}

/**
 * The estimates for a session's unadjusted positions. Reads only: the
 * positions, and for the ones to carry forward the newest snapshot of their
 * portfolio before the session. Empty in, empty out, nothing read.
 */
export async function loadUnadjustedMarks(
  prisma: PrismaClient,
  sessionDate: Date,
  notAdjusted: readonly NotAdjusted[],
  closeMarks: ReadonlyMap<string, number>
): Promise<Map<string, MarkOverride>> {
  const out = new Map<string, MarkOverride>();
  if (notAdjusted.length === 0) return out;
  const positions = await prisma.paperPosition.findMany({
    where: { id: { in: notAdjusted.map((n) => n.positionId) } },
    select: { id: true, symbol: true, portfolioId: true, avgEntryKvnd: true },
  });
  const byId = new Map(positions.map((p) => [p.id, p]));
  const holdingsBefore = previousHoldings(prisma, sessionDate);
  for (const n of notAdjusted) {
    const pos = byId.get(n.positionId);
    if (!pos) continue;
    const close = closeMarks.get(pos.symbol);
    let estimate = estimateUnadjustedMark(n, close, undefined, pos.avgEntryKvnd);
    if (estimate.valuation === "carried_forward") {
      const before = snapshotMark(await holdingsBefore(pos.portfolioId), pos);
      estimate = estimateUnadjustedMark(n, close, before ?? undefined, pos.avgEntryKvnd);
    }
    out.set(pos.id, estimate);
  }
  return out;
}
