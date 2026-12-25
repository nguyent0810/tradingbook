import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { loadBarsFrom, loadLatestCloses, loadRangeAsOf, sessionUniverseMode } from "./session-prices";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const DAY = d("2026-12-25");

afterEach(() => vi.unstubAllEnvs());

describe("sessionUniverseMode", () => {
  const mode = (row: unknown) =>
    sessionUniverseMode({ paperLabSessionRun: { findUnique: async () => row } } as unknown as PrismaClient, DAY);

  it("a completed session says it itself, whatever the switch is now", async () => {
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    expect(await mode({ status: "COMPLETED", contextSchemaVersion: "2.1.0", summaryJson: { universeMode: "scan" } })).toBe("scan");
    expect(await mode({ status: "COMPLETED", contextSchemaVersion: "2.1.0", summaryJson: {} })).toBe("scan");
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "");
    expect(await mode({ status: "COMPLETED", contextSchemaVersion: "2.2.0", summaryJson: { universeMode: "free" } })).toBe("free");
    expect(await mode({ status: "COMPLETED", contextSchemaVersion: "2.2.0", summaryJson: null })).toBe("free");
  });

  it("a session not completed yet follows the switch", async () => {
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    expect(await mode(null)).toBe("free");
    expect(await mode({ status: "STARTED", contextSchemaVersion: null, summaryJson: null })).toBe("free");
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "");
    expect(await mode(null)).toBe("scan");
  });
});

describe("loadLatestCloses", () => {
  it("a free session reads market_daily_bars: a stock outside the scanner's symbols has its close", async () => {
    let sql = "";
    const prisma = {
      $queryRaw: async (parts: TemplateStringsArray) => ((sql = parts.join("?")), [{ symbol: "KLB", close: 17.2 }]),
      stockSymbol: { findMany: async () => { throw new Error("not the scanner's table"); } },
    } as unknown as PrismaClient;
    expect(await loadLatestCloses(prisma, ["KLB", "KLB"], DAY, "free")).toEqual(new Map([["KLB", 17.2]]));
    expect(sql).toContain("market_daily_bars");
  });

  it("a scanner session reads stock_daily_bars as before", async () => {
    let sql = "";
    const prisma = {
      stockSymbol: { findMany: async () => [{ id: "1", symbol: "FPT" }] },
      $queryRaw: async (parts: TemplateStringsArray) => ((sql = parts.join("?")), [{ symbol_id: "1", close: 95 }]),
    } as unknown as PrismaClient;
    expect(await loadLatestCloses(prisma, ["FPT", "KLB"], DAY, "scan")).toEqual(new Map([["FPT", 95]]));
    expect(sql).toContain("stock_daily_bars");
  });
});

describe("bars around a trade", () => {
  // 2-for-1 split on the 28th: raw halves, adjusted does not move.
  const rows = [
    { date: d("2026-12-25"), close: 100, adHigh: 51, adLow: 49, adClose: 50 },
    { date: d("2026-12-28"), close: 52, adHigh: 53, adLow: 50, adClose: 52 },
  ];
  const prisma = { marketDailyBar: { findMany: async () => rows } } as unknown as PrismaClient;

  it("are in the price of the first session: a split is not a fall", async () => {
    const bars = await loadBarsFrom(prisma, "KLB", DAY, 5, "free");
    expect(bars.map((b) => b.close)).toEqual([100, 104]);
    expect(bars[1]).toMatchObject({ high: 106, low: 100 });
  });

  it("no bar on the session itself: none, not the next one instead", async () => {
    expect(await loadBarsFrom(prisma, "KLB", d("2026-12-24"), 5, "free")).toEqual([]);
    const scan = { stockDailyBar: { findMany: async () => rows } } as unknown as PrismaClient;
    expect(await loadBarsFrom(scan, "FPT", d("2026-12-24"), 5, "scan")).toEqual([]);
  });

  it("nothing after `through` is asked for", async () => {
    const asked: unknown[] = [];
    const table = { findMany: async ({ where }: { where: { date: unknown } }) => (asked.push(where.date), rows) };
    const db = { marketDailyBar: table, stockDailyBar: table } as unknown as PrismaClient;
    await loadBarsFrom(db, "KLB", DAY, 5, "free", d("2026-12-26"));
    await loadBarsFrom(db, "KLB", DAY, 5, "scan", d("2026-12-26"));
    await loadBarsFrom(db, "KLB", DAY, 5, "free");
    expect(asked).toEqual([{ gte: DAY, lte: d("2026-12-26") }, { gte: DAY, lte: d("2026-12-26") }, { gte: DAY }]);
  });

  it("the entry day's range is in the price of the exit session", async () => {
    expect(await loadRangeAsOf(prisma, "KLB", DAY, d("2026-12-28"), "free")).toEqual({ low: 49, high: 51 });
    expect(await loadRangeAsOf(prisma, "KLB", DAY, d("2026-12-29"), "free")).toBeNull();
  });
});
