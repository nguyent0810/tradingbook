/**
 * A position held over a corporate action (split, bonus shares, rights, cash
 * dividend) is brought onto the new price before the session is traded.
 *
 * On the ex-date the exchange lowers the price by a factor (0.8 for a 20%
 * adjustment). A position opened before that day has its entry, stop and target
 * in the old price: left alone, the stop is "hit" by the adjustment itself and
 * the position is sold for a loss that nobody had.
 *
 * So for a factor f:
 * - every price level of the position is multiplied by f (average entry, stop,
 *   target, trailing stop, high-water mark, risk per share, excursions);
 * - the quantity is divided by f, rounded down to a whole share;
 * - the fraction of a share left over is paid in cash at the ex-date reference
 *   price.
 * The position is worth the same before and after, to the dong.
 *
 * The books after a fraction was paid. That cash is money back out of the
 * position, so it comes off the cost of the shares that remain: cost before =
 * cost after + cash, exactly. The gain or loss on the fraction is therefore
 * not a trade of its own (a paper trade has a whole number of shares, and a
 * row per corporate action would count as a win or a loss in every trade
 * statistic); it is in the average entry of the remaining shares and is
 * realized, to the dong, by the sale that closes them. The position's open
 * risk (`riskAmountVnd`) is recomputed from the new entry, stop and quantity,
 * so the sum of the trades, the open risk and the cash agree.
 *
 * The exception: when that would put the entry at or below zero, or at or below
 * the rescaled stop. Then the entry is old entry × f, and the cash less the
 * cost of the fraction is added to the position's `fractionRealizedVnd`: a
 * realized result that is in no trade row. Cash received = sum of the trades'
 * results + cost + that field, to the dong, in both cases.
 *
 * One rule for every kind of action. The bar table gives the size of the
 * adjustment, not its kind, so a cash dividend is treated like bonus shares:
 * the holder gets shares worth the dividend instead of the cash. The value is
 * right; the form is not, and the share count of a position that went through
 * a cash dividend is not the count a real account would show.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { computeRiskAtStopVnd } from "@/lib/paper-lab/engine/units";

export type CorporateActionStep = {
  /** New price ÷ old price on the ex-date: 0.5 for a 2-for-1 split. */
  factor: number;
  /**
   * `adjusted_prices`: read from the stored adjusted series. `reference_price`:
   * the stored series has not been re-adjusted yet (the reload step has not
   * run), and the factor is the exchange's reference price of the session over
   * the previous close. HOSE and HNX only.
   */
  source: "adjusted_prices" | "reference_price";
  /** The previous close on the new basis, thousand VND: what a leftover fraction is paid at. */
  exPriceKvnd: number;
};

/** A factor outside this range is not an ordinary corporate action; nothing is applied and it is reported. */
export const CORPORATE_ACTION_FACTOR_MIN = 0.05;
export const CORPORATE_ACTION_FACTOR_MAX = 20;

export type HoldingLevels = {
  quantity: number;
  avgEntryKvnd: number;
  stopLossKvnd: number;
  takeProfitKvnd: number;
  trailingStopKvnd: number | null;
  highWaterMarkKvnd: number | null;
  initialRiskPerShareKvnd: number | null;
  maxFavorableExcursionKvnd: number;
  maxAdverseExcursionKvnd: number;
};

/** Six decimals of a thousand VND: finer than any price, coarse enough to drop float noise. */
const price = (v: number) => Math.round(v * 1e6) / 1e6;

export function adjustHolding(
  holding: HoldingLevels,
  step: Pick<CorporateActionStep, "factor" | "exPriceKvnd">
): { holding: HoldingLevels; cashVnd: number; riskAmountVnd: number; fractionRealizedVnd: number } {
  const f = step.factor;
  const exact = holding.quantity / f;
  // 1e-6 of a share: 1000 / 0.8 must be 1250, not 1249 and a fraction.
  const quantity = Math.floor(exact + 1e-6);
  const fraction = Math.max(0, exact - quantity);
  const scale = (v: number | null) => (v == null ? null : price(v * f));
  const cashVnd = Math.round(fraction * step.exPriceKvnd * 1000);
  // Cost before = cost after + cash. Not rounded when cash was paid: the sale
  // that closes the position has to come out to the dong.
  const stopLossKvnd = price(holding.stopLossKvnd * f);
  const scaledEntryKvnd = price(holding.avgEntryKvnd * f);
  const costBasisEntryKvnd =
    cashVnd > 0 && quantity > 0
      ? (holding.quantity * holding.avgEntryKvnd * 1000 - cashVnd) / (quantity * 1000)
      : scaledEntryKvnd;
  // The cash can be more than the remaining shares cost (few shares, a large
  // gain): taken off the cost it would leave an entry at or below zero, or at
  // or below the stop, and R multiples and open risk would mean nothing. Then
  // the entry is simply rescaled, and what the fraction earned over its own
  // cost is booked on the position instead (`fractionRealizedVnd`).
  const offCost = costBasisEntryKvnd > 0 && costBasisEntryKvnd > stopLossKvnd;
  const avgEntryKvnd = offCost ? costBasisEntryKvnd : scaledEntryKvnd;
  const fractionRealizedVnd = offCost
    ? 0
    : cashVnd - Math.round((holding.quantity * holding.avgEntryKvnd - quantity * scaledEntryKvnd) * 1000);
  return {
    fractionRealizedVnd,
    riskAmountVnd: quantity > 0 ? computeRiskAtStopVnd(avgEntryKvnd, stopLossKvnd, quantity) : 0,
    holding: {
      quantity,
      avgEntryKvnd,
      stopLossKvnd,
      takeProfitKvnd: price(holding.takeProfitKvnd * f),
      trailingStopKvnd: scale(holding.trailingStopKvnd),
      highWaterMarkKvnd: scale(holding.highWaterMarkKvnd),
      initialRiskPerShareKvnd: scale(holding.initialRiskPerShareKvnd),
      maxFavorableExcursionKvnd: price(holding.maxFavorableExcursionKvnd * f),
      maxAdverseExcursionKvnd: price(holding.maxAdverseExcursionKvnd * f),
    },
    cashVnd,
  };
}

