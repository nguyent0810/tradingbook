import { describe, expect, it } from "vitest";
import { applyCorporateActions, type HeldPosition } from "@/lib/paper-lab/engine/corporate-actions";
import {
  freshPaperState,
  makeFakePaperPrisma,
  openPosition,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";
import { heldAdjustmentLookup, heldAdjustmentReads, type HeldAdjustmentDeps } from "@/lib/paper-lab/free-universe/held-adjustments";
import { corporateActionOnSession, type MarketSeriesRow, type MarketSessionRow } from "@/lib/paper-lab/free-universe/market-series";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** Trading sessions. The 16th is the ex-date of a 2-for-1 split in most cases below. */
const SESSIONS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];

type Stored = { date: string; close: number; adClose: number; basicPrice?: number; floor?: string };

/** market_daily_bars for one symbol, and the three reads over it as of `session`. */
function table(rows: Stored[], session: string): HeldAdjustmentDeps {
  const before = rows.filter((r) => r.date < session).sort((a, b) => a.date.localeCompare(b.date));
  const price = (r: Stored) => ({ date: d(r.date), close: r.close, adClose: r.adClose });
  const own = rows.find((r) => r.date === session);
  return {
    sessionRow: () =>
      own
        ? ({
            symbol: "AAA", type: "STOCK", floor: own.floor ?? "HOSE", date: d(own.date),
            open: own.close, high: own.close, low: own.close, close: own.close,
            adOpen: own.adClose, adHigh: own.adClose, adLow: own.adClose, adClose: own.adClose,
            nmVolume: 1000, ceilingPrice: own.close * 1.07, floorPrice: own.close * 0.93,
            // The reference price of an ordinary session is the close of the stored row before it.
            basicPrice: own.basicPrice ?? before.at(-1)?.close ?? own.close,
          } satisfies MarketSessionRow)
        : null,
    basisRow: async (_symbol, from) => {
      const row = before.find((r) => r.date >= from.toISOString().slice(0, 10));
      return row ? price(row) : null;
    },
    previousRow: async () => (before.length ? price(before.at(-1)!) : null),
    previousSession: d(SESSIONS[SESSIONS.indexOf(session) - 1] ?? "2026-12-11"),
  };
}

const held = (over: Partial<HeldPosition> = {}): HeldPosition => ({
  id: "pos-a", symbol: "AAA", portfolioId: "pf-1", openedAt: d("2026-12-14"), corporateActionSession: null, ...over,
});

/**
 * Stored after the reload: a 2-for-1 split on the 16th. Closes 40, 42 before
 * (adjusted 20, 21), then 21.4, 21.8, 22 in the new price.
 */
const SPLIT: Stored[] = [
  { date: "2026-12-14", close: 40, adClose: 20 },
  { date: "2026-12-15", close: 42, adClose: 21 },
  { date: "2026-12-16", close: 21.4, adClose: 21.4, basicPrice: 21 },
  { date: "2026-12-17", close: 21.8, adClose: 21.8 },
  { date: "2026-12-18", close: 22, adClose: 22 },
];

