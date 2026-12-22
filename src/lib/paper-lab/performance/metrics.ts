import type { PrismaClient } from "@/generated/prisma/client";
import { PAPER_INITIAL_CAPITAL_VND } from "@/lib/paper-lab/constants";

export type AgentPerformanceMetrics = {
  agentId: string;
  navVnd: number;
  totalReturnPct: number;
  realizedPnlVnd: number;
  unrealizedPnlVnd: number;
  winRate: number;
  maxDrawdownPct: number;
  sharpeLike: number;
  tradeCount: number;
  openPositions: number;
  profitFactor: number;
  avgWinR: number;
  avgLossR: number;
};

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const var_ = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(var_);
}

/** Sessions of NAV history that drawdown and the Sharpe-like ratio are computed over. */
export const PERFORMANCE_SNAPSHOT_WINDOW = 90;

/**
 * The agent's NAV snapshots for the `PERFORMANCE_SNAPSHOT_WINDOW` sessions ending
 * at `sessionDate`, oldest first.
 *
 * Taken from the newest end and then reversed. `sessionDate asc` + `take`
 * returned the FIRST 90 snapshots ever written, so once a portfolio had more
 * than 90 the drawdown and Sharpe-like figures stopped moving. Snapshots after
 * `sessionDate` are left out so a session processed late is not measured with
 * later data.
 */
export async function loadPerformanceSnapshots(
  prisma: PrismaClient,
  agentId: string,
  sessionDate: Date
) {
  const newestFirst = await prisma.portfolioSnapshot.findMany({
    where: { portfolio: { agentId }, sessionDate: { lte: sessionDate } },
    orderBy: { sessionDate: "desc" },
    take: PERFORMANCE_SNAPSHOT_WINDOW,
  });
  return newestFirst.reverse();
}

/**
 * Realized = what the trades realized + what was realized without a trade.
 * Unrealized is the rest of the NAV's change, so the two always add up to it.
 */
export function splitPnl(p: {
  tradesRealizedVnd: number;
  fractionRealizedVnd: number;
  navVnd: number;
  initialCapitalVnd: number;
}): { realizedPnlVnd: number; unrealizedPnlVnd: number } {
  const realizedPnlVnd = p.tradesRealizedVnd + p.fractionRealizedVnd;
  return { realizedPnlVnd, unrealizedPnlVnd: p.navVnd - p.initialCapitalVnd - realizedPnlVnd };
}

