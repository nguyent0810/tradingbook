/**
 * Empties the Paper Lab simulation: the one list of what that is, for the reset
 * script and the reset route. (The route had its own, shorter one, and left the
 * battles, the calibration and the agents' memory of the simulation it deleted:
 * the new one sized its orders on them.)
 *
 * All of it or none, in one transaction: a reset that stopped half way could
 * leave portfolios with the old cash, no positions and no ledger to say so.
 *
 * Kept: the agents with their versions, prompts and experiments (what people set
 * up; the results measured on the simulation are cleared), their portfolios (cash restored), the
 * market's own tables (bars, market memory) and the job log.
 * reset-simulation.test.ts sorts every table of the schema into one or the
 * other, so a new table has to be decided on.
 */
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { PAPER_INITIAL_CAPITAL_VND } from "@/lib/paper-lab/constants";
import { forgetProcessedSessions } from "@/lib/paper-lab/jobs/forget-sessions";

/** For all the deletes together; each statement still has the connection's own limit. */
const RESET_TIMEOUT_MS = 120_000;

export async function resetSimulation(
  prisma: PrismaClient
): Promise<{ portfoliosReset: number; sessionsForgotten: number }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.arenaBattleOutcome.deleteMany({});
      await tx.arenaBattleDecision.deleteMany({});
      await tx.arenaBattle.deleteMany({});
      await tx.explanationTrace.deleteMany({});
      await tx.sessionReplayBundle.deleteMany({});
      await tx.labTelemetryEvent.deleteMany({});
      await tx.agentCalibrationDaily.deleteMany({});
      await tx.agentEvolutionDaily.deleteMany({});
      await tx.agentDnaProfile.deleteMany({});
      await tx.agentRegimePerformanceDaily.deleteMany({});
      await tx.agentMemoryProfile.deleteMany({});
      await tx.agentSetupMemory.deleteMany({});
      await tx.agentMemoryStats.deleteMany({});
      await tx.agentError.deleteMany({});
      await tx.managerAttributionMonthly.deleteMany({});
      // The shadow review scores the simulation's track record, and a stored
      // review keeps a new one for the same month from being written.
      await tx.allocationReview.deleteMany({});
      // Its records are only replaced by better ones: the old simulation's would keep the new one's out.
      await tx.hallOfFameEntry.deleteMany({});

      // The experiments stay; what their arms scored in this simulation does not.
      await tx.promptExperimentArm.updateMany({ data: { metricsJson: Prisma.DbNull } });

      // Trade attributions go with their trades.
      await tx.paperTrade.deleteMany({});
      await tx.paperOrder.deleteMany({});
      await tx.paperPosition.deleteMany({});

      await tx.agentDecisionOutput.deleteMany({});
      await tx.agentDecisionInput.deleteMany({});
      await tx.agentDecision.deleteMany({});

      await tx.portfolioSnapshot.deleteMany({});
      await tx.agentPerformanceDaily.deleteMany({});
      await tx.agentRanking.deleteMany({});
      await tx.cioRecommendation.deleteMany({});
      await tx.marketRegimeSnapshot.deleteMany({});

      const sessionsForgotten = await forgetProcessedSessions(tx);

      const portfolios = await tx.paperPortfolio.updateMany({
        data: { cashVnd: BigInt(PAPER_INITIAL_CAPITAL_VND), status: "ACTIVE" },
      });
      return { portfoliosReset: portfolios.count, sessionsForgotten };
    },
    { timeout: RESET_TIMEOUT_MS, maxWait: 10_000 }
  );
}
