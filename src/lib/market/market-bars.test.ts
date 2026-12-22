import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  adjustedPriceDiffers,
  findReadjustedSymbols,
  planAdjustmentReload,
} from "@/lib/market/market-bars-adjustment";
import { finfoGetAllRows, finfoGetJson } from "@/lib/market/market-bars-fetch";
import {
  MARKET_BARS_SOURCE,
  MarketBarsFormatError,
  evaluateMarketBarSession,
  marketBarsByDateUrl,
  marketBarsBySymbolUrl,
  parseMarketBarsResponse,
  toMarketBarRecords,
  type MarketBarRow,
} from "@/lib/market/market-bars-finfo";
import { applyAdjustmentReload, writeMarketBarSession } from "@/lib/market/market-bars-write";

/** A row as finfo returns it. */
function feedRow(over: Record<string, unknown> = {}) {
  return {
    code: "FPT",
    date: "2026-12-21",
    time: "15:12:06",
    floor: "HOSE",
    type: "STOCK",
    basicPrice: 47.05,
    ceilingPrice: 50.3,
    floorPrice: 43.8,
    open: 47.05,
    high: 47.5,
    low: 46.9,
    close: 47.05,
    average: 47.127,
    adOpen: 47.05,
    adHigh: 47.5,
    adLow: 46.9,
    adClose: 47.05,
    nmVolume: 6_372_000,
    nmValue: 300_290_490_000,
    ptVolume: 0,
    ptValue: 0,
    ...over,
  };
}

function bar(symbol: string, date: string, over: Partial<MarketBarRow> = {}): MarketBarRow {
  return {
    symbol,
    date,
    floor: "HOSE",
    type: "STOCK",
    open: 30,
    high: 31,
    low: 29,
    close: 30,
    basicPrice: 30,
    ceilingPrice: 32.1,
    floorPrice: 27.9,
    adOpen: 30,
    adHigh: 31,
    adLow: 29,
    adClose: 30,
    nmVolume: 1000,
    nmValue: 30_000_000,
    ptVolume: 0,
    ptValue: 0,
    ...over,
  };
}

/** A whole answer as the parser takes it. */
const feed = (rows: unknown[]) => ({ data: rows, totalElements: rows.length });

/** 16:00 ICT on 21 Dec 2026. */
const EVENING = new Date("2026-12-21T09:00:00.000Z");

describe("finfo stock_prices: urls", () => {
  it("asks for a whole session, or one symbol's history oldest first", () => {
    expect(marketBarsByDateUrl("2026-12-21")).toBe(
      "https://api-finfo.vndirect.com.vn/v4/stock_prices?q=date:2026-12-21&size=3000"
    );
    expect(marketBarsBySymbolUrl("ssi", "2025-10-01")).toBe(
      "https://api-finfo.vndirect.com.vn/v4/stock_prices?q=code:SSI~date:gte:2025-10-01&size=3000&sort=date:asc"
    );
  });

  it("refuses anything that is not a date or a ticker", () => {
    expect(() => marketBarsByDateUrl("21/12/2026")).toThrow();
    expect(() => marketBarsBySymbolUrl("SSI~date:x", "2026-01-01")).toThrow(/ticker/);
  });
});

