import { cacheLife, cacheTag } from "next/cache";
import {
  computeBreadthContext,
  YEAR_SESSIONS,
  type BreadthBar,
  type BreadthContext,
  type BreadthSymbolInput,
} from "@/lib/market/breadth-context";

export type BreadthContextResult = {
  data: BreadthContext | null;
  /** The real failure text when the read threw — distinct from "no data yet". */
  error: string | null;
};

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Reads a year of daily closes for VN-Index and every active symbol, and
 * measures the multi-axis backdrop at the latest index session. Cached and
 * refreshed with the daily scan: the inputs only change when new bars land.
 */
export async function loadBreadthContextCached(): Promise<BreadthContextResult> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 });
  cacheTag("daily-scan");
  const { prisma } = await import("@/lib/prisma");
  try {
    const indexRows = await prisma.indexDailyBar.findMany({
      where: { symbol: "VNINDEX" },
      orderBy: { date: "desc" },
      take: YEAR_SESSIONS + 1,
      select: { date: true, close: true },
    });
    if (indexRows.length === 0) return { data: null, error: null };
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
    return { data: computeBreadthContext(indexBars, inputs), error: null };
  } catch (e) {
    console.error("[load-breadth-context] failed:", e);
    return {
      data: null,
      error: "loadBreadthContextCached() thất bại (indexDailyBar / stockDailyBar): " + String(e),
    };
  }
}
