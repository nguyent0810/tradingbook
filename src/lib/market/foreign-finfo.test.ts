import { describe, expect, it } from "vitest";
import {
  FINFO_MIN_ACTIVE_HOSE_STOCKS,
  FinfoFormatError,
  evaluateFinfoSession,
  finfoForeignUrl,
  parseFinfoForeignResponse,
  type FinfoForeignRow,
} from "@/lib/market/foreign-finfo";

const SESSION = "2026-12-21";

/** A row as the API returns it (FPT, 2026-12-21, real figures). */
function apiRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    code: "FPT",
    type: "STOCK",
    tradingDate: SESSION,
    floor: "HOSE",
    buyVal: 148438810000,
    sellVal: 34841840000,
    netVal: 113596970000,
    buyVol: 3150380,
    sellVol: 739133,
    netVol: 2411247,
    totalRoom: 924006547,
    currentRoom: 430399911,
    ...overrides,
  };
}

const body = (data: unknown[], totalElements = data.length) => ({
  data,
  currentPage: 1,
  size: 5000,
  totalElements,
  totalPages: 1,
});

describe("finfoForeignUrl", () => {
  it("asks for one session with a page large enough for every instrument", () => {
    expect(finfoForeignUrl(SESSION)).toBe(
      "https://api-finfo.vndirect.com.vn/v4/foreigns?q=tradingDate:2026-12-21&size=5000"
    );
  });

  it("rejects anything that is not a plain date", () => {
    expect(() => finfoForeignUrl("2026-12-21~code:FPT")).toThrow("Invalid session date");
  });
});

describe("parseFinfoForeignResponse", () => {
  it("maps a stock row to shares and VND", () => {
    expect(parseFinfoForeignResponse(body([apiRow()]), SESSION)).toEqual([
      {
        symbol: "FPT",
        floor: "HOSE",
        buyVolume: 3150380,
        sellVolume: 739133,
        netVolume: 2411247,
        buyValueVnd: 148438810000,
        sellValueVnd: 34841840000,
        netValueVnd: 113596970000,
      },
    ]);
  });

  it("keeps stocks and ETFs and drops indexes, warrants, bonds and futures", () => {
    const rows = parseFinfoForeignResponse(
      body([
        apiRow(),
        apiRow({ code: "E1VFVN30", type: "ETF" }),
        // The index row has no room fields, exactly as served.
        { code: "VNINDEX", type: "INDEX", tradingDate: SESSION, floor: "HOSE", buyVal: 1, sellVal: 1, netVal: 0, buyVol: 1, sellVol: 1, netVol: 0 },
        apiRow({ code: "CFPT2601", type: "CW" }),
        apiRow({ code: "VN30F1M", type: "FU", floor: "HNX" }),
        apiRow({ code: "TCB124001", type: "BOND", floor: "HNX" }),
      ]),
      SESSION
    );
    expect(rows.map((r) => r.symbol)).toEqual(["FPT", "E1VFVN30"]);
  });

  it("accepts a day with no rows", () => {
    expect(parseFinfoForeignResponse(body([]), SESSION)).toEqual([]);
  });

  it.each([
    ["a body that is not the expected object", [] as unknown],
    ["a missing data array", { totalElements: 0 }],
    ["a missing totalElements", { data: [] }],
  ])("throws on %s", (_name, raw) => {
    expect(() => parseFinfoForeignResponse(raw, SESSION)).toThrow(FinfoFormatError);
  });

  it("throws when the page holds fewer rows than exist", () => {
    expect(() => parseFinfoForeignResponse(body([apiRow()], 2741), SESSION)).toThrow(
      "got 1 of 2741 rows"
    );
  });

  it("throws when a row belongs to another day", () => {
    expect(() =>
      parseFinfoForeignResponse(body([apiRow({ tradingDate: "2026-12-18" })]), SESSION)
    ).toThrow("row is dated 2026-12-18, not 2026-12-21");
  });

  it.each([
    ["a renamed column", { buyVol: undefined, buyVolume: 3150380 }, "field buyVol"],
    ["a figure sent as text", { sellVal: "34841840000" }, "field sellVal"],
    ["a null figure", { netVol: null }, "field netVol"],
    ["a negative volume", { buyVol: -1, netVol: -739134 }, "negative buy or sell figure"],
    ["net volume that is not buy minus sell", { netVol: 1 }, "netVol is not buyVol - sellVol"],
    ["net value that is not buy minus sell", { netVal: 1 }, "netVal is not buyVal - sellVal"],
  ])("throws on %s", (_name, overrides, message) => {
    expect(() => parseFinfoForeignResponse(body([apiRow(overrides)]), SESSION)).toThrow(message);
  });

  it("throws when a symbol appears twice", () => {
    expect(() => parseFinfoForeignResponse(body([apiRow(), apiRow()]), SESSION)).toThrow(
      "FPT: more than one row"
    );
  });
});

describe("evaluateFinfoSession", () => {
  const row = (symbol: string, buyVolume: number, floor = "HOSE"): FinfoForeignRow => ({
    symbol,
    floor,
    buyVolume,
    sellVolume: 0,
    netVolume: buyVolume,
    buyValueVnd: buyVolume * 10_000,
    sellValueVnd: 0,
    netValueVnd: buyVolume * 10_000,
  });
  const active = (count: number, floor = "HOSE") =>
    Array.from({ length: count }, (_, i) => row(`S${floor}${i}`, 100, floor));
  // 2026-12-21 16:00 ICT
  const afterClose = new Date("2026-12-21T09:00:00.000Z");

  it("accepts a settled session with ordinary foreign activity", () => {
    expect(evaluateFinfoSession(active(226), SESSION, afterClose)).toEqual({
      ok: true,
      activeHoseStocks: 226,
    });
  });

  it("refuses today's running totals before 15:30 ICT and accepts them from 15:30", () => {
    const at1529 = new Date("2026-12-21T08:29:00.000Z");
    const at1530 = new Date("2026-12-21T08:30:00.000Z");
    expect(evaluateFinfoSession(active(226), SESSION, at1529)).toMatchObject({
      ok: false,
      refusal: "session_in_progress",
    });
    expect(evaluateFinfoSession(active(226), SESSION, at1530)).toMatchObject({ ok: true });
  });

  it("refuses a date that has not happened", () => {
    expect(evaluateFinfoSession(active(226), "2026-12-22", afterClose)).toMatchObject({
      ok: false,
      refusal: "future_date",
    });
  });

  it("refuses a day with no rows", () => {
    expect(evaluateFinfoSession([], SESSION, afterClose)).toMatchObject({
      ok: false,
      refusal: "no_rows",
    });
  });

  it("refuses a session where every row is zero, as on 2026-08-28", () => {
    const zeros = Array.from({ length: 412 }, (_, i) => row(`Z${i}`, 0));
    expect(evaluateFinfoSession(zeros, SESSION, afterClose)).toMatchObject({
      ok: false,
      refusal: "all_zero_session",
    });
  });

  it("counts HOSE stocks only when judging whether the session has data", () => {
    const rows = [...active(FINFO_MIN_ACTIVE_HOSE_STOCKS - 1), ...active(300, "UPCOM")];
    expect(evaluateFinfoSession(rows, SESSION, afterClose)).toMatchObject({
      ok: false,
      refusal: "all_zero_session",
    });
    expect(
      evaluateFinfoSession(active(FINFO_MIN_ACTIVE_HOSE_STOCKS), SESSION, afterClose)
    ).toMatchObject({ ok: true });
  });
});