describe("parseMarketBarsResponse", () => {
  it("keeps the three exchanges and maps the fields", () => {
    const out = parseMarketBarsResponse(
      feed([
        feedRow(),
        feedRow({ code: "SHS", floor: "HNX" }),
        feedRow({ code: "ACV", floor: "UPCOM" }),
        feedRow({ code: "E1VFVN30", type: "ETF" }),
        feedRow({ code: "XAU", floor: "BLOOMBERG", type: "COMMODITY" }),
        feedRow({ code: "VFMVF1", floor: "OTC", type: "IFC" }),
      ]),
      { date: "2026-12-21" }
    );
    expect(out.rows.map((r) => r.symbol)).toEqual(["FPT", "SHS", "ACV", "E1VFVN30"]);
    expect(out.otherFloors).toBe(2);
    expect(out.rows[0]).toEqual({
      symbol: "FPT",
      date: "2026-12-21",
      floor: "HOSE",
      type: "STOCK",
      open: 47.05,
      high: 47.5,
      low: 46.9,
      close: 47.05,
      basicPrice: 47.05,
      ceilingPrice: 50.3,
      floorPrice: 43.8,
      adOpen: 47.05,
      adHigh: 47.5,
      adLow: 46.9,
      adClose: 47.05,
      nmVolume: 6_372_000,
      nmValue: 300_290_490_000,
      ptVolume: 0,
      ptValue: 0,
    });
  });

  it("keeps raw and adjusted prices apart (DIG, 2 January 2024)", () => {
    const out = parseMarketBarsResponse(
      feed([feedRow({ code: "DIG", date: "2024-01-02", close: 26, adClose: 21.208 })]),
      { symbol: "DIG" }
    );
    expect(out.rows[0]).toMatchObject({ close: 26, adClose: 21.208 });
  });

  it("does not store an instrument with no price", () => {
    const out = parseMarketBarsResponse(
      feed([feedRow(), feedRow({ code: "XXX", close: 0, adClose: 0, nmVolume: 0, nmValue: 0 })]),
      { date: "2026-12-21" }
    );
    expect(out.rows).toHaveLength(1);
    expect(out.withoutPrice).toBe(1);
  });

  it("rejects a changed format rather than storing what it cannot read", () => {
    const bad = (data: unknown, expectArg: { date: string } | { symbol: string } = { date: "2026-12-21" }) =>
      expect(() => parseMarketBarsResponse(data, expectArg)).toThrow(MarketBarsFormatError);
    bad({ rows: [] });
    bad(feed([feedRow({ close: "47.05" })]));
    bad(feed([feedRow({ nmVolume: null })]));
    bad(feed([feedRow({ date: "2026-12-18" })]));
    bad(feed([feedRow(), feedRow()]));
    bad(feed([feedRow({ code: "HPG" })]), { symbol: "FPT" });
  });

  it("refuses a session in which a traded instrument has a zero price", () => {
    for (const field of ["open", "high", "low", "close", "adOpen", "adHigh", "adLow", "adClose"]) {
      expect(() =>
        parseMarketBarsResponse(feed([feedRow(), feedRow({ code: "HPG", [field]: 0 })]), { date: "2026-12-21" })
      ).toThrow(new RegExp(`HPG 2026-12-21.*traded.*${field} = 0`));
    }
    // Not traded: an idle instrument with no price is left out, as before,
    // and one with a flat price and no volume is kept.
    const idle = parseMarketBarsResponse(
      feed([
        feedRow(),
        feedRow({ code: "XXX", nmVolume: 0, nmValue: 0, open: 0, high: 0, low: 0, close: 0, adOpen: 0, adHigh: 0, adLow: 0, adClose: 0 }),
        feedRow({ code: "YYY", nmVolume: 0, nmValue: 0 }),
      ]),
      { date: "2026-12-21" }
    );
    expect(idle.rows.map((r) => r.symbol)).toEqual(["FPT", "YYY"]);
    expect(idle.withoutPrice).toBe(1);
  });

  it("refuses an answer that is not known to be whole", () => {
    const refuse = (raw: unknown, message: RegExp) =>
      expect(() => parseMarketBarsResponse(raw, { date: "2026-12-21" })).toThrow(message);
    // A cut-off session: one page of a longer answer.
    refuse({ data: [feedRow()], totalElements: 4000, totalPages: 2 }, /received 1 of 4000 rows/);
    // No count at all: this used to be accepted.
    refuse({ data: [feedRow()] }, /totalElements is missing/);
    refuse({ data: [feedRow()], totalElements: "1", totalPages: "1" }, /totalElements is missing/);
    // More rows than the feed says there are.
    refuse({ data: [feedRow(), feedRow({ code: "HPG" })], totalElements: 1 }, /received 2 of 1 rows/);
    // An empty day is a whole answer.
    expect(parseMarketBarsResponse({ data: [], totalElements: 0 }, { date: "2026-12-21" }).rows).toEqual([]);
  });
});

