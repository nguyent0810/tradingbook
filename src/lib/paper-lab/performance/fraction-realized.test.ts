import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { computeAgentPerformance } from "@/lib/paper-lab/performance/metrics";

/**
 * A corporate action can realize money on a position without a trade
 * (paper_positions.fraction_realized_vnd). The metrics have to count it as
 * realized, in cash terms only.
 */
function db(p: {
  trades: { realizedPnlVnd: bigint; rMultiple: number | null }[];
  positions: { status: string; fractionRealizedVnd: bigint }[];
}) {
  const asked: unknown[] = [];
  const prisma = {
    paperPortfolio: { findUnique: async () => ({ positions: p.positions.filter((x) => x.status !== "CLOSED") }) },
    paperTrade: { findMany: async () => p.trades },
    portfolioSnapshot: { findMany: async () => [] },
    paperPosition: {
      findMany: async (args: unknown) => {
        asked.push(args);
        return p.positions.filter((x) => x.fractionRealizedVnd !== BigInt(0)).map((x) => ({ fractionRealizedVnd: x.fractionRealizedVnd }));
      },
    },
  } as unknown as PrismaClient;
  return { prisma, asked };
}

const SESSION = new Date("2026-12-21T00:00:00.000Z");
const CAPITAL = 500_000_000;

describe("money realized without a trade", () => {
  it("is in the realized figure and out of the unrealized one, and is not a trade", async () => {
    // One open position that paid 39,600 for a fraction. No trade. The cash, and
    // so the NAV, is up by 40,000 in all; 400 of it is the position's own gain.
    const { prisma, asked } = db({ trades: [], positions: [{ status: "OPEN", fractionRealizedVnd: BigInt(39_600) }] });
    const m = await computeAgentPerformance(prisma, "agent-1", SESSION, CAPITAL + 40_000, CAPITAL);

    expect(m.realizedPnlVnd).toBe(39_600);
    expect(m.unrealizedPnlVnd).toBe(400);
    expect(m.realizedPnlVnd + m.unrealizedPnlVnd).toBe(m.navVnd - CAPITAL);
    expect(m.tradeCount).toBe(0);
    expect(m.winRate).toBe(0);
    expect(m.profitFactor).toBe(0);
    // Positions of every status are asked for: the money stays realized after the close.
    expect(asked).toEqual([
      { where: { portfolio: { agentId: "agent-1" }, fractionRealizedVnd: { not: 0 } }, select: { fractionRealizedVnd: true } },
    ]);
  });

  it("after the position is closed nothing is left as unrealized", async () => {
    // Closed with a losing trade of -10,000 after a fraction gain of 39,600.
    const { prisma } = db({
      trades: [{ realizedPnlVnd: BigInt(-10_000), rMultiple: -0.5 }],
      positions: [{ status: "CLOSED", fractionRealizedVnd: BigInt(39_600) }],
    });
    const m = await computeAgentPerformance(prisma, "agent-1", SESSION, CAPITAL + 29_600, CAPITAL);

    expect(m.realizedPnlVnd).toBe(29_600);
    expect(m.unrealizedPnlVnd).toBe(0);
    // The trade statistics are of the one trade, a loss: the fraction does not make it a win.
    expect(m.tradeCount).toBe(1);
    expect(m.winRate).toBe(0);
    expect(m.profitFactor).toBe(0);
    expect(m.avgLossR).toBe(-0.5);
  });

  it("with no such money the figures are what they were", async () => {
    const { prisma } = db({
      trades: [{ realizedPnlVnd: BigInt(1_000_000), rMultiple: 2 }],
      positions: [{ status: "OPEN", fractionRealizedVnd: BigInt(0) }],
    });
    const m = await computeAgentPerformance(prisma, "agent-1", SESSION, CAPITAL + 1_500_000, CAPITAL);
    expect(m.realizedPnlVnd).toBe(1_000_000);
    expect(m.unrealizedPnlVnd).toBe(500_000);
  });
});
