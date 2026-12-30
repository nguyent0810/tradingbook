/**
 * Market Memory persistence + computation job.
 *
 * `computeAndPersistMarketMemory` derives per-style setup outcomes from the
 * symbol universe's bars and writes one MarketMemoryDaily row for the session.
 * `loadMarketMemory` reads the most recent row dated <= (asOf - 1 day), so a
 * decision at S never reads memory computed on S (no lookahead).
 *
 * The bars are the NEWEST `MEMORY_BAR_WINDOW` sessions up to the session. Until
 * 25 Dec 2026 they were the oldest ones on record (`date asc` + `take`), so a
 * row described the market of 2010 and 2011. Rows written since carry
 * `barWindow`; one without it is not read: it would size today's orders.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import {
  computeMarketMemory,
  deriveSetupOutcomes,
  type MarketMemory,
  type SetupOutcomeRecord,
} from "@/lib/paper-lab/dna/market-memory";

/** How many sessions of history the memory is computed on. */
export const MEMORY_BAR_WINDOW = 400;

/** Stamped on every row computed on the newest bars. */
const BAR_WINDOW_MARK = "newest" as const;
type StoredMemory = MarketMemory & { barWindow?: typeof BAR_WINDOW_MARK };

export async function computeAndPersistMarketMemory(
  prisma: PrismaClient,
  sessionDate: Date,
  symbols: string[]
): Promise<MarketMemory> {
  const asOf = sessionDate.toISOString().slice(0, 10);
  const indexRows = await prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX", date: { lte: sessionDate } },
    orderBy: { date: "desc" },
    take: MEMORY_BAR_WINDOW,
  });
  const indexBars = indexRows.reverse().map((b) => ({ date: b.date, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));

  // The same sessions for every symbol. A symbol that traded on few of them would
  // otherwise reach further back, to days with no index bar beside them.
  const from = indexBars[0]?.date;

  const records: SetupOutcomeRecord[] = [];
  for (const symbol of symbols) {
    const stock = await prisma.stockSymbol.findUnique({ where: { symbol }, select: { id: true } });
    if (!stock) continue;
    // Read as its own query, with these columns only: loaded through the symbol,
    // every one of about 110,000 rows carries ids that are half of its size.
    const newestFirst = await prisma.stockDailyBar.findMany({
      where: { symbolId: stock.id, date: { lte: sessionDate, ...(from ? { gte: from } : {}) } },
      orderBy: { date: "desc" },
      take: MEMORY_BAR_WINDOW,
      select: { date: true, open: true, high: true, low: true, close: true, volume: true },
    });
    if (newestFirst.length < 60) continue;
    records.push(...deriveSetupOutcomes(newestFirst.reverse(), indexBars));
  }

  const memory = computeMarketMemory(records, asOf, indexBars);
  const stored: StoredMemory = { ...memory, barWindow: BAR_WINDOW_MARK };
  await prisma.marketMemoryDaily.upsert({
    where: { sessionDate },
    update: { memoryJson: stored as object },
    create: { sessionDate, memoryJson: stored as object },
  });
  return memory;
}

/**
 * The latest memory row strictly before `sessionDate` (no lookahead), or null:
 * no row yet, or the latest one was computed on the oldest bars.
 */
export async function loadMarketMemory(prisma: PrismaClient, sessionDate: Date): Promise<MarketMemory | null> {
  const row = await prisma.marketMemoryDaily.findFirst({
    where: { sessionDate: { lt: sessionDate } },
    orderBy: { sessionDate: "desc" },
  });
  const memory = (row?.memoryJson ?? null) as unknown as StoredMemory | null;
  return memory?.barWindow === BAR_WINDOW_MARK ? memory : null;
}