describe("evaluateMarketBarSession", () => {
  const session = (traded: number) =>
    Array.from({ length: 400 }, (_, i) =>
      bar(`S${String(i).padStart(3, "0")}`, "2026-12-21", { nmVolume: i < traded ? 1000 : 0 })
    );

  it("accepts a settled session that traded", () => {
    expect(evaluateMarketBarSession(session(380), "2026-12-21", EVENING)).toEqual({ ok: true, tradedHose: 380 });
  });

  it("refuses today's session before 15:30 ICT", () => {
    const noon = new Date("2026-12-21T05:00:00.000Z");
    expect(evaluateMarketBarSession(session(380), "2026-12-21", noon)).toMatchObject({
      ok: false,
      refusal: "session_in_progress",
    });
  });

  it("refuses an empty session and one in which almost nothing traded", () => {
    expect(evaluateMarketBarSession([], "2026-12-21", EVENING)).toMatchObject({ refusal: "no_rows" });
    expect(evaluateMarketBarSession(session(12), "2026-12-21", EVENING)).toMatchObject({
      refusal: "too_few_traded",
    });
  });

  it("does not count HNX and UPCOM trading as evidence of a HOSE session", () => {
    const rows = session(380).map((r) => ({ ...r, floor: "UPCOM" as const }));
    expect(evaluateMarketBarSession(rows, "2026-12-21", EVENING)).toMatchObject({ refusal: "too_few_traded" });
  });
});

