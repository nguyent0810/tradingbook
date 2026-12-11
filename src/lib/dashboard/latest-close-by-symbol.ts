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

/**
 * Latest close AND the close of the bar right before it, per symbolId — one query.
 *
 * Same `DISTINCT ON` scan as `buildLatestCloseBySymbol`; the previous close is a
 * correlated `LIMIT 1` lookup evaluated once per output row (≤ one per symbol), off
 * the same `(symbol_id, date DESC)` index. Used by the dashboard watchlist's day-change
 * column. `prevClose` is absent when the symbol has only one bar.
 */
export async function buildLatestAndPrevCloseBySymbol(
  prisma: PrismaClient,
  symbolIds: readonly string[],
  throughDate: Date
): Promise<{ latest: Map<string, number>; prev: Map<string, number> }> {
  const ids = [...new Set(symbolIds)];
  const latest = new Map<string, number>();
  const prev = new Map<string, number>();
  if (ids.length === 0) return { latest, prev };

  const throughDay = throughDate.toISOString().slice(0, 10);
  const rows = await prisma.$queryRaw<
    Array<{ symbol_id: string; close: number; prev_close: number | null }>
  >`
    SELECT l.symbol_id, l.close,
      (SELECT p.close FROM stock_daily_bars p
        WHERE p.symbol_id = l.symbol_id AND p.date < l.date
        ORDER BY p.date DESC LIMIT 1) AS prev_close
    FROM (
      SELECT DISTINCT ON (symbol_id) symbol_id, close, date
      FROM stock_daily_bars
      WHERE symbol_id IN (${Prisma.join(ids)})
        AND date <= ${throughDay}::date
      ORDER BY symbol_id, date DESC
    ) l
  `;

  for (const r of rows) {
    latest.set(r.symbol_id, r.close);
    if (r.prev_close != null) prev.set(r.symbol_id, r.prev_close);
  }
  return { latest, prev };
}
