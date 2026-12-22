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
import type { ReconcileDeps } from "../../src/lib/market/market-bars-reconcile";
import { applyAdjustmentReload } from "../../src/lib/market/market-bars-write";
import { isoDayUtc, parseSessionDateUtc } from "../../src/lib/market/session-date";

const net = { fetchImpl: (url: string, init: RequestInit) => fetch(url, init) };

export async function fetchSessionBars(session: string): Promise<ParsedMarketBars> {
  return parseMarketBarsResponse(await finfoGetAllRows(marketBarsByDateUrl(session), net), { date: session });
}

/** @param write false in a dry run: re-adjusted symbols are found and listed, nothing is written. */
export function reconcileDeps(
  prisma: PrismaClient,
  write: boolean,
  now: Date,
  options: { maxSymbols?: number } = {}
): ReconcileDeps {
  return {
    maxSymbols: options.maxSymbols,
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
    fetchSession: async (session) => (await fetchSessionBars(session)).rows,
    fetchHistory: async (symbol, fromDay) =>
      parseMarketBarsResponse(await finfoGetAllRows(marketBarsBySymbolUrl(symbol, fromDay), net), { symbol }).rows,
    apply: write ? (plan) => applyAdjustmentReload(prisma, plan, vnCalendarDay(now)) : undefined,
  };
}

export function arg(name: string): string | undefined {
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
