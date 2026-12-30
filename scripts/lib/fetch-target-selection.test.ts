import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { selectFetchTargets } from "./fetch-target-selection";

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("selectFetchTargets", () => {
  it("lists symbols with no bars or an old last bar, reading one row per symbol", async () => {
    const prisma = {
      indexDailyBar: { findFirst: async () => ({ date: D("2026-12-29") }) },
      stockSymbol: {
        findMany: async () => ["AAA", "BBB", "CCC"].map((symbol) => ({ id: `id-${symbol}`, symbol, active: true })),
      },
      stockDailyBar: {
        groupBy: async () => [
          { symbolId: "id-AAA", _count: { _all: 2600 }, _max: { date: D("2026-12-29") } },
          { symbolId: "id-BBB", _count: { _all: 900 }, _max: { date: D("2026-12-26") } },
        ],
        findMany: async () => {
          throw new Error("must not read the bars themselves");
        },
      },
    };
    const out = await selectFetchTargets(prisma as never, { activeOnly: true, includeRetrySymbols: ["aaa"] });
    expect(out.rows).toEqual([
      { symbol: "BBB", reason: "stale_session", latestBarDay: "2026-12-26", barCount: 900 },
      { symbol: "CCC", reason: "missing_bars", latestBarDay: null, barCount: 0 },
    ]);
    expect(out.fetchTargets).toEqual(["AAA", "BBB", "CCC"]);
    expect(out.alignedCount).toBe(1);
  });
});

describe("Prisma's `distinct`", () => {
  // It is applied after every row was read. On a price table that is hundreds of
  // thousands of rows for a handful of values: use groupBy.
  it("is not used by the import's helpers", () => {
    const files = readdirSync(__dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files).toContain("market-bars-io.ts");
    for (const f of files) {
      expect(readFileSync(path.join(__dirname, f), "utf8"), f).not.toMatch(/\bdistinct:/);
    }
  });
});