export async function computeAgentPerformance(
  prisma: PrismaClient,
  agentId: string,
  sessionDate: Date,
  navVnd: number,
  initialCapitalVnd: number = PAPER_INITIAL_CAPITAL_VND
): Promise<AgentPerformanceMetrics> {
  const portfolio = await prisma.paperPortfolio.findUnique({
    where: { agentId },
    include: {
      positions: { where: { status: { in: ["OPEN", "PARTIAL"] } } },
    },
  });

  const closedTrades = await prisma.paperTrade.findMany({
    where: { position: { portfolio: { agentId } } },
  });

  const wins = closedTrades.filter((t) => Number(t.realizedPnlVnd) > 0);
  const losses = closedTrades.filter((t) => Number(t.realizedPnlVnd) < 0);
  const winRate = closedTrades.length > 0 ? wins.length / closedTrades.length : 0;

  const grossWin = wins.reduce((s, t) => s + Number(t.realizedPnlVnd), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + Number(t.realizedPnlVnd), 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;

  const snapshots = await loadPerformanceSnapshots(prisma, agentId, sessionDate);

  let peak = initialCapitalVnd;
  let maxDd = 0;
  const dailyReturns: number[] = [];

  for (let i = 0; i < snapshots.length; i++) {
    const nav = Number(snapshots[i]!.navVnd);
    if (nav > peak) peak = nav;
    const dd = peak > 0 ? ((peak - nav) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    if (i > 0) {
      const prev = Number(snapshots[i - 1]!.navVnd);
      if (prev > 0) dailyReturns.push((nav - prev) / prev);
    }
  }

  const meanRet = dailyReturns.length ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length : 0;
  const vol = stdDev(dailyReturns);
  const sharpeLike = vol > 0 ? (meanRet / vol) * Math.sqrt(252) : 0;

  // Money realized on a position without a trade: the part of a fraction's cash
  // that could not be taken off the cost (corporate-actions.ts). It is in the
  // cash, so it is in the NAV; left out here it would be missing from the
  // realized figure and counted as unrealized, also after the position closed.
  // It is not a trade: the count, the win rate, the profit factor and the R
  // figures are of trades only.
  const withFraction = await prisma.paperPosition.findMany({
    where: { portfolio: { agentId }, fractionRealizedVnd: { not: 0 } },
    select: { fractionRealizedVnd: true },
  });
  const fractionRealizedVnd = withFraction.reduce((s, p) => s + Number(p.fractionRealizedVnd), 0);

  const { realizedPnlVnd, unrealizedPnlVnd } = splitPnl({
    tradesRealizedVnd: closedTrades.reduce((s, t) => s + Number(t.realizedPnlVnd), 0),
    fractionRealizedVnd,
    navVnd,
    initialCapitalVnd,
  });

  return {
    agentId,
    navVnd,
    totalReturnPct: ((navVnd - initialCapitalVnd) / initialCapitalVnd) * 100,
    realizedPnlVnd,
    unrealizedPnlVnd,
    winRate,
    maxDrawdownPct: maxDd,
    sharpeLike,
    tradeCount: closedTrades.length,
    openPositions: portfolio?.positions.length ?? 0,
    profitFactor,
    avgWinR:
      wins.length > 0
        ? wins.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / wins.length
        : 0,
    avgLossR:
      losses.length > 0
        ? losses.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / losses.length
        : 0,
  };
}

export async function persistAgentPerformanceDaily(
  prisma: PrismaClient,
  agentId: string,
  sessionDate: Date,
  metrics: AgentPerformanceMetrics
): Promise<void> {
  await prisma.agentPerformanceDaily.upsert({
    where: { agentId_sessionDate: { agentId, sessionDate } },
    create: {
      agentId,
      sessionDate,
      navVnd: BigInt(Math.round(metrics.navVnd)),
      totalReturnPct: metrics.totalReturnPct,
      realizedPnlVnd: BigInt(Math.round(metrics.realizedPnlVnd)),
      unrealizedPnlVnd: BigInt(Math.round(metrics.unrealizedPnlVnd)),
      winRate: metrics.winRate,
      maxDrawdownPct: metrics.maxDrawdownPct,
      sharpeLike: metrics.sharpeLike,
      tradeCount: metrics.tradeCount,
      openPositions: metrics.openPositions,
      metricsJson: {
        profitFactor: metrics.profitFactor,
        avgWinR: metrics.avgWinR,
        avgLossR: metrics.avgLossR,
      },
    },
    update: {
      navVnd: BigInt(Math.round(metrics.navVnd)),
      totalReturnPct: metrics.totalReturnPct,
      realizedPnlVnd: BigInt(Math.round(metrics.realizedPnlVnd)),
      unrealizedPnlVnd: BigInt(Math.round(metrics.unrealizedPnlVnd)),
      winRate: metrics.winRate,
      maxDrawdownPct: metrics.maxDrawdownPct,
      sharpeLike: metrics.sharpeLike,
      tradeCount: metrics.tradeCount,
      openPositions: metrics.openPositions,
      metricsJson: {
        profitFactor: metrics.profitFactor,
        avgWinR: metrics.avgWinR,
        avgLossR: metrics.avgLossR,
      },
    },
  });
}

function normalize(values: number[]): number[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return values.map(() => 0.5);
  return values.map((v) => (v - min) / (max - min));
}

export function compositeRankingScore(metrics: AgentPerformanceMetrics): number {
  const tradePenalty = Math.min(metrics.tradeCount, 30) / 30;
  return (
    0.25 * Math.max(0, metrics.totalReturnPct / 20) +
    0.2 * Math.max(0, metrics.sharpeLike / 2) +
    0.15 * Math.min(metrics.profitFactor, 3) / 3 +
    0.15 * metrics.winRate +
    0.1 * Math.max(0, 1 - metrics.maxDrawdownPct / 20) +
    0.1 * 0.5 +
    0.05 * tradePenalty
  );
}

export async function computeAndPersistRankings(
  prisma: PrismaClient,
  sessionDate: Date,
  metricsList: AgentPerformanceMetrics[]
): Promise<void> {
  const strategyAgents = metricsList.filter((m) => m.agentId !== undefined);
  const scores = strategyAgents.map((m) => ({
    agentId: m.agentId,
    score: compositeRankingScore(m),
    metrics: m,
  }));
  scores.sort((a, b) => b.score - a.score);

  const prev = await prisma.agentRanking.findMany({
    where: {
      sessionDate: {
        lt: sessionDate,
      },
    },
    orderBy: { sessionDate: "desc" },
    take: strategyAgents.length * 2,
  });
  const prevRankByAgent = new Map<string, number>();
  for (const r of prev) {
    if (!prevRankByAgent.has(r.agentId)) prevRankByAgent.set(r.agentId, r.rank);
  }

  for (let i = 0; i < scores.length; i++) {
    const { agentId, score, metrics } = scores[i]!;
    const rank = i + 1;
    const prevRank = prevRankByAgent.get(agentId);
    const rankChange = prevRank != null ? prevRank - rank : 0;

    await prisma.agentRanking.upsert({
      where: { sessionDate_agentId: { sessionDate, agentId } },
      create: {
        sessionDate,
        agentId,
        rank,
        rankChange,
        compositeScore: score * 100,
        scoreBreakdown: {
          totalReturnPct: metrics.totalReturnPct,
          sharpeLike: metrics.sharpeLike,
          winRate: metrics.winRate,
        },
      },
      update: {
        rank,
        rankChange,
        compositeScore: score * 100,
        scoreBreakdown: {
          totalReturnPct: metrics.totalReturnPct,
          sharpeLike: metrics.sharpeLike,
          winRate: metrics.winRate,
        },
      },
    });
  }
}
