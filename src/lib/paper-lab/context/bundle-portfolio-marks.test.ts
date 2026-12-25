import { expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { buildContextBundlesForUniverse } from "@/lib/paper-lab/context/build-market-context-bundle";

const DAY = Date.UTC(2026, 11, 24);

/** 80 bars, all at `close`, the last on the session. */
const bars = (close: number) =>
  Array.from({ length: 80 }, (_, i) => ({ date: new Date(DAY - i * 86_400_000), open: close, high: close, low: close, close, volume: 1_000_000 }));
const CLOSE: Record<string, number> = { AAA: 30, BBB: 50 };

/** Holds 100 AAA bought at 20 and 100 BBB bought at 40; every other table is empty. */
function fakePrisma(): PrismaClient {
  const positions = ["AAA", "BBB"].map((symbol) => ({
    id: symbol, symbol, status: "OPEN", quantity: 100, avgEntryKvnd: CLOSE[symbol]! - 10,
    stopLossKvnd: 1, takeProfitKvnd: 99, riskAmountVnd: BigInt(0), openedAt: new Date(DAY - 5 * 86_400_000),
  }));
  const empty = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0 };
  const tables: Record<string, unknown> = {
    stockSymbol: {
      findUnique: async ({ where }: { where: { symbol?: string } }) =>
        where.symbol ? { id: where.symbol, symbol: where.symbol, exchange: "HOSE", name: where.symbol, bars: bars(CLOSE[where.symbol]!) } : null,
    },
    indexDailyBar: { ...empty, findMany: async () => bars(1000) },
    paperPortfolio: {
      findUnique: async () => ({ id: "pf", positions: [] }),
      findUniqueOrThrow: async () => ({ id: "pf", agentId: "a", cashVnd: BigInt(1_000_000), positions }),
    },
  };
  return new Proxy({}, { get: (_t, key: string) => (key === "then" ? undefined : (tables[key] ?? empty)) }) as PrismaClient;
}

it("every bundle of a session shows the same portfolio, the first one included", async () => {
  const bundles = await buildContextBundlesForUniverse(fakePrisma(), new Date(DAY), "a", ["AAA", "BBB"], new Map(Object.entries(CLOSE)));
  // 1m cash + 3m of AAA + 5m of BBB. The first bundle used to put BBB at its entry: 8m.
  expect(bundles.map((b) => b.portfolioState.navVnd)).toEqual([9_000_000, 9_000_000]);
});
