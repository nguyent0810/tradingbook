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
 * One rule for every kind of action. The bar table gives the size of the
 * adjustment, not its kind, so a cash dividend is treated like bonus shares:
 * the holder gets shares worth the dividend instead of the cash. The value is
 * right; the form is not, and the share count of a position that went through
 * a cash dividend is not the count a real account would show.
 */
import type { PrismaClient } from "@/generated/prisma/client";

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
): { holding: HoldingLevels; cashVnd: number } {
  const f = step.factor;
  const exact = holding.quantity / f;
  // 1e-6 of a share: 1000 / 0.8 must be 1250, not 1249 and a fraction.
  const quantity = Math.floor(exact + 1e-6);
  const fraction = Math.max(0, exact - quantity);
  const scale = (v: number | null) => (v == null ? null : price(v * f));
  return {
    holding: {
      quantity,
      avgEntryKvnd: price(holding.avgEntryKvnd * f),
      stopLossKvnd: price(holding.stopLossKvnd * f),
      takeProfitKvnd: price(holding.takeProfitKvnd * f),
      trailingStopKvnd: scale(holding.trailingStopKvnd),
      highWaterMarkKvnd: scale(holding.highWaterMarkKvnd),
      initialRiskPerShareKvnd: scale(holding.initialRiskPerShareKvnd),
      maxFavorableExcursionKvnd: price(holding.maxFavorableExcursionKvnd * f),
      maxAdverseExcursionKvnd: price(holding.maxAdverseExcursionKvnd * f),
    },
    cashVnd: Math.round(fraction * step.exPriceKvnd * 1000),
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
};

/**
 * Rescales every position held INTO the session whose symbol has a step on it.
 * Called before any agent decides and before stops are checked.
 *
 * Once per position per session: the session is written on the position in the
 * same transaction, so a resumed session does not apply the action again.
 */
export async function applyCorporateActions(
  prisma: PrismaClient,
  sessionDate: Date,
  steps: ReadonlyMap<string, CorporateActionStep>,
  issues?: string[]
): Promise<AppliedCorporateAction[]> {
  if (steps.size === 0) return [];
  const held = await prisma.paperPosition.findMany({
    // Opened on the session itself: bought at the new price already.
    where: { status: { in: ["OPEN", "PARTIAL"] }, openedAt: { lt: sessionDate }, symbol: { in: [...steps.keys()] } },
    include: { portfolio: { include: { agent: true } } },
  });

  const applied: AppliedCorporateAction[] = [];
  for (const pos of held) {
    const step = steps.get(pos.symbol);
    if (!step) continue;
    if (pos.corporateActionSession && pos.corporateActionSession.getTime() >= sessionDate.getTime()) continue;
    const who = `${pos.portfolio.agent.slug}: ${pos.symbol}`;
    if (
      !Number.isFinite(step.factor) ||
      step.factor < CORPORATE_ACTION_FACTOR_MIN ||
      step.factor > CORPORATE_ACTION_FACTOR_MAX ||
      !(step.exPriceKvnd > 0)
    ) {
      issues?.push(`${who} price adjustment of factor ${step.factor} on the session was NOT applied to the position: outside what a corporate action does`);
      continue;
    }
    const next = adjustHolding(pos, step);
    if (next.holding.quantity <= 0) {
      issues?.push(`${who} price adjustment of factor ${step.factor} leaves less than one share; the position was left as it is`);
      continue;
    }
    const written = await prisma.$transaction(async (tx) => {
      // Only the position that was read: an order that changed it meanwhile wins.
      const updated = await tx.paperPosition.updateMany({
        where: {
          id: pos.id,
          status: { in: ["OPEN", "PARTIAL"] },
          quantity: pos.quantity,
          corporateActionSession: pos.corporateActionSession,
        },
        data: { ...next.holding, corporateActionSession: sessionDate },
      });
      if (updated.count !== 1) return false;
      if (next.cashVnd > 0) {
        await tx.paperPortfolio.update({
          where: { id: pos.portfolioId },
          data: { cashVnd: { increment: BigInt(next.cashVnd) } },
        });
      }
      return true;
    });
    if (!written) {
      issues?.push(`${who} price adjustment of factor ${step.factor} not written, the position changed while it was being adjusted`);
      continue;
    }
    applied.push({
      agentSlug: pos.portfolio.agent.slug,
      symbol: pos.symbol,
      positionId: pos.id,
      factor: step.factor,
      source: step.source,
      quantityBefore: pos.quantity,
      quantityAfter: next.holding.quantity,
      cashVnd: next.cashVnd,
    });
  }
  return applied;
}
