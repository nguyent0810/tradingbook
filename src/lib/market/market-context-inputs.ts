/**
 * What the market context build reads for each symbol: no more of the history
 * than its figures use. Read from the start, 280 symbols were about 650,000
 * rows on every import.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import type { DailyBarPoint, ForeignDailyPoint } from "@/lib/market/compute-market-context";

/** The session's own bar and the 20 before it (computeSymbolVolumeContext). */
export const VOLUME_CONTEXT_BARS = 21;

/** The longest foreign sum is over 10 trading sessions (computeSymbolForeignRollup). */
export const FOREIGN_CONTEXT_SESSIONS = 10;

/** The symbol's newest VOLUME_CONTEXT_BARS bars up to the session, oldest first. */
export async function loadVolumeContextBars(
  prisma: Pick<PrismaClient, "stockDailyBar">,
  symbolId: string,
  sessionDate: Date
): Promise<DailyBarPoint[]> {
  const newestFirst = await prisma.stockDailyBar.findMany({
    where: { symbolId, date: { lte: sessionDate } },
    orderBy: { date: "desc" },
    take: VOLUME_CONTEXT_BARS,
    select: { date: true, open: true, high: true, low: true, close: true, volume: true },
  });
  return newestFirst.reverse();
}

/**
 * Foreign rows of the last FOREIGN_CONTEXT_SESSIONS trading sessions, by symbol,
 * oldest first.
 *
 * @param tradingDays VNINDEX bar dates up to and including the session, oldest first
 */
export async function loadForeignContextRows(
  prisma: Pick<PrismaClient, "foreignTradeDaily">,
  symbolIds: string[],
  sessionDate: Date,
  tradingDays: readonly Date[]
): Promise<Map<string, ForeignDailyPoint[]>> {
  const bySymbol = new Map<string, ForeignDailyPoint[]>();
  if (symbolIds.length === 0) return bySymbol;
  const from = tradingDays.at(-FOREIGN_CONTEXT_SESSIONS) ?? tradingDays[0] ?? sessionDate;
  const rows = await prisma.foreignTradeDaily.findMany({
    where: { symbolId: { in: symbolIds }, sessionDate: { gte: from, lte: sessionDate } },
    orderBy: { sessionDate: "asc" },
    select: { symbolId: true, sessionDate: true, netValueVnd: true, dataQuality: true },
  });
  for (const { symbolId, ...point } of rows) {
    const list = bySymbol.get(symbolId);
    if (list) list.push(point);
    else bySymbol.set(symbolId, [point]);
  }
  return bySymbol;
}
