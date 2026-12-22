import { describe, expect, it } from "vitest";
import { FINFO_FOREIGN_SOURCE, type FinfoForeignRow } from "@/lib/market/foreign-finfo";
import { FINFO_CAPTURE_METHOD, type FinfoForeignFile } from "@/lib/market/foreign-finfo-fetch";
import {
  FinfoImportRefused,
  parseFinfoForeignFile,
  parseSymbolsFile,
  planFinfoImport,
} from "@/lib/market/foreign-finfo-import";

const SESSION = "2026-12-21";
/** The evening after the session: settled. */
const NOW = new Date("2026-12-21T11:30:00.000Z");

function row(symbol: string, buy: number, sell: number, floor = "HOSE"): FinfoForeignRow {
  return {
    symbol,
    floor,
    buyVolume: buy,
    sellVolume: sell,
    netVolume: buy - sell,
    buyValueVnd: buy * 25_000,
    sellValueVnd: sell * 25_000,
    netValueVnd: (buy - sell) * 25_000,
  };
}

/** 30 active HOSE symbols (A00..A29) plus whatever is added. */
function file(extra: FinfoForeignRow[] = [], session = SESSION): FinfoForeignFile {
  const rows = [
    ...Array.from({ length: 30 }, (_, i) => row(`A${String(i).padStart(2, "0")}`, 1000 + i, 500)),
    ...extra,
  ];
  return {
    meta: {
      source: FINFO_FOREIGN_SOURCE,
      captureMethod: FINFO_CAPTURE_METHOD,
      sessionDate: session,
      fetchedAt: "2026-12-21T11:20:00.000Z",
      rowCount: rows.length,
      activeHoseInstruments: 30,
    },
    rows,
  };
}

const ids = (symbols: string[]) => new Map(symbols.map((s) => [s, `id-${s}`]));

