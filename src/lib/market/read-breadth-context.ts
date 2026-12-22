import type { PrismaClient } from "@/generated/prisma/client";
import {
  computeBreadthContext,
  YEAR_SESSIONS,
  type BreadthBar,
  type BreadthContext,
  type BreadthSymbolInput,
} from "@/lib/market/breadth-context";

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Reads a year of daily closes for VN-Index and every active symbol and measures
 * the backdrop at the latest index session. Uncached and read-only: shared by the
 * dashboard's cached loader and by scripts/record-market-breadth.ts, so the card
 * and the stored record are the same computation. Null when there is no index bar.
 */
export async function readBreadthContext(prisma: PrismaClient): Promise<BreadthContext | null> {
  const indexRows = await prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX" },
    orderBy: { date: "desc" },
    take: YEAR_SESSIONS + 1,
    select: { date: true, close: true },
  });
  if (indexRows.length === 0) return null;
  const indexBars: BreadthBar[] = indexRows.reverse().map((b) => ({ date: day(b.date), close: b.close }));
  const from = new Date(`${indexBars[0]!.date}T00:00:00.000Z`);
  const to = new Date(`${indexBars.at(-1)!.date}T00:00:00.000Z`);

  const [symbols, bars] = await Promise.all([
    prisma.stockSymbol.findMany({
      where: { active: true },
      select: { id: true, symbol: true, exchange: true },
    }),
    prisma.stockDailyBar.findMany({
      where: { date: { gte: from, lte: to }, symbol: { active: true } },
      orderBy: { date: "asc" },
      select: { symbolId: true, date: true, close: true },
    }),
  ]);

  const barsBySymbol = new Map<string, BreadthBar[]>();
  for (const b of bars) {
    let list = barsBySymbol.get(b.symbolId);
    if (!list) barsBySymbol.set(b.symbolId, (list = []));
    list.push({ date: day(b.date), close: b.close });
  }
  const inputs: BreadthSymbolInput[] = symbols.map((s) => ({
    symbol: s.symbol,
    exchange: s.exchange,
    bars: barsBySymbol.get(s.id) ?? [],
  }));
  return computeBreadthContext(indexBars, inputs);
}
