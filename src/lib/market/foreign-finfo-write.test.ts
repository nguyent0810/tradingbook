import { describe, expect, it } from "vitest";
import { FINFO_FOREIGN_SOURCE } from "@/lib/market/foreign-finfo";
import type { FinfoImportPlan, FinfoImportRow } from "@/lib/market/foreign-finfo-import";
import { writeFinfoImport } from "@/lib/market/foreign-finfo-write";
import { makeFakeForeignDb, type StoredForeignRow } from "@/lib/market/foreign-finfo-write.test-helper";

const SESSION = "2026-12-21";
const SESSION_DATE = new Date("2026-12-21T00:00:00.000Z");

function planRow(symbol: string, buy: number): FinfoImportRow {
  return {
    symbolId: `id-${symbol}`,
    symbol,
    sessionDate: SESSION_DATE,
    buyVolume: buy,
    sellVolume: 10,
    netVolume: buy - 10,
    buyValueVnd: buy * 25_000,
    sellValueVnd: 250_000,
    netValueVnd: (buy - 10) * 25_000,
    source: FINFO_FOREIGN_SOURCE,
    captureMethod: "VNDIRECT_FINFO_EOD",
    capturedAt: new Date("2026-12-21T11:30:00.000Z"),
    dataQuality: "OK",
  };
}

function plan(rows: FinfoImportRow[]): FinfoImportPlan {
  return {
    sessionDate: SESSION,
    rows,
    missingFromSource: [],
    unknownSymbols: [],
    qualityCounts: { OK: rows.length, ALL_ZERO: 0, PARTIAL: 0, ERROR: 0 },
    activeHoseInstruments: 200,
  };
}

function stored(symbol: string, captureMethod: string, buy: number): StoredForeignRow {
  return {
    id: `old-${symbol}`,
    symbolId: `id-${symbol}`,
    sessionDate: SESSION_DATE,
    captureMethod,
    source: captureMethod === "VNDIRECT_FINFO_EOD" ? "vndirect:finfo" : "vnstock:VCI",
    buyVolume: buy,
  };
}

describe("writeFinfoImport", () => {
  it("stores a new session in one transaction", async () => {
    const { prisma, state } = makeFakeForeignDb();
    const result = await writeFinfoImport(prisma, plan([planRow("AAA", 100), planRow("BBB", 200)]));
    expect(result).toMatchObject({ created: 2, updated: 0 });
    expect(state.transactions).toBe(1);
    expect(state.rows.map((r) => r.symbolId).sort()).toEqual(["id-AAA", "id-BBB"]);
  });

  it("leaves nothing behind when the connection drops part-way", async () => {
    // AAA exists (an earlier finfo run), BBB and CCC are new: createMany is the
    // first write, the update of AAA the second, and that one fails.
    const { prisma, state } = makeFakeForeignDb([stored("AAA", "VNDIRECT_FINFO_EOD", 1)], { failOnWrite: 2 });
    await expect(
      writeFinfoImport(prisma, plan([planRow("AAA", 100), planRow("BBB", 200), planRow("CCC", 300)]))
    ).rejects.toThrow("connection lost");
    // Not a half session: the one row from before, unchanged.
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({ symbolId: "id-AAA", buyVolume: 1 });
  });

  it("refreshes rows an earlier finfo run stored for the session", async () => {
    const { prisma, state } = makeFakeForeignDb([stored("AAA", "VNDIRECT_FINFO_EOD", 1)]);
    const result = await writeFinfoImport(prisma, plan([planRow("AAA", 100), planRow("BBB", 200)]));
    expect(result).toMatchObject({ created: 1, updated: 1 });
    expect(state.rows.find((r) => r.symbolId === "id-AAA")).toMatchObject({ buyVolume: 100 });
  });

  it("never changes a row the VCI price board stored", async () => {
    const { prisma, state } = makeFakeForeignDb([
      stored("AAA", "PRICE_BOARD_EOD_SNAPSHOT", 1),
      stored("BBB", "VNDIRECT_FINFO_EOD", 2),
    ]);
    const result = await writeFinfoImport(
      prisma,
      plan([planRow("AAA", 100), planRow("BBB", 200), planRow("CCC", 300)])
    );
    expect(result).toEqual({ created: 1, updated: 1, keptFromOtherFeed: ["AAA"] });
    // The VCI row keeps its figures, its source and its capture method.
    expect(state.rows.find((r) => r.symbolId === "id-AAA")).toMatchObject({
      buyVolume: 1,
      source: "vnstock:VCI",
      captureMethod: "PRICE_BOARD_EOD_SNAPSHOT",
    });
    expect(state.rows.find((r) => r.symbolId === "id-BBB")).toMatchObject({ buyVolume: 200 });
  });

  it("does not overwrite a row another feed took between the read and the write", async () => {
    // Read as a finfo row; by the time of the update it is a price-board row.
    const { prisma, state } = makeFakeForeignDb([stored("AAA", "VNDIRECT_FINFO_EOD", 1), stored("BBB", "VNDIRECT_FINFO_EOD", 2)], {
      afterRead: (rows) => {
        const row = rows.find((r) => r.symbolId === "id-AAA")!;
        row.captureMethod = "PRICE_BOARD_EOD_SNAPSHOT";
        row.source = "vnstock:VCI";
        row.buyVolume = 7;
      },
    });
    const result = await writeFinfoImport(prisma, plan([planRow("AAA", 100), planRow("BBB", 200)]));
    expect(result).toEqual({ created: 0, updated: 1, keptFromOtherFeed: ["AAA"] });
    expect(state.rows.find((r) => r.symbolId === "id-AAA")).toMatchObject({
      buyVolume: 7,
      source: "vnstock:VCI",
      captureMethod: "PRICE_BOARD_EOD_SNAPSHOT",
    });
    expect(state.rows.find((r) => r.symbolId === "id-BBB")).toMatchObject({ buyVolume: 200 });
  });
});
