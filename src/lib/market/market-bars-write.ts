/**
 * The writes of market_daily_bars. Each is one transaction: a session is stored
 * whole or not at all, and a symbol's adjusted prices are replaced for all of
 * its dates or for none.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import type { AdjustmentReloadPlan } from "@/lib/market/market-bars-adjustment";
import type { MarketBarRecord } from "@/lib/market/market-bars-finfo";

const WRITE_TIMEOUT_MS = 120_000;
const CREATE_BATCH = 1000;

type Db = Pick<PrismaClient, "$transaction">;

export type SessionWriteResult = { created: number; alreadyStored: number };

/**
 * Adds the rows of one session. Rows already there are left exactly as they
 * are (create-only): a second run for the same session adds only what is
 * missing.
 *
 * @param onlyIfEmpty a backfill passes true: a session that has any row is not
 *                    touched at all, and the answer is null.
 */
export async function writeMarketBarSession(
  prisma: Db,
  records: readonly MarketBarRecord[],
  options: { onlyIfEmpty?: boolean } = {}
): Promise<SessionWriteResult | null> {
  if (records.length === 0) return { created: 0, alreadyStored: 0 };
  const date = records[0]!.date;
  if (records.some((r) => r.date.getTime() !== date.getTime())) {
    throw new Error("writeMarketBarSession takes the rows of one session");
  }
  return prisma.$transaction(
    async (tx) => {
      const before = await tx.marketDailyBar.count({ where: { date } });
      if (options.onlyIfEmpty && before > 0) return null;
      let created = 0;
      for (let i = 0; i < records.length; i += CREATE_BATCH) {
        const result = await tx.marketDailyBar.createMany({
          data: records.slice(i, i + CREATE_BATCH).map((r) => ({ ...r })),
          skipDuplicates: true,
        });
        created += result.count;
      }
      return { created, alreadyStored: records.length - created };
    },
    { timeout: WRITE_TIMEOUT_MS, maxWait: 10_000 }
  );
}

/**
 * Replaces the adjusted prices of one symbol for every date in the plan, and
 * stamps the day they were read. Raw prices, limits and volumes are not in the
 * update at all.
 */
export async function applyAdjustmentReload(
  prisma: Db,
  plan: AdjustmentReloadPlan,
  adjustedAsOf: Date
): Promise<number> {
  if (plan.missingFromFeed.length > 0) {
    throw new Error(
      `${plan.symbol}: ${plan.missingFromFeed.length} stored date(s) are not in the feed's history ` +
        `(${plan.missingFromFeed.slice(0, 3).join(", ")}); the adjusted prices are left as they are`
    );
  }
  return prisma.$transaction(
    async (tx) => {
      for (const u of plan.updates) {
        await tx.marketDailyBar.update({
          where: { symbol_date: { symbol: plan.symbol, date: new Date(`${u.date}T00:00:00.000Z`) } },
          data: {
            adOpen: u.adOpen,
            adHigh: u.adHigh,
            adLow: u.adLow,
            adClose: u.adClose,
            adjustedAsOf,
          },
        });
      }
      return plan.updates.length;
    },
    { timeout: WRITE_TIMEOUT_MS, maxWait: 10_000 }
  );
}