describe("heldAdjustmentLookup", () => {
  it("nothing happened since the position's price was set: no step", async () => {
    const flat: Stored[] = SESSIONS.map((date, i) => ({ date, close: 40 + i, adClose: 40 + i }));
    expect(await heldAdjustmentLookup(table(flat, "2026-12-18"))(held())).toBeNull();
  });

  it("on the ex-date: the factor between the opening session's row and the session's, paid at the adjusted previous close", async () => {
    const step = await heldAdjustmentLookup(table(SPLIT, "2026-12-16"))(held());
    expect(step).toMatchObject({ source: "adjusted_prices" });
    expect((step as { factor: number }).factor).toBeCloseTo(0.5, 9);
    expect((step as { exPriceKvnd: number }).exPriceKvnd).toBeCloseTo(21, 9);
  });

  it("the symbol has no bar on its ex-date: nothing on that day, the whole step on the next session", async () => {
    const noExDateBar = SPLIT.filter((r) => r.date !== "2026-12-16");
    expect(await heldAdjustmentLookup(table(noExDateBar, "2026-12-16"))(held())).toBeNull();
    const next = await heldAdjustmentLookup(table(noExDateBar, "2026-12-17"))(held());
    expect((next as { factor: number }).factor).toBeCloseTo(0.5, 9);
  });

  it("two adjustments since the position was opened are one factor, their product", async () => {
    // Split 2-for-1 on the 16th, then a 25% bonus (0.8) on the 18th.
    const two: Stored[] = [
      { date: "2026-12-14", close: 40, adClose: 16 },
      { date: "2026-12-15", close: 42, adClose: 16.8 },
      { date: "2026-12-16", close: 21.4, adClose: 17.12 },
      { date: "2026-12-17", close: 21.8, adClose: 17.44 },
      { date: "2026-12-18", close: 17.6, adClose: 17.6 },
    ];
    const lookup = heldAdjustmentLookup(table(two, "2026-12-18"));
    expect(((await lookup(held())) as { factor: number }).factor).toBeCloseTo(0.4, 9);
    // A position already brought onto the price of the 16th has only the second one left.
    expect(((await lookup(held({ corporateActionSession: d("2026-12-16") }))) as { factor: number }).factor).toBeCloseTo(0.8, 9);
    // One opened on the 17th, likewise.
    expect(((await lookup(held({ openedAt: d("2026-12-17") }))) as { factor: number }).factor).toBeCloseTo(0.8, 9);
  });

  describe("the stored series has not been reloaded yet (reference price)", () => {
    /** The 16th is stored in the new price; the earlier rows still say adjusted = raw. */
    const stale: Stored[] = [
      { date: "2026-12-14", close: 40, adClose: 40 },
      { date: "2026-12-15", close: 42, adClose: 42 },
      { date: "2026-12-16", close: 21.4, adClose: 21.4, basicPrice: 21 },
    ];

    it("uses reference price ÷ previous close when the previous bar is the session before", async () => {
      const step = await heldAdjustmentLookup(table(stale, "2026-12-16"))(held());
      expect(step).toEqual({ factor: 0.5, source: "reference_price", exPriceKvnd: 21 });
    });

    it("infers nothing when the last stored bar is older than the session before, and says so", async () => {
      // No row on the 15th: 21 against the close of the 14th is two sessions of movement.
      const gap = stale.filter((r) => r.date !== "2026-12-15");
      const found = await heldAdjustmentLookup(table(gap, "2026-12-16"))(held());
      expect(found).toEqual({
        issue:
          "reference price 21 differs from its last stored close 40 of 2026-12-14, which is not the session before 2026-12-16: no adjustment was inferred from it",
      });
    });

    it("infers nothing with no stored bar before the session, and says so", async () => {
      const found = await heldAdjustmentLookup(table([stale[2]!], "2026-12-16"))(held());
      expect(found).toMatchObject({ issue: expect.stringContaining("has no stored bar before 2026-12-16") });
    });

    it("UPCOM's reference price is an average price, not the previous close: never used", async () => {
      const upcom = stale.map((r) => ({ ...r, floor: "UPCOM" }));
      expect(await heldAdjustmentLookup(table(upcom, "2026-12-16"))(held())).toBeNull();
    });

    it("once the series is reloaded the same position shows nothing more", async () => {
      // Applied on the 16th from the reference price; on the 17th the rows are consistent.
      const after = held({ corporateActionSession: d("2026-12-16") });
      expect(await heldAdjustmentLookup(table(SPLIT, "2026-12-17"))(after)).toBeNull();
    });
  });
});

