import type { PrismaClient } from "@/generated/prisma/client";
import { type MarkOverrides, valuePosition } from "@/lib/paper-lab/portfolio/position-valuation";

export type PortfolioState = {
  portfolioId: string;
  agentId: string;
  cashVnd: number;
  navVnd: number;
  investedVnd: number;
  exposurePct: number;
  openPositionCount: number;
  sectorExposure: Record<string, number>;
  openRiskVnd: number;
  buyingPowerVnd: number;
};

/**
 * @param overrides estimates for positions a price adjustment could not be put
 *   on (position-valuation.ts). Left out, every position is at its close.
 */
export async function computePortfolioState(
  prisma: PrismaClient,
  portfolioId: string,
  marks: Map<string, number>,
  overrides?: MarkOverrides
): Promise<PortfolioState> {
  const portfolio = await prisma.paperPortfolio.findUniqueOrThrow({
    where: { id: portfolioId },
    include: {
      agent: true,
      positions: { where: { status: { in: ["OPEN", "PARTIAL"] } } },
    },
  });

  let investedVnd = 0;
  let openRiskVnd = 0;
  const sectorExposure: Record<string, number> = { UNKNOWN: 0 };

  for (const pos of portfolio.positions) {
    const notional = valuePosition(pos, marks, overrides).notionalVnd;
    investedVnd += notional;
    openRiskVnd += Number(pos.riskAmountVnd);
    sectorExposure.UNKNOWN = (sectorExposure.UNKNOWN ?? 0) + notional;
  }

  const cashVnd = Number(portfolio.cashVnd);
  const navVnd = cashVnd + investedVnd;
  const exposurePct = navVnd > 0 ? (investedVnd / navVnd) * 100 : 0;

  const sectorPct: Record<string, number> = {};
  for (const [k, v] of Object.entries(sectorExposure)) {
    sectorPct[k] = navVnd > 0 ? (v / navVnd) * 100 : 0;
  }

  return {
    portfolioId,
    agentId: portfolio.agentId,
    cashVnd,
    navVnd,
    investedVnd,
    exposurePct,
    openPositionCount: portfolio.positions.length,
    sectorExposure: sectorPct,
    openRiskVnd,
    buyingPowerVnd: Math.floor(cashVnd * 0.99),
  };
}

export async function snapshotAllPortfolios(
  prisma: PrismaClient,
  sessionDate: Date,
  marks: Map<string, number>,
  overrides?: MarkOverrides
): Promise<void> {
  const portfolios = await prisma.paperPortfolio.findMany({ where: { status: "ACTIVE" } });

  for (const p of portfolios) {
    const state = await computePortfolioState(prisma, p.id, marks, overrides);
    const positions = await prisma.paperPosition.findMany({
      where: { portfolioId: p.id, status: { in: ["OPEN", "PARTIAL"] } },
    });

    const holdings = positions.map((pos) => {
      const valued = valuePosition(pos, marks, overrides);
      return {
        symbol: pos.symbol,
        quantity: pos.quantity,
        markKVnd: valued.markKvnd,
        unrealizedPnlVnd: valued.unrealizedPnlVnd,
        // Only on an estimate: an ordinary holding is written as it always was.
        // The position's id goes with it, so the estimate is never read for
        // another position in the same symbol.
        ...(valued.valuation ? { valuation: valued.valuation, positionId: pos.id } : {}),
      };
    });

    await prisma.portfolioSnapshot.upsert({
      where: {
        portfolioId_sessionDate: { portfolioId: p.id, sessionDate },
      },
      create: {
        portfolioId: p.id,
        sessionDate,
        navVnd: BigInt(state.navVnd),
        cashVnd: BigInt(state.cashVnd),
        exposurePct: state.exposurePct,
        holdingsJson: holdings,
        sectorExposureJson: state.sectorExposure,
      },
      update: {
        navVnd: BigInt(state.navVnd),
        cashVnd: BigInt(state.cashVnd),
        exposurePct: state.exposurePct,
        holdingsJson: holdings,
        sectorExposureJson: state.sectorExposure,
      },
    });
  }
}
