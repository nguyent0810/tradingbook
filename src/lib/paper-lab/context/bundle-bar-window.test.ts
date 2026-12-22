import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  BUNDLE_BAR_WINDOW,
  loadBundleBars,
} from "@/lib/paper-lab/context/build-market-context-bundle";

type Bar = { date: Date; open: number; high: number; low: number; close: number; volume: number };

const DAY = 86_400_000;
const FIRST = Date.UTC(2025, 0, 1);

/** `count` consecutive days from 2025-01-01; close = 10 + index. */
function series(count: number): Bar[] {
  return Array.from({ length: count }, (_, i) => ({
    date: new Date(FIRST + i * DAY),
    open: 10 + i,
    high: 11 + i,
    low: 9 + i,
    close: 10 + i,
    volume: 1000,
  }));
}

type BarQuery = {
  where: { date: { lte: Date } };
  orderBy: { date: "asc" | "desc" };
  take: number;
};

/** Answers the two bar queries the way the database does: filter, sort, limit. */
function runQuery(rows: Bar[], query: BarQuery): Bar[] {
  const filtered = rows.filter((r) => r.date.getTime() <= query.where.date.lte.getTime());
  const sorted = [...filtered].sort((a, b) =>
    query.orderBy.date === "asc"
      ? a.date.getTime() - b.date.getTime()
      : b.date.getTime() - a.date.getTime()
  );
  return sorted.slice(0, query.take);
}

function fakePrisma(stockBars: Bar[], indexBars: Bar[]): PrismaClient {
  return {
    stockSymbol: {
      findUnique: async (args: { include: { bars: BarQuery } }) => ({
        id: "sym-1",
        symbol: "AAA",
        exchange: "HOSE",
        name: "AAA",
        bars: runQuery(stockBars, args.include.bars),
      }),
    },
    indexDailyBar: {
      findMany: async (args: BarQuery) => runQuery(indexBars, args),
    },
  } as unknown as PrismaClient;
}

describe("loadBundleBars", () => {
  it("ends at the session bar for a symbol with more history than the window", async () => {
    const bars = series(300);
    const session = bars[299]!.date;

    const loaded = await loadBundleBars(fakePrisma(bars, bars), "AAA", session);

    expect(loaded).not.toBeNull();
    const stockBars = loaded!.stock.bars;
    expect(stockBars).toHaveLength(BUNDLE_BAR_WINDOW);
    // The evaluation bar is the last one. It used to be bar 200 of 300.
    expect(stockBars.at(-1)!.date).toEqual(session);
    expect(stockBars.at(-1)!.close).toBe(309);
    expect(stockBars.at(-2)!.close).toBe(308);
    expect(stockBars[0]!.close).toBe(110);
    expect(loaded!.indexBars.at(-1)!.date).toEqual(session);
    expect(loaded!.indexBars[0]!.date).toEqual(bars[100]!.date);
  });

  it("returns the bars oldest first", async () => {
    const bars = series(300);
    const loaded = await loadBundleBars(fakePrisma(bars, bars), "AAA", bars[299]!.date);

    for (const list of [loaded!.stock.bars, loaded!.indexBars]) {
      for (let i = 1; i < list.length; i += 1) {
        expect(list[i]!.date.getTime()).toBeGreaterThan(list[i - 1]!.date.getTime());
      }
    }
  });

  it("never reads past the session", async () => {
    const bars = series(300);
    const session = bars[249]!.date;

    const loaded = await loadBundleBars(fakePrisma(bars, bars), "AAA", session);

    expect(loaded!.stock.bars.at(-1)!.date).toEqual(session);
    expect(loaded!.stock.bars[0]!.date).toEqual(bars[50]!.date);
    expect(loaded!.indexBars.at(-1)!.date).toEqual(session);
  });

  it("returns every bar, in order, for a symbol with less history than the window", async () => {
    const bars = series(40);
    const loaded = await loadBundleBars(fakePrisma(bars, series(300)), "AAA", bars[39]!.date);

    expect(loaded!.stock.bars.map((b) => b.close)).toEqual(bars.map((b) => b.close));
  });

  it("returns null when the symbol has no bar up to the session", async () => {
    const bars = series(10);
    const before = new Date(FIRST - DAY);
    expect(await loadBundleBars(fakePrisma(bars, bars), "AAA", before)).toBeNull();
  });
});