describe("a held position and an ex-date with no bar, through applyCorporateActions", () => {
  it("is rescaled exactly once, on the first session that has a bar", async () => {
    const noExDateBar = SPLIT.filter((r) => r.date !== "2026-12-16");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA", avgEntryKvnd: 40, stopLossKvnd: 38, takeProfitKvnd: 48, openedAt: d("2026-12-14") })]);
    const prisma = makeFakePaperPrisma(state);
    const run = async (session: string) => {
      const issues: string[] = [];
      const result = await applyCorporateActions(prisma, d(session), heldAdjustmentLookup(table(noExDateBar, session)), issues);
      expect(issues).toEqual([]);
      return result.applied;
    };

    expect(await run("2026-12-15")).toEqual([]);
    expect(await run("2026-12-16")).toEqual([]); // the ex-date: no bar
    expect(state.positions[0]).toMatchObject({ quantity: 1000, avgEntryKvnd: 40, corporateActionSession: null });

    const applied = await run("2026-12-17");
    expect(applied).toMatchObject([{ positionId: "pos-a", source: "adjusted_prices", quantityBefore: 1000, quantityAfter: 2000 }]);
    expect(state.positions[0]).toMatchObject({ quantity: 2000, avgEntryKvnd: 20, stopLossKvnd: 19, takeProfitKvnd: 24, corporateActionSession: d("2026-12-17") });

    // Resumed on the 17th, and the next session: nothing more.
    expect(await run("2026-12-17")).toEqual([]);
    expect(await run("2026-12-18")).toEqual([]);
    expect(state.positions[0]).toMatchObject({ quantity: 2000, avgEntryKvnd: 20 });
  });
});

describe("corporateActionOnSession (the indicators of the session): the reference price", () => {
  const series = (date: string, close: number): MarketSeriesRow => ({
    date: d(date), open: close, high: close, low: close, close,
    adOpen: close, adHigh: close, adLow: close, adClose: close, nmVolume: 1000,
  });
  const session: MarketSessionRow = {
    ...series("2026-12-16", 21.4),
    symbol: "AAA", floor: "HOSE", type: "STOCK", ceilingPrice: 22.45, floorPrice: 19.55, basicPrice: 21,
  };

  it("is read against the previous session only", () => {
    const history = [series("2026-12-14", 40), series("2026-12-15", 42)];
    expect(corporateActionOnSession(history, session, d("2026-12-15"))).toEqual({ factor: 0.5, source: "reference_price", exPriceKvnd: 21 });
    // The last stored row is of the 14th: 21 ÷ 40 is not an adjustment factor.
    expect(corporateActionOnSession(history.slice(0, 1), session, d("2026-12-15"))).toBeNull();
    // The previous session is not known.
    expect(corporateActionOnSession(history, session, null)).toBeNull();
  });
});

describe("an adjustment the position missed AND an ex-date today that is not reloaded yet", () => {
  /**
   * Opened on the 14th at 50. The 15th was an ex-date of factor 0.8 and the
   * stored rows show it. The 16th is an ex-date of factor 0.9: the reference
   * price says so (36 against a close of 40), the stored rows do not yet.
   */
  const stale: Stored[] = [
    { date: "2026-12-14", close: 50, adClose: 40 },
    { date: "2026-12-15", close: 40, adClose: 40 },
    { date: "2026-12-16", close: 36.5, adClose: 36.5, basicPrice: 36 },
  ];
  /** The same days after the reload, and the next session. */
  const reloaded: Stored[] = [
    { date: "2026-12-14", close: 50, adClose: 36 },
    { date: "2026-12-15", close: 40, adClose: 36 },
    { date: "2026-12-16", close: 36.5, adClose: 36.5, basicPrice: 36 },
    { date: "2026-12-17", close: 37, adClose: 37 },
  ];

  it("both are applied, as one factor", async () => {
    const step = await heldAdjustmentLookup(table(stale, "2026-12-16"))(held());
    expect(step).toMatchObject({ source: "reference_price", exPriceKvnd: 36 });
    expect((step as { factor: number }).factor).toBeCloseTo(0.72, 9);
  });

  it("the position ends on today's price and the reload adds nothing afterwards", async () => {
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA", quantity: 900, avgEntryKvnd: 50, stopLossKvnd: 45, takeProfitKvnd: 60, openedAt: d("2026-12-14") })]);
    const prisma = makeFakePaperPrisma(state);
    const issues: string[] = [];

    const first = await applyCorporateActions(prisma, d("2026-12-16"), heldAdjustmentLookup(table(stale, "2026-12-16")), issues);
    expect(first.applied).toMatchObject([{ positionId: "pos-a", source: "reference_price", quantityBefore: 900, quantityAfter: 1250 }]);
    expect(state.positions[0]).toMatchObject({ quantity: 1250, avgEntryKvnd: 36, stopLossKvnd: 32.4, corporateActionSession: d("2026-12-16") });

    // Had only the stored 0.8 been applied, the 0.9 would now be gone: the
    // position is stamped with the 16th, and from the 16th on the rows agree.
    const next = await applyCorporateActions(prisma, d("2026-12-17"), heldAdjustmentLookup(table(reloaded, "2026-12-17")), issues);
    expect(next.applied).toEqual([]);
    expect(next.notAdjusted).toEqual([]);
    expect(issues).toEqual([]);
    expect(state.positions[0]).toMatchObject({ quantity: 1250, avgEntryKvnd: 36 });
  });

  it("when the stored rows already show today's step, the reference price is not counted a second time", async () => {
    const step = await heldAdjustmentLookup(table(reloaded, "2026-12-16"))(held());
    expect(step).toMatchObject({ source: "adjusted_prices" });
    expect((step as { factor: number }).factor).toBeCloseTo(0.72, 9);
  });
});

