import type { PrismaClient } from "@/generated/prisma/client";
import { Prisma } from "@/generated/prisma/client";

/**
 * Latest close per symbolId, through `throughDate` inclusive — for watchlist zone-distance display.
 *
 * One index probe per symbol: the newest bar is the first entry read backwards from
 * the unique `(symbol_id, date)` index. A `DISTINCT ON (symbol_id) ... ORDER BY
 * symbol_id, date DESC` over the same rows reads every bar of every symbol to keep
 * one, and needed an index of its own in exactly that order.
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
    SELECT s.symbol_id, b.close
    FROM unnest(ARRAY[${Prisma.join(ids)}]::text[]) AS s(symbol_id)
    CROSS JOIN LATERAL (
      SELECT close FROM stock_daily_bars
      WHERE symbol_id = s.symbol_id AND date <= ${throughDay}::date
      ORDER BY date DESC LIMIT 1
    ) b
  `;

  const latestClose = new Map<string, number>();
  for (const r of rows) latestClose.set(r.symbol_id, r.close);
  return latestClose;
}

/**
 * Latest close AND the close of the bar right before it, per symbolId — one query.
 *
 * Same per-symbol probe as `buildLatestCloseBySymbol`; the previous close is a
 * correlated `LIMIT 1` lookup evaluated once per output row (≤ one per symbol), off
 * the same unique `(symbol_id, date)` index. Used by the dashboard watchlist's day-change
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
      SELECT s.symbol_id, b.close, b.date
      FROM unnest(ARRAY[${Prisma.join(ids)}]::text[]) AS s(symbol_id)
      CROSS JOIN LATERAL (
        SELECT close, date FROM stock_daily_bars
        WHERE symbol_id = s.symbol_id AND date <= ${throughDay}::date
        ORDER BY date DESC LIMIT 1
      ) b
    ) l
  `;

  for (const r of rows) {
    latest.set(r.symbol_id, r.close);
    if (r.prev_close != null) prev.set(r.symbol_id, r.prev_close);
  }
  return { latest, prev };
}
