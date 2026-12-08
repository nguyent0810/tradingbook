import type { PrismaClient } from "@/generated/prisma/client";
import { Prisma } from "@/generated/prisma/client";

/**
 * Latest close per symbolId, through `throughDate` inclusive — for watchlist zone-distance display.
 *
 * One row per symbol straight off the `(symbol_id, date DESC)` index. This used to load
 * every bar of every symbol's full history just to keep the last one.
 */
export async function buildLatestCloseBySymbol(
  prisma: PrismaClient,
  symbolIds: readonly string[],
  throughDate: Date
): Promise<Map<string, number>> {
  const ids = [...new Set(symbolIds)];
  if (ids.length === 0) return new Map();

  // `date` is a `@db.Date` column: compare on the UTC calendar day, the same day
  // Prisma binds for a `lte` filter on that column.
  const throughDay = throughDate.toISOString().slice(0, 10);
  const rows = await prisma.$queryRaw<Array<{ symbol_id: string; close: number }>>`
    SELECT DISTINCT ON (symbol_id) symbol_id, close
    FROM stock_daily_bars
    WHERE symbol_id IN (${Prisma.join(ids)})
      AND date <= ${throughDay}::date
    ORDER BY symbol_id, date DESC
  `;

  const latestClose = new Map<string, number>();
  for (const r of rows) latestClose.set(r.symbol_id, r.close);
  return latestClose;
}