describe("heldAdjustmentReads: the row before the session can be older than every basis", () => {
  it("opened on Monday with no bar on Monday: Friday's row is still the previous one, and nothing is 'unknown'", async () => {
    // Friday the 11th, Monday the 14th (no bar for AAA), Tuesday the 15th is the session.
    const stored = [{ symbol: "AAA", date: d("2026-12-11"), close: 40, adClose: 40 }];
    const prisma = {
      paperPosition: { findMany: async () => [{ symbol: "AAA", openedAt: d("2026-12-14"), corporateActionSession: null }] },
      marketDailyBar: {
        findMany: async (args: { where: { date: { gte: Date; lt: Date } } }) =>
          stored.filter((r) => r.date >= args.where.date.gte && r.date < args.where.date.lt),
      },
    } as unknown as Parameters<typeof heldAdjustmentReads>[0];
    const reads = heldAdjustmentReads(prisma, d("2026-12-15"));
    expect(await reads.previousRow("AAA")).toEqual({ date: d("2026-12-11"), close: 40, adClose: 40 });
    // The basis is still looked for from the opening session on: there is none before the session.
    expect(await reads.basisRow("AAA", d("2026-12-14"))).toBeNull();

    const own: Stored = { date: "2026-12-15", close: 40.5, adClose: 40.5, basicPrice: 40 };
    const lookup = heldAdjustmentLookup({
      ...table([{ date: "2026-12-11", close: 40, adClose: 40 }, own], "2026-12-15"),
      ...reads,
      previousSession: d("2026-12-14"),
    });
    // Reference 40 = Friday's close: no adjustment, and no issue.
    expect(await lookup(held({ openedAt: d("2026-12-14") }))).toBeNull();
  });
});

describe("the tolerance is for the combined factor", () => {
  it("a stored change under the tolerance is not dropped when the reference price adds a step on the session", async () => {
    // Stored rows show 0.996 since the 14th (under the 0.5% tolerance on its own);
    // the 16th is an ex-date of 0.9 that the stored rows do not show yet.
    const rows: Stored[] = [
      { date: "2026-12-14", close: 50, adClose: 49.8 },
      { date: "2026-12-15", close: 40, adClose: 40 },
      { date: "2026-12-16", close: 36.5, adClose: 36.5, basicPrice: 36 },
    ];
    const step = await heldAdjustmentLookup(table(rows, "2026-12-16"))(held());
    expect(step).toMatchObject({ source: "reference_price" });
    expect((step as { factor: number }).factor).toBeCloseTo(0.996 * 0.9, 9);
  });

  it("on its own, a stored change under the tolerance is still nothing, and the position is not stamped", async () => {
    const rows: Stored[] = [
      { date: "2026-12-14", close: 50, adClose: 49.8 },
      { date: "2026-12-15", close: 50.2, adClose: 50.2 },
      { date: "2026-12-16", close: 50.4, adClose: 50.4 },
    ];
    expect(await heldAdjustmentLookup(table(rows, "2026-12-16"))(held())).toBeNull();
  });
});

