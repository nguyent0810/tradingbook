/**
 * Append the market breadth record for the latest VNINDEX session to
 * `market_breadth_daily`. Append-only: a session that already has a row is left
 * untouched (no upsert), so the record shows what was measured that evening.
 *
 * Refuses a session that is not settled yet (today before 15:30 ICT), using the
 * same guard as the bar importers.
 *
 * Usage:
 *   npx tsx scripts/record-market-breadth.ts            # writes one row
 *   npx tsx scripts/record-market-breadth.ts --dry-run  # computes and prints, writes nothing
 *
 * Exit 0: written, already recorded, or nothing to record. Exit 1: read/write failure.
 */
import "./load-env";
import { prisma } from "../src/lib/prisma";
import { readBreadthContext } from "../src/lib/market/read-breadth-context";
import { breadthRecordFromContext } from "../src/lib/market/breadth-record";
import { unsettledBarReason } from "../src/lib/market/unsettled-bar-guard";

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const ctx = await readBreadthContext(prisma);
  if (!ctx) {
    console.log("[record-market-breadth] no VNINDEX bars: nothing to record.");
    return;
  }
  const unsettled = unsettledBarReason(ctx.sessionDate, new Date());
  if (unsettled) {
    console.log(`[record-market-breadth] session ${ctx.sessionDate} not recorded (${unsettled}).`);
    return;
  }
  const record = breadthRecordFromContext(ctx);
  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, ...record }, null, 2));
    return;
  }
  const existing = await prisma.marketBreadthDaily.findUnique({
    where: { sessionDate: record.sessionDate },
    select: { sessionDate: true },
  });
  if (existing) {
    console.log(`[record-market-breadth] session ${ctx.sessionDate} already recorded: left untouched.`);
    return;
  }
  try {
    await prisma.marketBreadthDaily.create({ data: record });
  } catch (e) {
    // Two runs racing on the same session: the primary key keeps the first row.
    if (e !== null && typeof e === "object" && (e as { code?: unknown }).code === "P2002") {
      console.log(`[record-market-breadth] session ${ctx.sessionDate} recorded by a concurrent run.`);
      return;
    }
    throw e;
  }
  console.log(
    `[record-market-breadth] recorded ${ctx.sessionDate}: traded ${ctx.tradedN}/${ctx.suppliedN}, ` +
      `regime ${ctx.regime ?? "n/a"}, limit-down ${ctx.limitDown.count}.`
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