describe("toMarketBarRecords", () => {
  it("stamps the VN day the adjusted prices were read", () => {
    // 23:30 UTC on the 21st is 06:30 on the 22nd in Vietnam.
    const readAt = new Date("2026-12-21T23:30:00.000Z");
    const [record] = toMarketBarRecords([bar("FPT", "2026-12-21")], { source: MARKET_BARS_SOURCE, readAt });
    expect(record!.date.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(record!.adjustedAsOf.toISOString()).toBe("2026-12-22T00:00:00.000Z");
    expect(record!.capturedAt).toBe(readAt);
    expect(record!.source).toBe("vndirect:finfo");
  });
});

describe("adjustedPriceDiffers", () => {
  it("needs the gap to be more than rounding in absolute AND in relative terms", () => {
    // One rounding step, at any price: the same price.
    expect(adjustedPriceDiffers(33.35, 33.351)).toBe(false);
    expect(adjustedPriceDiffers(0.4, 0.401)).toBe(false);
    // The old fixed 0.002 called this a re-adjustment: 3 dong on a 100,000-dong stock, 0.003%.
    expect(adjustedPriceDiffers(100, 100.003)).toBe(false);
    // 0.02% of 100 is 0.02.
    expect(adjustedPriceDiffers(100, 100.02)).toBe(false);
    expect(adjustedPriceDiffers(100, 100.03)).toBe(true);
    // A low price: two steps are 0.5% of it.
    expect(adjustedPriceDiffers(0.4, 0.402)).toBe(true);
    // A real event (SSI, 15 Jan 2026), in either direction.
    expect(adjustedPriceDiffers(33.35, 26.657)).toBe(true);
    expect(adjustedPriceDiffers(26.657, 33.35)).toBe(true);
    // A small cash dividend: 0.3%.
    expect(adjustedPriceDiffers(20, 19.94)).toBe(true);
  });
});

// SSI went ex-rights on 15 January 2026. Figures are finfo's.
const SSI_RAW = [
  { date: "2026-01-12", close: 32.45, adAfter: 25.937 },
  { date: "2026-01-13", close: 32.75, adAfter: 26.177 },
  { date: "2026-01-14", close: 33.35, adAfter: 26.657 },
];

describe("a corporate action (SSI, 15 January 2026)", () => {
  // Stored on the evening of each session, before the event: adjusted == raw.
  const storedOn14 = SSI_RAW.map((r) => ({ symbol: "SSI", adClose: r.close, date: r.date }));
  // The feed on the 15th, asked again for the 14th.
  const freshFor14 = [
    bar("SSI", "2026-01-14", { close: 33.35, adClose: 26.657 }),
    bar("HPG", "2026-01-14", { close: 27, adClose: 27 }),
  ];

  it("is found by asking the feed again for the previous stored session", () => {
    const stored = [
      { symbol: "SSI", adClose: 33.35 },
      { symbol: "HPG", adClose: 27 },
      { symbol: "GONE", adClose: 5 },
    ];
    expect(findReadjustedSymbols(stored, freshFor14)).toEqual([
      { symbol: "SSI", storedAdClose: 33.35, freshAdClose: 26.657 },
    ]);
  });

  it("is not triggered by rounding in the third decimal", () => {
    expect(findReadjustedSymbols([{ symbol: "HPG", adClose: 27.001 }], freshFor14)).toEqual([]);
  });

  it("replaces the adjusted prices of every stored date, so the series has no false fall", () => {
    const history = [
      ...SSI_RAW.map((r) => bar("SSI", r.date, { close: r.close, adClose: r.adAfter })),
      bar("SSI", "2026-01-15", { close: 32.65, adClose: 26.097 }),
    ];
    const plan = planAdjustmentReload(
      "SSI",
      [...storedOn14.map((r) => r.date), "2026-01-15"],
      history
    );
    expect(plan.missingFromFeed).toEqual([]);
    expect(plan.updates.map((u) => [u.date, u.adClose])).toEqual([
      ["2026-01-12", 25.937],
      ["2026-01-13", 26.177],
      ["2026-01-14", 26.657],
      ["2026-01-15", 26.097],
    ]);
    // Left as stored, 14 -> 15 January read 33.35 -> 26.097: a fall of 21.7%.
    // On one basis it is 26.657 -> 26.097: 2.1%, what the stock really did.
    const [d14, d15] = [plan.updates[2]!.adClose, plan.updates[3]!.adClose];
    expect((d15 / d14 - 1) * 100).toBeCloseTo(-2.1, 1);
    expect((26.097 / 33.35 - 1) * 100).toBeCloseTo(-21.7, 1);
  });

  it("names stored dates the feed's history does not cover", () => {
    const plan = planAdjustmentReload("SSI", ["2026-01-09", "2026-01-12"], [
      bar("SSI", "2026-01-12", { adClose: 25.937 }),
    ]);
    expect(plan.missingFromFeed).toEqual(["2026-01-09"]);
  });
});

type Stored = Record<string, unknown> & { symbol: string; date: Date };

/** market_daily_bars in memory; a transaction's writes land only if it resolves. */
function fakeDb(seed: Stored[] = [], failOnWrite?: number) {
  const state = { rows: seed.map((r) => ({ ...r })) };
  const prisma = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const draft = state.rows.map((r) => ({ ...r }));
      let writes = 0;
      const beforeWrite = () => {
        writes += 1;
        if (failOnWrite === writes) throw new Error("connection lost");
      };
      const same = (r: Stored, symbol: string, date: Date) =>
        r.symbol === symbol && r.date.getTime() === date.getTime();
      const result = await fn({
        marketDailyBar: {
          count: async ({ where }: { where: { date: Date } }) =>
            draft.filter((r) => r.date.getTime() === where.date.getTime()).length,
          createMany: async ({ data }: { data: Stored[] }) => {
            beforeWrite();
            let count = 0;
            for (const d of data) {
              if (draft.some((r) => same(r, d.symbol, d.date))) continue;
              draft.push({ ...d });
              count += 1;
            }
            return { count };
          },
          update: async ({
            where,
            data,
          }: {
            where: { symbol_date: { symbol: string; date: Date } };
            data: Record<string, unknown>;
          }) => {
            beforeWrite();
            const row = draft.find((r) => same(r, where.symbol_date.symbol, where.symbol_date.date));
            if (!row) throw new Error("Record to update not found");
            Object.assign(row, data);
          },
        },
      });
      state.rows = draft;
      return result;
    },
  };
  return { prisma: prisma as unknown as Pick<PrismaClient, "$transaction">, state };
}