describe("an adjustment that cannot be determined", () => {
  it("keeps the position out of the session, like one whose adjustment could not be written", async () => {
    // No row on the 15th: the reference price of the 16th cannot be read against the close of the 14th.
    const gap: Stored[] = [
      { date: "2026-12-14", close: 40, adClose: 40 },
      { date: "2026-12-16", close: 21.4, adClose: 21.4, basicPrice: 21 },
    ];
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA", avgEntryKvnd: 40, stopLossKvnd: 38, takeProfitKvnd: 48, openedAt: d("2026-12-14") })]);
    const issues: string[] = [];
    const result = await applyCorporateActions(makeFakePaperPrisma(state), d("2026-12-16"), heldAdjustmentLookup(table(gap, "2026-12-16")), issues);

    expect(result.applied).toEqual([]);
    expect(result.notAdjusted).toMatchObject([{ positionId: "pos-a", symbol: "AAA", portfolioId: "pf-1", factor: null, why: "adjustment_unknown" }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("no adjustment was inferred from it. The position is not traded this session");
    expect(state.positions[0]).toMatchObject({ quantity: 1000, avgEntryKvnd: 40, corporateActionSession: null });
  });
});

describe("heldAdjustmentReads", () => {
  it("reads every held symbol in one query, however many positions and agents ask", async () => {
    const queries: string[] = [];
    const bars = [
      { symbol: "AAA", date: d("2026-12-14"), close: 40, adClose: 20 },
      { symbol: "AAA", date: d("2026-12-15"), close: 42, adClose: 21 },
      { symbol: "BBB", date: d("2026-12-15"), close: 10, adClose: 10 },
    ];
    const prisma = {
      paperPosition: {
        findMany: async () => {
          queries.push("positions");
          return [
            { symbol: "AAA", openedAt: d("2026-12-14"), corporateActionSession: null },
            { symbol: "AAA", openedAt: d("2026-12-15"), corporateActionSession: null },
            { symbol: "BBB", openedAt: d("2026-12-10"), corporateActionSession: d("2026-12-15") },
          ];
        },
      },
      marketDailyBar: {
        findMany: async (args: { where: { symbol: { in: string[] }; date: { gte: Date; lt: Date } } }) => {
          queries.push(`bars ${args.where.symbol.in.join(",")} from ${args.where.date.gte.toISOString().slice(0, 10)}`);
          return bars;
        },
      },
    } as unknown as Parameters<typeof heldAdjustmentReads>[0];

    const reads = heldAdjustmentReads(prisma, d("2026-12-16"));
    const [a, b, c, last, none] = await Promise.all([
      reads.basisRow("AAA", d("2026-12-14")),
      reads.basisRow("AAA", d("2026-12-15")),
      reads.basisRow("BBB", d("2026-12-15")),
      reads.previousRow("AAA"),
      reads.previousRow("CCC"),
    ]);

    expect(a).toEqual({ date: d("2026-12-14"), close: 40, adClose: 20 });
    expect(b).toEqual({ date: d("2026-12-15"), close: 42, adClose: 21 });
    expect(c).toEqual({ date: d("2026-12-15"), close: 10, adClose: 10 });
    expect(last).toEqual({ date: d("2026-12-15"), close: 42, adClose: 21 });
    expect(none).toBeNull();
    // The oldest basis among the three positions is the 14th; the read starts 30 days before it.
    expect(queries).toEqual(["positions", "bars AAA,BBB from 2026-11-14"]);
  });
});
