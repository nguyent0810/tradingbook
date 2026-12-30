/**
 * Where the prices of a Paper Lab session are read from, outside the daily job.
 *
 * Two tables hold daily bars. `stock_daily_bars` has the scanner's symbols only
 * (about 280); `market_daily_bars` has every stock of HOSE, HNX and UPCOM. In
 * the free universe an agent buys from the whole market, so a position of a
 * free session usually has NO row in the first table. Whatever reads a price
 * for a session asks here which table the session was traded on.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { Prisma } from "@/generated/prisma/client";
import { buildLatestCloseBySymbol } from "@/lib/dashboard/latest-close-by-symbol";
import { PAPER_FREE_UNIVERSE_VERSION, contextVersionAtLeast } from "@/lib/paper-lab/constants";
import { isFreeUniverseEnabled } from "@/lib/paper-lab/free-universe/free-universe-session";

export type UniverseMode = "scan" | "free";

/**
 * The universe a session was (or will be) processed in. A completed session
 * says so itself, whatever the switch is now: the switch can be turned on and
 * off between sessions. A session not completed yet follows the switch.
 */
export async function sessionUniverseMode(prisma: PrismaClient, sessionDate: Date): Promise<UniverseMode> {
  const row = await prisma.paperLabSessionRun.findUnique({
    where: { sessionDate },
    select: { status: true, contextSchemaVersion: true, summaryJson: true },
  });
  if (row?.status === "COMPLETED") {
    const mode = (row.summaryJson as { universeMode?: unknown } | null)?.universeMode;
    if (mode === "free" || mode === "scan") return mode;
    return contextVersionAtLeast(row.contextSchemaVersion, PAPER_FREE_UNIVERSE_VERSION) ? "free" : "scan";
  }
  return isFreeUniverseEnabled() ? "free" : "scan";
}

/** Newest close on or before `through`, by symbol. A symbol with none is absent. */
export async function loadLatestCloses(
  prisma: PrismaClient,
  symbols: readonly string[],
  through: Date,
  mode: UniverseMode
): Promise<Map<string, number>> {
  const wanted = [...new Set(symbols)];
  const out = new Map<string, number>();
  if (wanted.length === 0) return out;

  if (mode === "free") {
    const day = through.toISOString().slice(0, 10);
    // One probe of the primary key (symbol, date) per symbol.
    const rows = await prisma.$queryRaw<Array<{ symbol: string; close: number }>>`
      SELECT s.symbol, b.close
      FROM unnest(ARRAY[${Prisma.join(wanted)}]::text[]) AS s(symbol)
      CROSS JOIN LATERAL (
        SELECT close FROM market_daily_bars
        WHERE symbol = s.symbol AND date <= ${day}::date
        ORDER BY date DESC LIMIT 1
      ) b
    `;
    for (const r of rows) out.set(r.symbol, r.close);
    return out;
  }

  const known = await prisma.stockSymbol.findMany({
    where: { symbol: { in: wanted } },
    select: { id: true, symbol: true },
  });
  const closeById = await buildLatestCloseBySymbol(prisma, known.map((s) => s.id), through);
  for (const s of known) {
    const close = closeById.get(s.id);
    if (close != null) out.set(s.symbol, close);
  }
  return out;
}

export type PricedBar = { date: Date; high: number; low: number; close: number };

/**
 * The symbol's bar on `session` and the next `after` bars, oldest first, all in
 * the price of `session`. Empty when the symbol has no bar on `session` itself:
 * a later bar is not a stand-in for it.
 *
 * market_daily_bars keeps raw and adjusted prices, so its rows are put back on
 * the session's price (a split in between is not a fall). stock_daily_bars
 * keeps one series and is returned as stored.
 *
 * @param through nothing later is read. For a job that may run on an older
 *   session: bars that did not exist on that evening are not its to use.
 */
export async function loadBarsFrom(
  prisma: PrismaClient,
  symbol: string,
  session: Date,
  after: number,
  mode: UniverseMode,
  through?: Date
): Promise<PricedBar[]> {
  const date = { gte: session, ...(through ? { lte: through } : {}) };
  if (mode === "free") {
    const rows = await prisma.marketDailyBar.findMany({
      where: { symbol, date },
      orderBy: { date: "asc" },
      take: after + 1,
      select: { date: true, close: true, adHigh: true, adLow: true, adClose: true },
    });
    const first = rows[0];
    if (!first || first.date.getTime() !== session.getTime() || !(first.adClose > 0)) return [];
    const toSession = first.close / first.adClose;
    return rows.map((r) => ({
      date: r.date,
      high: r.adHigh * toSession,
      low: r.adLow * toSession,
      close: r.adClose * toSession,
    }));
  }
  const rows = await prisma.stockDailyBar.findMany({
    where: { symbol: { symbol }, date },
    orderBy: { date: "asc" },
    take: after + 1,
    select: { date: true, high: true, low: true, close: true },
  });
  return rows[0]?.date.getTime() === session.getTime() ? rows : [];
}

/**
 * The symbol's range on `day`, in the price of the later session `asOf`; null
 * when either has no bar. For a trade's entry day seen from its exit: the
 * trade's entry price has been through every adjustment in between.
 */
export async function loadRangeAsOf(
  prisma: PrismaClient,
  symbol: string,
  day: Date,
  asOf: Date,
  mode: UniverseMode
): Promise<{ low: number; high: number } | null> {
  if (mode === "free") {
    const rows = await prisma.marketDailyBar.findMany({
      where: { symbol, date: { in: [day, asOf] } },
      select: { date: true, close: true, adHigh: true, adLow: true, adClose: true },
    });
    const on = rows.find((r) => r.date.getTime() === day.getTime());
    const end = rows.find((r) => r.date.getTime() === asOf.getTime());
    if (!on || !end || !(end.adClose > 0)) return null;
    const toEnd = end.close / end.adClose;
    return { low: on.adLow * toEnd, high: on.adHigh * toEnd };
  }
  const bar = await prisma.stockDailyBar.findFirst({ where: { symbol: { symbol }, date: day } });
  return bar ? { low: bar.low, high: bar.high } : null;
}