const READ_AT = new Date("2026-12-21T09:00:00.000Z");
const records = (symbols: string[], date = "2026-12-21") =>
  toMarketBarRecords(
    symbols.map((s) => bar(s, date)),
    { source: MARKET_BARS_SOURCE, readAt: READ_AT }
  );

describe("writeMarketBarSession", () => {
  it("stores a session", async () => {
    const { prisma, state } = fakeDb();
    expect(await writeMarketBarSession(prisma, records(["AAA", "BBB"]))).toEqual({ created: 2, alreadyStored: 0 });
    expect(state.rows.map((r) => r.symbol)).toEqual(["AAA", "BBB"]);
  });

  it("never changes a row that is already there", async () => {
    const [existing] = records(["AAA"]);
    const { prisma, state } = fakeDb([{ ...existing!, close: 99, source: "kept" }]);
    expect(await writeMarketBarSession(prisma, records(["AAA", "BBB"]))).toEqual({ created: 1, alreadyStored: 1 });
    expect(state.rows.find((r) => r.symbol === "AAA")).toMatchObject({ close: 99, source: "kept" });
  });

  it("leaves a session with any row untouched when asked to fill only empty ones", async () => {
    const [existing] = records(["AAA"]);
    const { prisma, state } = fakeDb([{ ...existing! }]);
    expect(await writeMarketBarSession(prisma, records(["AAA", "BBB"]), { onlyIfEmpty: true })).toBeNull();
    expect(state.rows).toHaveLength(1);
  });

  it("stores nothing when the write fails part-way", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => `S${String(i).padStart(4, "0")}`);
    // 1,500 rows go in two batches; the second one fails.
    const { prisma, state } = fakeDb([], 2);
    await expect(writeMarketBarSession(prisma, records(many))).rejects.toThrow("connection lost");
    expect(state.rows).toHaveLength(0);
  });

  it("refuses rows of more than one session", async () => {
    const { prisma } = fakeDb();
    await expect(
      writeMarketBarSession(prisma, [...records(["AAA"]), ...records(["BBB"], "2026-12-18")])
    ).rejects.toThrow(/one session/);
  });
});

describe("applyAdjustmentReload", () => {
  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  const storedSsi = (): Stored[] =>
    SSI_RAW.map((r) => ({
      symbol: "SSI",
      date: day(r.date),
      close: r.close,
      adClose: r.close,
      adOpen: r.close,
      adHigh: r.close,
      adLow: r.close,
      adjustedAsOf: day(r.date),
    }));
  const plan = () =>
    planAdjustmentReload(
      "SSI",
      SSI_RAW.map((r) => r.date),
      SSI_RAW.map((r) => bar("SSI", r.date, { close: r.close, adClose: r.adAfter, adOpen: r.adAfter, adHigh: r.adAfter, adLow: r.adAfter }))
    );

  it("moves every stored date to the new basis and never touches the raw price", async () => {
    const { prisma, state } = fakeDb(storedSsi());
    const updated = await applyAdjustmentReload(prisma, plan(), day("2026-01-15"));
    expect(updated).toBe(3);
    expect(state.rows.map((r) => [r.close, r.adClose])).toEqual([
      [32.45, 25.937],
      [32.75, 26.177],
      [33.35, 26.657],
    ]);
    expect(state.rows.every((r) => (r.adjustedAsOf as Date).getTime() === day("2026-01-15").getTime())).toBe(true);
  });

  it("leaves the symbol on its old basis, whole, if the reload fails part-way", async () => {
    const { prisma, state } = fakeDb(storedSsi(), 2);
    await expect(applyAdjustmentReload(prisma, plan(), day("2026-01-15"))).rejects.toThrow("connection lost");
    expect(state.rows.map((r) => r.adClose)).toEqual([32.45, 32.75, 33.35]);
  });

  it("does not apply a reload that cannot cover every stored date", async () => {
    const { prisma, state } = fakeDb(storedSsi());
    const partial = planAdjustmentReload("SSI", SSI_RAW.map((r) => r.date), [
      bar("SSI", "2026-01-14", { adClose: 26.657 }),
    ]);
    await expect(applyAdjustmentReload(prisma, partial, day("2026-01-15"))).rejects.toThrow(/not in the feed/);
    expect(state.rows.map((r) => r.adClose)).toEqual([32.45, 32.75, 33.35]);
  });
});