export type AppliedCorporateAction = {
  agentSlug: string;
  symbol: string;
  positionId: string;
  factor: number;
  source: CorporateActionStep["source"];
  quantityBefore: number;
  quantityAfter: number;
  /** Paid for the fraction of a share the new quantity could not hold. */
  cashVnd: number;
  /**
   * The part of `cashVnd` that is a gain (or loss) booked on the position
   * itself, because it could not be taken off the cost of the remaining shares.
   * 0 in the ordinary case, where the whole of the cash came off the cost.
   */
  fractionRealizedVnd: number;
};

/** A held position whose price adjustment could not be put on it. */
export type NotAdjustedPosition = {
  agentSlug: string;
  symbol: string;
  positionId: string;
  portfolioId: string;
  /** Null when the adjustment itself could not be determined. */
  factor: number | null;
  /**
   * `adjustment_unknown`: whether the price was adjusted on the session cannot
   * be told from what is stored (the lookup's reason is in the session's
   * errors). The position may be in the old price, so it is treated like one
   * that is.
   */
  why: "factor_out_of_range" | "less_than_one_share" | "position_kept_changing" | "adjustment_unknown";
};

export type CorporateActionsResult = {
  applied: AppliedCorporateAction[];
  /**
   * Positions still in the OLD price on a session whose bar is in the new one.
   * The session must not trade them: their stop would be "hit" by the
   * adjustment itself. The caller skips every decision and every exit check on
   * them for the session (engine: `skipPositionIds`).
   */
  notAdjusted: NotAdjustedPosition[];
};

/** The position, as the step lookup needs it. */
export type HeldPosition = {
  id: string;
  symbol: string;
  portfolioId: string;
  openedAt: Date;
  corporateActionSession: Date | null;
};

/** No step, a step, or "there may be one and it cannot be told" (reported, nothing applied). */
export type StepLookup = CorporateActionStep | { issue: string } | null;
export type StepSource =
  | ReadonlyMap<string, CorporateActionStep>
  | ((position: HeldPosition) => Promise<StepLookup>);

class PositionChangedWhileAdjusting extends Error {}

/** Its own job name: the ops page and the job guards read the daily job's log rows by name. */
export const CORPORATE_ACTION_LOG_NAME = "paper-lab-corporate-action";

/**
 * What was already rescaled for the session by a run that did not finish it.
 * The resumed run passes those positions over, so without this its summary said
 * that nothing had been rescaled. The rows are written with the rescale itself.
 *
 * A row counts only while its position still carries the session: rows of a
 * simulation that was reset since are about positions that no longer exist.
 */
