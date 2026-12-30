/**
 * The database and network side of the market_daily_bars scripts: thin
 * wrappers, no rules. The rules are in src/lib/market/market-bars-*.ts.
 */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { finfoGetAllRows } from "../../src/lib/market/market-bars-fetch";
import {
  marketBarsByDateUrl,
  marketBarsBySymbolUrl,
  parseMarketBarsResponse,
  vnCalendarDay,
  type ParsedMarketBars,
} from "../../src/lib/market/market-bars-finfo";
import type { MarketBarImportDeps } from "../../src/lib/market/market-bars-import";
import type { AdjustmentCandidate, ReconcileDeps } from "../../src/lib/market/market-bars-reconcile";
import { applyAdjustmentReload, writeMarketBarSession } from "../../src/lib/market/market-bars-write";
import { isoDayUtc, parseSessionDateUtc } from "../../src/lib/market/session-date";

const net = { fetchImpl: (url: string, init: RequestInit) => fetch(url, init) };

/** `readAt`: when the answer arrived. Adjusted prices in it are as of that moment. */
export async function fetchSessionBars(session: string): Promise<ParsedMarketBars & { readAt: Date }> {
  const raw = await finfoGetAllRows(marketBarsByDateUrl(session), net);
  const readAt = new Date();
  return { ...parseMarketBarsResponse(raw, { date: session }), readAt };
}

/** The VN calendar day of an instant, YYYY-MM-DD: the `today` of a reconcile run. */
export function vnToday(now: Date): string {
  return isoDayUtc(vnCalendarDay(now));
}

/**
 * For each symbol, the day its stalest adjusted prices were read and the oldest
 * and newest date among the rows read that day (market-bars-reconcile.ts).
 * One grouped query for the earliest read day of every symbol, then one per
 * distinct read day (the day of a history load, and each day a reload ran).
 */
async function adjustmentCandidates(
  prisma: PrismaClient,
  scope: "latest_session" | "all"
): Promise<AdjustmentCandidate[]> {
  let symbols: string[] | undefined;
  if (scope === "latest_session") {
    const latest = await prisma.marketDailyBar.findFirst({ orderBy: { date: "desc" }, select: { date: true } });
    if (!latest) return [];
    symbols = (
      await prisma.marketDailyBar.findMany({ where: { date: latest.date }, select: { symbol: true } })
    ).map((r) => r.symbol);
  }
  const earliest = await prisma.marketDailyBar.groupBy({
    by: ["symbol"],
    where: symbols ? { symbol: { in: symbols } } : undefined,
    _min: { adjustedAsOf: true },
  });
  const byReadDay = new Map<number, string[]>();
  for (const row of earliest) {
    const readOn = row._min.adjustedAsOf;
    if (!readOn) continue;
    const list = byReadDay.get(readOn.getTime()) ?? [];
    list.push(row.symbol);
    byReadDay.set(readOn.getTime(), list);
  }
  const out: AdjustmentCandidate[] = [];
  for (const [time, list] of byReadDay) {
    const readOn = new Date(time);
    const ranges = await prisma.marketDailyBar.groupBy({
      by: ["symbol"],
      where: { adjustedAsOf: readOn, symbol: { in: list } },
      _min: { date: true },
      _max: { date: true },
    });
    for (const r of ranges) {
      if (!r._min.date || !r._max.date) continue;
      out.push({
        symbol: r.symbol,
        readOn: isoDayUtc(readOn),
        oldest: isoDayUtc(r._min.date),
        newest: isoDayUtc(r._max.date),
      });
    }
  }
  return out;
}

/**
 * @param write   false in a dry run: re-adjusted symbols are found and listed, nothing is written.
 * @param pauseMs wait before each request to the feed, for a run that makes hundreds.
 */
export function reconcileDeps(
  prisma: PrismaClient,
  write: boolean,
  options: { pauseMs?: number } = {}
): ReconcileDeps {
  const pause = () =>
    options.pauseMs ? new Promise<void>((resolve) => setTimeout(resolve, options.pauseMs)) : Promise.resolve();
  return {
    candidates: (scope) => adjustmentCandidates(prisma, scope),
    storedSessions: async () =>
      (
        // groupBy, not `distinct`: Prisma applies that one itself, after reading every row.
        await prisma.marketDailyBar.groupBy({ by: ["date"], orderBy: { date: "asc" } })
      ).map((r) => isoDayUtc(r.date)),
    storedAdCloses: (session) =>
      prisma.marketDailyBar.findMany({
        where: { date: parseSessionDateUtc(session) },
        select: { symbol: true, adClose: true },
      }),
    storedDates: async (symbol) =>
      (
        await prisma.marketDailyBar.findMany({
          where: { symbol },
          orderBy: { date: "asc" },
          select: { date: true },
        })
      ).map((r) => isoDayUtc(r.date)),
    fetchSession: async (session) => {
      await pause();
      return (await fetchSessionBars(session)).rows;
    },
    fetchHistory: async (symbol, fromDay) => {
      await pause();
      const raw = await finfoGetAllRows(marketBarsBySymbolUrl(symbol, fromDay), net);
      const readAt = new Date();
      return { rows: parseMarketBarsResponse(raw, { symbol }).rows, readAt };
    },
    apply: write ? (plan, readAt) => applyAdjustmentReload(prisma, plan, vnCalendarDay(readAt)) : undefined,
  };
}

/** What the daily import needs: the trading calendar (VNINDEX bars), the table, the feed. */
export function importDeps(prisma: PrismaClient, options: { outOfTime?: () => boolean } = {}): MarketBarImportDeps {
  return {
    recentTradingDays: async (upTo, count) =>
      (
        await prisma.indexDailyBar.findMany({
          where: { symbol: "VNINDEX", date: { lte: parseSessionDateUtc(upTo) } },
          orderBy: { date: "desc" },
          take: count,
          select: { date: true },
        })
      ).map((r) => isoDayUtc(r.date)),
    sessionsWithRows: async (sessions) =>
      new Set(
        (
          await prisma.marketDailyBar.groupBy({
            by: ["date"],
            where: { date: { in: sessions.map((s) => parseSessionDateUtc(s)) } },
          })
        ).map((r) => isoDayUtc(r.date))
      ),
    fetchSession: fetchSessionBars,
    write: (records, { onlyIfEmpty }) => writeMarketBarSession(prisma, records, { onlyIfEmpty }),
    outOfTime: options.outOfTime,
  };
}

export function arg(name: string): string | undefined {
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