describe("finfoGetAllRows", () => {
  // The feed as measured on 22 Dec 2026: only page 1 carries the totals, and a
  // page past the end is an empty list.
  const paged = (pages: unknown[]) => {
    const calls: string[] = [];
    return {
      calls,
      fetchImpl: async (url: string) => {
        calls.push(url);
        const page = Number(/&page=(\d+)/.exec(url)?.[1] ?? 1);
        return { ok: true, status: 200, json: async () => pages[page - 1] ?? { data: [], currentPage: page } };
      },
    };
  };
  const day = (n: number) => feedRow({ code: "SSI", date: `2026-12-${String(n).padStart(2, "0")}` });

  it("reads every page of a symbol's history", async () => {
    const o = paged([
      { data: [day(1), day(2)], currentPage: 1, size: 2, totalElements: 5, totalPages: 3 },
      { data: [day(3), day(4)], currentPage: 2, size: 2 },
      { data: [day(7)], currentPage: 3, size: 2 },
    ]);
    const all = await finfoGetAllRows("https://x/y?q=code:SSI&size=2", o);
    expect(o.calls).toEqual([
      "https://x/y?q=code:SSI&size=2",
      "https://x/y?q=code:SSI&size=2&page=2",
      "https://x/y?q=code:SSI&size=2&page=3",
    ]);
    expect(parseMarketBarsResponse(all, { symbol: "SSI" }).rows.map((r) => r.date)).toEqual([
      "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07",
    ]);
  });

  it("is refused by the parser when a page comes back short", async () => {
    const o = paged([
      { data: [day(1), day(2)], currentPage: 1, size: 2, totalElements: 5, totalPages: 3 },
      { data: [day(3), day(4)], currentPage: 2, size: 2 },
      { data: [], currentPage: 3, size: 2 },
    ]);
    const all = await finfoGetAllRows("u", o);
    expect(() => parseMarketBarsResponse(all, { symbol: "SSI" })).toThrow(/received 4 of 5 rows/);
  });

  it("refuses a first page without totals, and an absurd number of pages", async () => {
    await expect(finfoGetAllRows("u", paged([{ data: [day(1)] }]))).rejects.toThrow(MarketBarsFormatError);
    await expect(
      finfoGetAllRows("u", paged([{ data: [day(1)], totalElements: 900_000, totalPages: 300 }]))
    ).rejects.toThrow(/300 pages/);
  });
});

describe("finfoGetJson", () => {
  const options = (answers: (number | Error)[]) => {
    const calls: string[] = [];
    return {
      calls,
      fetchImpl: async (url: string) => {
        calls.push(url);
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return { ok: next === 200, status: next ?? 200, json: async () => ({ data: [] }) };
      },
      sleep: async () => {},
      retryWaitMs: () => 0,
    };
  };

  it("tries again after a network error and a 5xx answer", async () => {
    const o = options([new Error("socket hang up"), 503, 200]);
    expect(await finfoGetJson("u", o)).toEqual({ data: [] });
    expect(o.calls).toHaveLength(3);
  });

  it("gives up after the attempts are used", async () => {
    const o = options([500, 500, 500]);
    await expect(finfoGetJson("u", o)).rejects.toThrow(/HTTP 500/);
    expect(o.calls).toHaveLength(3);
  });

  it("does not retry a 4xx answer", async () => {
    const o = options([400, 200]);
    await expect(finfoGetJson("u", o)).rejects.toThrow(/HTTP 400/);
    expect(o.calls).toHaveLength(1);
  });
});