export async function loadAppliedCorporateActions(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<AppliedCorporateAction[]> {
  const rows = await prisma.systemLog.findMany({
    where: {
      jobName: CORPORATE_ACTION_LOG_NAME,
      contextJson: { path: ["session"], equals: sessionDate.toISOString().slice(0, 10) },
    },
    orderBy: { createdAt: "asc" },
    select: { contextJson: true },
  });
  const logged = rows.map((r) => (r.contextJson as unknown as { applied: AppliedCorporateAction }).applied);
  if (logged.length === 0) return [];
  const rescaled = await prisma.paperPosition.findMany({
    where: { id: { in: logged.map((a) => a.positionId) }, corporateActionSession: sessionDate },
    select: { id: true },
  });
  const ids = new Set(rescaled.map((p) => p.id));
  return logged.filter((a) => ids.has(a.positionId));
}

/**
 * Rescales every position held INTO the session that has a step on it. Called
 * before any agent decides and before stops are checked.
 *
 * Once per position per session: the session is written on the position in the
 * same transaction, so a resumed session does not apply the action again.
 *
 * Row order inside the transaction is the engine's: the portfolio first, the
 * position second (see PositionChanged in paper-trading-engine.ts). The
 * portfolio row is written even when no cash is due, so the order holds for
 * every adjustment.
 */
export async function applyCorporateActions(
  prisma: PrismaClient,
  sessionDate: Date,
  steps: StepSource,
  issues?: string[]
): Promise<CorporateActionsResult> {
  const result: CorporateActionsResult = { applied: [], notAdjusted: [] };
  if (typeof steps !== "function" && steps.size === 0) return result;
  const held = await prisma.paperPosition.findMany({
    // Opened on the session itself: bought at the new price already.
    where: {
      status: { in: ["OPEN", "PARTIAL"] },
      openedAt: { lt: sessionDate },
      ...(typeof steps === "function" ? {} : { symbol: { in: [...steps.keys()] } }),
    },
    include: { portfolio: { include: { agent: true } } },
  });

  for (const pos of held) {
    if (pos.corporateActionSession && pos.corporateActionSession.getTime() >= sessionDate.getTime()) continue;
    const who = `${pos.portfolio.agent.slug}: ${pos.symbol}`;
    const found: StepLookup = typeof steps === "function" ? await steps(pos) : (steps.get(pos.symbol) ?? null);
    if (!found) continue;
    if ("issue" in found) {
      issues?.push(`${who} ${found.issue}. The position is not traded this session`);
      result.notAdjusted.push({
        agentSlug: pos.portfolio.agent.slug,
        symbol: pos.symbol,
        positionId: pos.id,
        portfolioId: pos.portfolioId,
        factor: null,
        why: "adjustment_unknown",
      });
      continue;
    }
    const step = found;
    const left = (why: NotAdjustedPosition["why"]) =>
      result.notAdjusted.push({
        agentSlug: pos.portfolio.agent.slug,
        symbol: pos.symbol,
        positionId: pos.id,
        portfolioId: pos.portfolioId,
        factor: step.factor,
        why,
      });
    if (
      !Number.isFinite(step.factor) ||
      step.factor < CORPORATE_ACTION_FACTOR_MIN ||
      step.factor > CORPORATE_ACTION_FACTOR_MAX ||
      !(step.exPriceKvnd > 0)
    ) {
      issues?.push(`${who} price adjustment of factor ${step.factor} on the session was NOT applied to the position: outside what a corporate action does. The position is not traded this session`);
      left("factor_out_of_range");
      continue;
    }

    /** One attempt against the position as just read. Null: it is no longer what was read. */
    const attempt = async (current: HoldingLevels & { corporateActionSession: Date | null }) => {
      const next = adjustHolding(current, step);
      if (next.holding.quantity <= 0) return "less_than_one_share" as const;
      return prisma
        .$transaction(async (tx) => {
          await tx.paperPortfolio.update({
            where: { id: pos.portfolioId },
            data: { cashVnd: { increment: BigInt(next.cashVnd) } },
          });
          // Only the position that was read: an order that changed it meanwhile wins.
          const updated = await tx.paperPosition.updateMany({
            where: {
              id: pos.id,
              status: { in: ["OPEN", "PARTIAL"] },
              quantity: current.quantity,
              corporateActionSession: current.corporateActionSession,
            },
            data: {
              ...next.holding,
              riskAmountVnd: BigInt(next.riskAmountVnd),
              fractionRealizedVnd: { increment: BigInt(next.fractionRealizedVnd) },
              corporateActionSession: sessionDate,
            },
          });
          // Throwing takes the cash back with it.
          if (updated.count !== 1) throw new PositionChangedWhileAdjusting();
          const applied: AppliedCorporateAction = {
            agentSlug: pos.portfolio.agent.slug,
            symbol: pos.symbol,
            positionId: pos.id,
            factor: step.factor,
            source: step.source,
            quantityBefore: current.quantity,
            quantityAfter: next.holding.quantity,
            cashVnd: next.cashVnd,
            fractionRealizedVnd: next.fractionRealizedVnd,
          };
          await tx.systemLog.create({
            data: {
              jobName: CORPORATE_ACTION_LOG_NAME,
              level: "info",
              message: `${who}: ${current.quantity} shares became ${next.holding.quantity} (factor ${step.factor})`,
              contextJson: { session: sessionDate.toISOString().slice(0, 10), applied },
            },
          });
          return applied;
        })
        .catch((error: unknown) => {
          if (error instanceof PositionChangedWhileAdjusting) return null;
          throw error;
        });
    };

    let written = await attempt(pos);
    if (written === null) {
      // Read it again and try once more on what it is now.
      const again = await prisma.paperPosition.findFirst({ where: { id: pos.id } });
      if (!again || !["OPEN", "PARTIAL"].includes(again.status)) continue; // closed meanwhile: nothing to adjust
      if (again.corporateActionSession && again.corporateActionSession.getTime() >= sessionDate.getTime()) continue;
      written = await attempt(again);
    }
    if (written === "less_than_one_share") {
      issues?.push(`${who} price adjustment of factor ${step.factor} leaves less than one share; the position was left as it is and is not traded this session`);
      left("less_than_one_share");
      continue;
    }
    if (written === null) {
      issues?.push(`${who} price adjustment of factor ${step.factor} not written, the position changed twice while it was being adjusted; it is still in the old price and is not traded this session`);
      left("position_kept_changing");
      continue;
    }
    result.applied.push(written);
  }
  return result;
}
