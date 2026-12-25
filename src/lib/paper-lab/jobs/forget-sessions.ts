/**
 * The part of a simulation reset that concerns WHICH sessions were processed.
 *
 * A reset that left the ledger alone kept the old frontier, and a STARTED row
 * from before it was still resumed: a session of the deleted simulation carried
 * on in the new one. Emptying the ledger is not enough either: without a
 * finished row the frontier is read from the job's log (session-ledger.ts,
 * resolveStart), which still names the old sessions. The log is history and is
 * kept; a marker is written instead, and only what was logged after it counts.
 *
 * After it the next run is that of a fresh install: it processes the newest
 * session only.
 */
import type { PrismaClient } from "@/generated/prisma/client";

/** Its own job name: the ops page and the job guards read the daily job's log rows by name. */
export const PAPER_LAB_RESET_LOG_NAME = "paper-lab-reset";

/** @returns how many ledger rows were removed. */
export async function forgetProcessedSessions(prisma: PrismaClient): Promise<number> {
  // The marker first: if the delete then fails, the ledger still decides, as before the reset.
  await prisma.systemLog.create({
    data: {
      jobName: PAPER_LAB_RESET_LOG_NAME,
      level: "info",
      message: "Paper lab simulation reset: sessions logged before this are not part of the simulation",
    },
  });
  return (await prisma.paperLabSessionRun.deleteMany({})).count;
}

/** When the simulation was last reset; null when it never was. */
export async function lastResetAt(prisma: PrismaClient): Promise<Date | null> {
  const row = await prisma.systemLog.findFirst({
    where: { jobName: PAPER_LAB_RESET_LOG_NAME },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return row?.createdAt ?? null;
}
