/**
 * Writes one planned session of finfo foreign trading into foreign_trade_daily.
 *
 * The whole session is one transaction: either every row of the plan is stored
 * or none is. A session stored in part would be read as complete by
 * build-market-context, which sums whatever rows a session has into the market
 * total of the day and carries it into the 5- and 10-session totals.
 *
 * A row another feed stored is never changed. Rows of the VCI price board
 * (captureMethod PRICE_BOARD_EOD_SNAPSHOT) were captured on the evening of
 * their session and cannot be captured again; this importer may refresh only
 * rows that finfo itself wrote. Symbols it leaves alone are returned.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import {
  FINFO_DB_CAPTURE_METHOD,
  type FinfoImportPlan,
  type FinfoImportRow,
} from "@/lib/market/foreign-finfo-import";
import { parseSessionDateUtc } from "@/lib/market/session-date";

/** Enough for a session of updates one by one; the usual run is a single createMany. */
const WRITE_TRANSACTION_TIMEOUT_MS = 60_000;

export type FinfoWriteResult = {
  created: number;
  updated: number;
  /** Symbols whose existing row came from another feed: left exactly as they were. */
  keptFromOtherFeed: string[];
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
        select: { id: true, symbolId: true, captureMethod: true },
      });
      const existingRow = new Map(existing.map((r) => [r.symbolId, r]));
      const existingId = new Map(existing.map((r) => [r.symbolId, r.id]));

      const toCreate = plan.rows.filter((r) => !existingRow.has(r.symbolId));
      const toUpdate = plan.rows.filter(
        (r) => existingRow.get(r.symbolId)?.captureMethod === FINFO_DB_CAPTURE_METHOD
      );
      const keptFromOtherFeed = plan.rows
        .filter((r) => {
          const row = existingRow.get(r.symbolId);
          return row !== undefined && row.captureMethod !== FINFO_DB_CAPTURE_METHOD;
        })
        .map((r) => r.symbol);

      if (toCreate.length > 0) {
        await tx.foreignTradeDaily.createMany({
          data: toCreate.map((r) => ({ symbolId: r.symbolId, sessionDate: r.sessionDate, ...figures(r) })),
        });
      }
      // The capture method is part of the update's own condition, not only of
      // the read above: a row is rewritten only if, at the moment of the write,
      // it is still one that finfo stored. If another feed took the row in
      // between, nothing is changed and the symbol is reported as kept.
      let updated = 0;
      for (const row of toUpdate) {
        const result = await tx.foreignTradeDaily.updateMany({
          where: { id: existingId.get(row.symbolId)!, captureMethod: FINFO_DB_CAPTURE_METHOD },
          data: figures(row),
        });
        if (result.count === 1) updated += 1;
        else keptFromOtherFeed.push(row.symbol);
      }
      return { created: toCreate.length, updated, keptFromOtherFeed };
    },
    { timeout: WRITE_TRANSACTION_TIMEOUT_MS, maxWait: 10_000 }
  );
}