describe("planFinfoImport", () => {
  it("stores the wanted symbols with the finfo source and capture method", () => {
    const plan = planFinfoImport({
      file: file([row("FPT", 8000, 3000)]),
      wanted: ["fpt", "A00"],
      symbolIds: ids(["FPT", "A00"]),
      now: NOW,
      expectSession: SESSION,
    });

    expect(plan.rows.map((r) => r.symbol)).toEqual(["A00", "FPT"]);
    expect(plan.rows[1]).toMatchObject({
      symbolId: "id-FPT",
      sessionDate: new Date("2026-12-21T00:00:00.000Z"),
      buyVolume: 8000,
      sellVolume: 3000,
      netVolume: 5000,
      netValueVnd: 125_000_000,
      source: "vndirect:finfo",
      captureMethod: "VNDIRECT_FINFO_EOD",
      capturedAt: new Date("2026-12-21T11:20:00.000Z"),
      dataQuality: "OK",
    });
  });

  it("does not store instruments nobody asked for", () => {
    const plan = planFinfoImport({
      file: file([row("FPT", 1, 1)]),
      wanted: ["FPT"],
      symbolIds: ids(["FPT", "A00", "A01"]),
      now: NOW,
    });
    expect(plan.rows).toHaveLength(1);
  });

  it("never creates a symbol: a wanted symbol the database does not have is skipped", () => {
    const plan = planFinfoImport({
      file: file([row("NEWCO", 10, 0)]),
      wanted: ["NEWCO", "A00"],
      symbolIds: ids(["A00"]),
      now: NOW,
    });
    expect(plan.rows.map((r) => r.symbol)).toEqual(["A00"]);
    expect(plan.unknownSymbols).toEqual(["NEWCO"]);
  });

  it("writes nothing, not a zero, for a wanted symbol the feed does not list", () => {
    const plan = planFinfoImport({
      file: file(),
      wanted: ["A00", "GONE"],
      symbolIds: ids(["A00", "GONE"]),
      now: NOW,
    });
    expect(plan.rows.map((r) => r.symbol)).toEqual(["A00"]);
    expect(plan.missingFromSource).toEqual(["GONE"]);
  });

  it("keeps a symbol with no foreign trade on a day the feed has data, as ALL_ZERO", () => {
    const plan = planFinfoImport({
      file: file([row("QUIET", 0, 0, "HNX")]),
      wanted: ["QUIET"],
      symbolIds: ids(["QUIET"]),
      now: NOW,
    });
    expect(plan.rows[0]).toMatchObject({ symbol: "QUIET", dataQuality: "ALL_ZERO" });
    expect(plan.qualityCounts).toMatchObject({ ALL_ZERO: 1, OK: 0 });
  });

  it("refuses a session on which the whole feed is zero, even if the file exists", () => {
    const hole = file();
    hole.rows = hole.rows.map((r) => row(r.symbol, 0, 0));

    expect(() =>
      planFinfoImport({ file: hole, wanted: ["A00"], symbolIds: ids(["A00"]), now: NOW })
    ).toThrow(FinfoImportRefused);
    try {
      planFinfoImport({ file: hole, wanted: ["A00"], symbolIds: ids(["A00"]), now: NOW });
    } catch (error) {
      expect((error as FinfoImportRefused).refusal).toBe("all_zero_session");
    }
  });

  it("refuses a session that is still open when the importer runs", () => {
    // 13:00 ICT on the session day.
    const midSession = new Date("2026-12-21T06:00:00.000Z");
    expect(() =>
      planFinfoImport({ file: file(), wanted: ["A00"], symbolIds: ids(["A00"]), now: midSession })
    ).toThrow(/session_in_progress/);
  });

  it("refuses a file fetched while its session was open, however late it is imported", () => {
    // Fetched at 14:00 ICT on the session day: running totals. Imported that evening.
    const early = file();
    early.meta.fetchedAt = "2026-12-21T07:00:00.000Z";
    try {
      planFinfoImport({ file: early, wanted: ["A00"], symbolIds: ids(["A00"]), now: NOW });
      expect.unreachable("a file of running totals must be refused");
    } catch (error) {
      expect(error).toBeInstanceOf(FinfoImportRefused);
      expect((error as FinfoImportRefused).refusal).toBe("session_in_progress");
      expect((error as Error).message).toMatch(/fetched at 2026-12-21T07:00:00.000Z/);
    }
  });

  it("accepts a file fetched after 15:30 ICT of its session", () => {
    const settled = file();
    settled.meta.fetchedAt = "2026-12-21T08:31:00.000Z";
    expect(planFinfoImport({ file: settled, wanted: ["A00"], symbolIds: ids(["A00"]), now: NOW }).rows).toHaveLength(1);
  });

  it("refuses a file for another session than the one expected", () => {
    expect(() =>
      planFinfoImport({
        file: file(),
        wanted: ["A00"],
        symbolIds: ids(["A00"]),
        now: NOW,
        expectSession: "2026-12-22",
      })
    ).toThrow("Session mismatch: file holds 2026-12-21, expected 2026-12-22");
  });
});

describe("parseFinfoForeignFile", () => {
  it("accepts what the fetch script writes", () => {
    const f = file();
    expect(parseFinfoForeignFile(JSON.parse(JSON.stringify(f)))).toEqual(f);
  });

  it("rejects a price-board snapshot file", () => {
    expect(() =>
      parseFinfoForeignFile({ meta: { source: "vnstock:VCI" }, rows: [] })
    ).toThrow("Invalid meta.source");
  });

  it("rejects a row with a figure that is not a number", () => {
    const f = JSON.parse(JSON.stringify(file())) as { rows: Record<string, unknown>[] };
    f.rows[3]!.sellValueVnd = null;
    expect(() => parseFinfoForeignFile(f)).toThrow("Invalid row 3 (A03): sellValueVnd is not a number");
  });
});

describe("parseSymbolsFile", () => {
  it("reads strings or objects, upper-cased and without repeats", () => {
    expect(parseSymbolsFile({ symbols: ["fpt", { symbol: "HPG" }, "FPT "] })).toEqual(["FPT", "HPG"]);
  });

  it("rejects a file without a symbols list", () => {
    expect(() => parseSymbolsFile({ items: [] })).toThrow("Invalid symbols file");
  });
});
