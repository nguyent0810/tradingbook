/**
 * Reset Paper Lab simulation data (dry-run). Keeps paper_agents and portfolios (cash restored).
 * Usage: load .env.prod.local then `npx tsx scripts/reset-paper-lab-simulation.ts`
 */
import "./load-env";
import { prisma } from "@/lib/prisma";
import { PAPER_INITIAL_CAPITAL_VND } from "@/lib/paper-lab/constants";
import { resetSimulation } from "@/lib/paper-lab/jobs/reset-simulation";

async function main() {
  console.log("Resetting Paper Lab simulation data (agents preserved)...");

  const { portfoliosReset, sessionsForgotten } = await resetSimulation(prisma);

  console.log(
    JSON.stringify(
      {
        ok: true,
        portfoliosReset,
        sessionsForgotten,
        initialCapitalVnd: PAPER_INITIAL_CAPITAL_VND,
      },
      null,
      2
    )
  );

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
