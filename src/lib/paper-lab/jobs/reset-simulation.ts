/**
 * Empties the Paper Lab simulation: the one list of what that is, for the reset
 * script and the reset route. (The route had its own, shorter one, and left the
 * battles, the calibration and the agents' memory of the simulation it deleted:
 * the new one sized its orders on them.)
 *
 * Kept: the agents, their portfolios (cash restored), the market's own tables
 * (bars, market memory) and the job log.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { PAPER_INITIAL_CAPITAL_VND } from "@/lib/paper-lab/constants";
import { forgetProcessedSessions } from "@/lib/paper-lab/jobs/forget-sessions";

export async function resetSimulation(
  prisma: PrismaClient
): Promise<{ portfoliosReset: number; sessionsForgotten: number }> {
  await prisma.arenaBattleOutcome.deleteMany({});
  await prisma.arenaBattleDecision.deleteMany({});
  await prisma.arenaBattle.deleteMany({});
  await prisma.explanationTrace.deleteMany({});
  await prisma.sessionReplayBundle.deleteMany({});
  await prisma.labTelemetryEvent.deleteMany({});
  await prisma.agentCalibrationDaily.deleteMany({});
  await prisma.agentEvolutionDaily.deleteMany({});
  await prisma.agentDnaProfile.deleteMany({});
  await prisma.agentRegimePerformanceDaily.deleteMany({});
  await prisma.agentMemoryProfile.deleteMany({});
  await prisma.agentSetupMemory.deleteMany({});
  await prisma.agentMemoryStats.deleteMany({});
  await prisma.agentError.deleteMany({});
  await prisma.managerAttributionMonthly.deleteMany({});

  // Trade attributions go with their trades.
  await prisma.paperTrade.deleteMany({});
  await prisma.paperOrder.deleteMany({});
  await prisma.paperPosition.deleteMany({});

  await prisma.agentDecisionOutput.deleteMany({});
  await prisma.agentDecisionInput.deleteMany({});
  await prisma.agentDecision.deleteMany({});

  await prisma.portfolioSnapshot.deleteMany({});
  await prisma.agentPerformanceDaily.deleteMany({});
  await prisma.agentRanking.deleteMany({});
  await prisma.cioRecommendation.deleteMany({});
  await prisma.marketRegimeSnapshot.deleteMany({});

  const sessionsForgotten = await forgetProcessedSessions(prisma);

  const portfolios = await prisma.paperPortfolio.updateMany({
    data: { cashVnd: BigInt(PAPER_INITIAL_CAPITAL_VND), status: "ACTIVE" },
  });
  return { portfoliosReset: portfolios.count, sessionsForgotten };
}
