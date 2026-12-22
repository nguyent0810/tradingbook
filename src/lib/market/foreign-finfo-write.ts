/**
 * Writes one planned session of finfo foreign trading into foreign_trade_daily.
 *
 * The whole session is one transaction: either every row of the plan is stored
 * or none is. A session stored in part would be read as complete by
 * build-market-context, which sums whatever rows a session has into the market
 * total of the day and carries it into the 5- and 10-session totals.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import type { FinfoImportPlan, FinfoImportRow } from "@/lib/market/foreign-finfo-import";
import { parseSessionDateUtc } from "@/lib/market/session-date";

/** Enough for a session of updates one by one; the usual run is a single createMany. */
const WRITE_TRANSACTION_TIMEOUT_MS = 60_000;

export type FinfoWriteResult = {
  created: number;
  updated: number;
};

function figures(row: FinfoImportRow) {
  return {
    buyVolume: row.buyVolume,
    sellVolume: row.sellVolume,
    netVolume: row.netVolume,
    buyValueVnd: row.buyValueVnd,
    sellValueVnd: row.sellValueVnd,
    netValueVnd: row.netValueVnd,
    source: row.source,
    captureMethod: row.captureMethod,
    capturedAt: row.capturedAt,
    dataQuality: row.dataQuality,
  };
}

export async function writeFinfoImport(
  prisma: Pick<PrismaClient, "$transaction">,
  plan: FinfoImportPlan
): Promise<FinfoWriteResult> {
  const sessionDate = parseSessionDateUtc(plan.sessionDate);
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.foreignTradeDaily.findMany({
        where: { sessionDate },
        select: { id: true, symbolId: true },
      });
      const existingId = new Map(existing.map((r) => [r.symbolId, r.id]));

      const toCreate = plan.rows.filter((r) => !existingId.has(r.symbolId));
      const toUpdate = plan.rows.filter((r) => existingId.has(r.symbolId));

      if (toCreate.length > 0) {
        await tx.foreignTradeDaily.createMany({
          data: toCreate.map((r) => ({ symbolId: r.symbolId, sessionDate: r.sessionDate, ...figures(r) })),
        });
      }
      for (const row of toUpdate) {
        await tx.foreignTradeDaily.update({
          where: { id: existingId.get(row.symbolId)! },
          data: figures(row),
        });
      }
      return { created: toCreate.length, updated: toUpdate.length };
    },
    { timeout: WRITE_TRANSACTION_TIMEOUT_MS, maxWait: 10_000 }
  );
}
