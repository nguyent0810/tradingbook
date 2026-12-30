import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { MEMORY_BAR_WINDOW, computeAndPersistMarketMemory, loadMarketMemory } from "./market-memory-store";

type Bar = { date: Date; open: number; high: number; low: number; close: number; volume: number };
type Query = { where: { date: { lte: Date; gte?: Date } }; orderBy: { date: "asc" | "desc" }; take: number };

const at = (i: number) => new Date(Date.UTC(2020, 0, 1) + i * 86_400_000);
const bar = (i: number, close: number): Bar => ({ date: at(i), open: close, high: close, low: close, close, volume: 1 });

/** Filter, sort, limit: what the database does. */
const run = (rows: Bar[], q: Query) =>
  rows
    .filter((r) => r.date <= q.where.date.lte && (!q.where.date.gte || r.date >= q.where.date.gte))
    .sort((a, b) => (q.orderBy.date === "asc" ? 1 : -1) * (a.date.getTime() - b.date.getTime()))
    .slice(0, q.take);

function fakeDb(stock: Bar[], index: Bar[]) {
  const rows: { sessionDate: Date; memoryJson: unknown }[] = [];
  const prisma = {
    indexDailyBar: { findMany: async (q: Query) => run(index, q) },
    stockSymbol: { findUnique: async () => ({ id: "s1" }) },
    stockDailyBar: { findMany: async (q: Query) => run(stock, q) },
    marketMemoryDaily: {
      upsert: async ({ create }: { create: { sessionDate: Date; memoryJson: unknown } }) => void rows.push(create),
      findFirst: async ({ where }: { where: { sessionDate: { lt: Date } } }) =>
        rows.filter((r) => r.sessionDate < where.sessionDate.lt).at(-1) ?? null,
    },
  } as unknown as PrismaClient;
  return { prisma, rows };
}

/** Falls for the first 500 sessions, rises for the last 500, and falls again after the session. */
const close = (i: number) => (i < 500 ? 1000 - i : i < 1000 ? 500 + (i - 500) * 4 : 1);
const all = Array.from({ length: 1010 }, (_, i) => bar(i, close(i)));
const SESSION = at(999);

describe("market memory", () => {
  it("is computed on the newest bars up to the session, not the oldest on record nor later ones", async () => {
    const { prisma } = fakeDb(all, all);
    const memory = await computeAndPersistMarketMemory(prisma, SESSION, ["AAA"]);
    // The oldest 400 sessions only fell: no trend record, persistence 0.
    expect(memory.trendPersistence).toBe(1);
    expect(memory.byStyle.trend?.byRegime.Bull?.n).toBeGreaterThan(300);
    expect(memory.byStyle.trend?.byRegime.Bear).toBeUndefined();
  });

  it("a symbol with few bars does not reach back past the index window", async () => {
    // Traded on the first 300 sessions and the last 70 only.
    const { prisma } = fakeDb(all.filter((_, i) => i < 300 || i >= 930), all);
    const memory = await computeAndPersistMarketMemory(prisma, SESSION, ["AAA"]);
    expect(memory.byStyle.trend?.sampleSize).toBeLessThanOrEqual(70);
  });

  it("a row from before the fix is not read; one written since is, from the next session on", async () => {
    const { prisma, rows } = fakeDb(all, all);
    rows.push({ sessionDate: at(998), memoryJson: { asOfSession: "x", byStyle: { trend: {} }, marketChurnScore: 0.5, trendPersistence: 0.433 } });
    expect(await loadMarketMemory(prisma, SESSION)).toBeNull();
    await computeAndPersistMarketMemory(prisma, SESSION, ["AAA"]);
    expect(await loadMarketMemory(prisma, SESSION)).toBeNull();
    expect((await loadMarketMemory(prisma, at(1000)))?.trendPersistence).toBe(1);
    expect(MEMORY_BAR_WINDOW).toBe(400);
  });
});
