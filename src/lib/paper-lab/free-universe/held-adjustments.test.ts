import { describe, expect, it } from "vitest";
import { applyCorporateActions, type HeldPosition } from "@/lib/paper-lab/engine/corporate-actions";
import {
  freshPaperState,
  makeFakePaperPrisma,
  openPosition,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";
import { heldAdjustmentLookup, type HeldAdjustmentDeps } from "@/lib/paper-lab/free-universe/held-adjustments";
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
