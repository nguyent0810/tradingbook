import { describe, expect, it } from "vitest";
import { getManagerDna } from "@/lib/paper-lab/dna/manager-configs";
import {
  adjustmentStepOnSession,
  rebaseToSession,
  toSessionBar,
  type MarketSeriesRow,
  type MarketSessionRow,
} from "@/lib/paper-lab/free-universe/market-series";
import { screenSymbol, type SymbolScreen } from "@/lib/paper-lab/free-universe/screen-symbol";
import {
  AGENT_CANDIDATE_ORDER,
  rankCandidatesForAgent,
} from "@/lib/paper-lab/free-universe/agent-ranking";
import { PAPER_AGENT_SEEDS } from "@/lib/paper-lab/constants";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** A row whose stored adjusted prices are `factor` times what traded. */
function row(iso: string, close: number, factor = 1, volume = 1_000_000): MarketSeriesRow {
  return {
    date: day(iso),
    open: close - 0.2,
    high: close + 0.3,
    low: close - 0.4,
    close,
    adOpen: (close - 0.2) * factor,
    adHigh: (close + 0.3) * factor,
    adLow: (close - 0.4) * factor,
    adClose: close * factor,
    nmVolume: volume,
  };
}

describe("a symbol's history adjusted as of the session", () => {
  // SSI, January 2026, as finfo returns it today: 33.35 traded on the 14th and
  // 32.65 on the 15th. A corporate action AFTER both made the feed show them
  // about 20% lower (26.657 and 26.097).
  const later = 26.657 / 33.35;
  const ssi = [row("2026-01-13", 33.0, later), row("2026-01-14", 33.35, later), row("2026-01-15", 32.65, 26.097 / 32.65)];

  it("gives back the prices that traded when the only adjustment came after the session", () => {
    const bars = rebaseToSession(ssi.slice(0, -1), ssi.at(-1)!);
    expect(bars[2]!.close).toBe(32.65);
    expect(bars[1]!.close).toBeCloseTo(33.35, 2);
    expect(bars[0]!.close).toBeCloseTo(33.0, 2);
    // The day's move is the real -2.1%. stock_daily_bars, holding 33.35 next to
    // 26.10, shows -21.7% for the same day.
    expect((bars[2]!.close / bars[1]!.close - 1) * 100).toBeCloseTo(-2.1, 1);
    expect(bars[1]!.volume).toBeCloseTo(1_000_000, -3);
    expect(adjustmentStepOnSession(ssi)).toBeNull();
  });

  // A stock that goes ex-rights ON the session: 25.00 the day before, a 20%
  // adjustment, 20.40 on the session. Read on the session's evening, the feed
  // shows the earlier rows times 0.8 and the session as traded.
  const exDate = [row("2026-03-09", 24.8, 0.8), row("2026-03-10", 25, 0.8), row("2026-03-11", 20.4)];

  it("on an ex-date, keeps the session at its traded price and scales what came before", () => {
    const bars = rebaseToSession(exDate.slice(0, -1), exDate.at(-1)!);
    expect(bars[2]!.close).toBe(20.4);
    expect(bars[2]!.low).toBe(exDate[2]!.low);
    expect(bars[1]!.close).toBeCloseTo(20, 9);
    expect(bars[1]!.high).toBeCloseTo(25.3 * 0.8, 9);
    // +2% on the day, not the -18.4% of the raw closes.
    expect((bars[2]!.close / bars[1]!.close - 1) * 100).toBeCloseTo(2, 6);
  });

  it("gives the same series when a later adjustment has been applied on top", () => {
    const again = [row("2026-03-09", 24.8, 0.8 * 0.9), row("2026-03-10", 25, 0.8 * 0.9), row("2026-03-11", 20.4, 0.9)];
    const a = rebaseToSession(exDate.slice(0, -1), exDate.at(-1)!);
    const b = rebaseToSession(again.slice(0, -1), again.at(-1)!);
    b.forEach((bar, i) => {
      expect(bar.close).toBeCloseTo(a[i]!.close, 9);
      expect(bar.volume).toBeCloseTo(a[i]!.volume, 3);
    });
  });

  it("keeps the traded value of an adjusted bar: volume is scaled the other way", () => {
    const bars = rebaseToSession(exDate.slice(0, -1), exDate.at(-1)!);
    expect(bars[1]!.close * bars[1]!.volume).toBeCloseTo(25 * 1_000_000, 3);
    expect(bars[1]!.volume).toBeCloseTo(1_250_000, 3);
  });

  it("reports the adjustment that took effect on the session, and none on other sessions", () => {
    expect(adjustmentStepOnSession(exDate)).toBeCloseTo(0.8, 9);
    expect(adjustmentStepOnSession(exDate.slice(0, 2))).toBeNull();
    expect(adjustmentStepOnSession(exDate.slice(0, 1))).toBeNull();
  });

  it("does not call three-decimal rounding of the feed an adjustment", () => {
    const rows = [row("2026-01-13", 1.2), { ...row("2026-01-14", 1.2), adClose: 1.201 }];
    expect(adjustmentStepOnSession(rows)).toBeNull();
  });

  it("the fill bar is the raw row with its real limits and matched volume only", () => {
    const session: MarketSessionRow = {
      ...row("2026-01-15", 32.65, 0.8, 4_200_000),
      symbol: "SSI", floor: "HOSE", type: "STOCK", ceilingPrice: 35.65, floorPrice: 31.05, basicPrice: 33.35,
    };
    // A row nothing traded on has no opening price to fill at.
    expect(toSessionBar({ ...session, open: 0 }).open).toBeNull();
    expect(toSessionBar(session)).toEqual({
      open: session.open, low: session.low, high: session.high, close: 32.65, ceilingKvnd: 35.65, floorKvnd: 31.05, matchedVolume: 4_200_000,
    });
  });
});

describe("the screen of one symbol", () => {
  const sessionDate = day("2026-06-30");
  /** 120 weekdays ending on the session, rising 0.1 a day. */
  function history(endClose: number, factor = 1): { rows: MarketSeriesRow[]; index: { date: Date; open: number; high: number; low: number; close: number; volume: number }[] } {
    const rows: MarketSeriesRow[] = [];
    const index: { date: Date; open: number; high: number; low: number; close: number; volume: number }[] = [];
    const cursor = new Date(sessionDate);
    const dates: Date[] = [];
    while (dates.length < 120) {
      if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) dates.unshift(new Date(cursor));
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    dates.forEach((d, i) => {
      const close = endClose - (dates.length - 1 - i) * 0.1;
      rows.push({ ...row(d.toISOString().slice(0, 10), close, i === dates.length - 1 ? 1 : factor), date: d });
      index.push({ date: d, open: 1200, high: 1210, low: 1190, close: 1200, volume: 1 });
    });
    return { rows, index };
  }

  it("uses the traded bar for price and the rebased history for indicators", () => {
    const { rows, index } = history(30);
    const session: MarketSessionRow = { ...rows.at(-1)!, symbol: "AAA", floor: "UPCOM", type: "STOCK", ceilingPrice: 34.5, floorPrice: 25.5, basicPrice: 29.9 };
    const screen = screenSymbol({ history: rows.slice(0, -1), session, indexBars: index, sessionDate, earlyEntryEnabled: false });

    expect(screen.view.price).toMatchObject({ closeKVnd: 30, barsAvailable: 120 });
    expect(screen.view.price.prevCloseKVnd).toBeCloseTo(29.9, 6);
    // MA20 of closes 28.1 … 30.0
    expect(screen.view.technicals.ma20).toBeCloseTo(29.05, 6);
    expect(screen.view.volume.volRatioMa20).toBeCloseTo(1, 6);
    expect(screen.avgValueVnd20).toBeCloseTo(30 * 1000 * 1_000_000, 0);
    expect(screen.view.relativeStrength?.stockAboveMa50).toBe(true);
    expect(screen.view.earlyEntry).toBeNull();
    expect(screen.view.gate2Setup?.barDate.getTime()).toBe(sessionDate.getTime());
    expect(screen.tradability.passed).toBe(true);
    expect(screen.corporateAction).toBeNull();
  });

  /** The session of `history(30)` made an ex-date: the stock trades at 24 after closing at 29.9. */
  function exDateScreen(reloaded: boolean, floor = "HOSE") {
    const { rows, index } = history(30);
    const before = rows.slice(0, -1).map((r) =>
      // Reloaded: the feed's adjusted prices of the earlier rows carry the 0.8.
      reloaded ? { ...r, adOpen: r.open * 0.8, adHigh: r.high * 0.8, adLow: r.low * 0.8, adClose: r.close * 0.8 } : r
    );
    const session: MarketSessionRow = {
      ...row("2026-06-30", 24),
      symbol: "AAA", floor, type: "STOCK", ceilingPrice: 25.55, floorPrice: 22.25,
      // The exchange's reference price on the ex-date: 29.9 adjusted by 0.8.
      basicPrice: 23.92,
    };
    return screenSymbol({ history: before, session, indexBars: index, sessionDate, earlyEntryEnabled: false });
  }

  it("reads an ex-date from the stored adjusted prices once they have been reloaded", () => {
    const screen = exDateScreen(true);
    expect(screen.corporateAction).toMatchObject({ source: "adjusted_prices" });
    expect(screen.corporateAction!.factor).toBeCloseTo(0.8, 9);
    expect(screen.corporateAction!.exPriceKvnd).toBeCloseTo(23.92, 9);
    // +0.33% on the day, not the -19.7% of the raw closes.
    expect(screen.view.price.changePct).toBeCloseTo((24 / 23.92 - 1) * 100, 6);
  });

  it("before the reload has run, reads the same ex-date from the exchange's reference price (HOSE, HNX)", () => {
    const pending = exDateScreen(false);
    expect(pending.corporateAction).toMatchObject({ source: "reference_price", exPriceKvnd: 23.92 });
    expect(pending.corporateAction!.factor).toBeCloseTo(0.8, 9);
    // The indicators are the ones the reloaded series gives: no false fall in them.
    const reloaded = exDateScreen(true);
    expect(pending.view.price.prevCloseKVnd).toBeCloseTo(reloaded.view.price.prevCloseKVnd!, 6);
    expect(pending.view.technicals.ma20).toBeCloseTo(reloaded.view.technicals.ma20!, 6);
    expect(pending.view.technicals.ma50).toBeCloseTo(reloaded.view.technicals.ma50!, 6);
    expect(pending.view.volume.volMa20).toBeCloseTo(reloaded.view.volume.volMa20!, 3);
    expect(exDateScreen(false, "HNX").corporateAction).toMatchObject({ source: "reference_price" });
  });

  it("on UPCOM the reference price is not the previous close, so it is not read as an ex-date", () => {
    // Known limit: until the reload runs, an UPCOM ex-date is not seen.
    expect(exDateScreen(false, "UPCOM").corporateAction).toBeNull();
    expect(exDateScreen(true, "UPCOM").corporateAction).toMatchObject({ source: "adjusted_prices" });
  });

  it("leaves the early-entry signal out until it is asked for, and then computes it once", () => {
    const { rows, index } = history(30);
    const make = (earlyEntryEnabled: boolean) =>
      screenSymbol({
        history: rows.slice(0, -1),
        session: { ...rows.at(-1)!, symbol: "AAA", floor: "HOSE", type: "STOCK", ceilingPrice: 32.1, floorPrice: 27.9, basicPrice: 29.9 },
        indexBars: index, sessionDate, earlyEntryEnabled,
      });
    const on = make(true);
    expect(on.view.earlyEntry).toBeNull();
    on.resolveEarlyEntry();
    const first = on.view.earlyEntry;
    expect(first).not.toBeNull();
    on.resolveEarlyEntry();
    expect(on.view.earlyEntry).toBe(first);

    const off = make(false);
    off.resolveEarlyEntry();
    expect(off.view.earlyEntry).toBeNull();
  });

  it("gives the same indicators whether or not the feed re-adjusted the history afterwards", () => {
    const plain = history(30);
    // Same stock, read after a later 20% adjustment of EVERY row including the session's.
    const later = history(30, 0.8);
    later.rows[later.rows.length - 1] = row("2026-06-30", 30, 0.8);
    const screenOf = (h: typeof plain) =>
      screenSymbol({
        history: h.rows.slice(0, -1),
        session: { ...h.rows.at(-1)!, symbol: "AAA", floor: "HOSE", type: "STOCK", ceilingPrice: 32.1, floorPrice: 27.9, basicPrice: 29.9 },
        indexBars: h.index, sessionDate, earlyEntryEnabled: false,
      });
    const a = screenOf(plain);
    const b = screenOf(later);
    expect(b.view.technicals.ma20).toBeCloseTo(a.view.technicals.ma20!, 6);
    expect(b.view.technicals.ma50).toBeCloseTo(a.view.technicals.ma50!, 6);
    expect(b.view.price.prevCloseKVnd).toBeCloseTo(a.view.price.prevCloseKVnd!, 6);
    expect(b.corporateAction).toBeNull();
  });
});

describe("the order an agent is shown its candidates in", () => {
  function screen(symbol: string, v: {
    quality?: "A" | "B" | "INVALID"; rank?: number; vol?: number; rs20?: number; rs50?: number;
    aboveMa50?: boolean; dual?: boolean; close?: number; ma20?: number; value?: number;
  }): SymbolScreen {
    const close = v.close ?? 20;
    return {
      symbol,
      floor: "HOSE",
      session: {} as SymbolScreen["session"],
      tradability: { passed: true, reasons: [] },
      avgValueVnd20: v.value ?? 5e9,
      corporateAction: null,
      resolveEarlyEntry: () => {},
      view: {
        price: { closeKVnd: close, openKVnd: close, highKVnd: close, lowKVnd: close, prevCloseKVnd: close, changePct: 0, barsAvailable: 200 },
        volume: { volume: 1, volMa20: 1, volRatioMa20: v.vol ?? 2, avgValueVnd20: v.value ?? 5e9 },
        technicals: { ma20: v.ma20 ?? 19, ma50: 18, atr14KVnd: 0.5, range20dHigh: 21, range20dLow: 18 },
        relativeStrength: {
          returns: [
            { lookbackSessions: 20, rsSpreadPct: v.rs20 ?? 5 },
            { lookbackSessions: 50, rsSpreadPct: v.rs50 ?? 6 },
          ],
          dualUptrendMa50: v.dual ?? true,
          stockAboveMa50: v.aboveMa50 ?? true,
        } as SymbolScreen["view"]["relativeStrength"],
        earlyEntry: null,
        gate2Setup: {
          quality: v.quality ?? "A", rankScore: v.rank ?? 50, breakoutLevel: 20, pullbackZoneLow: 18.5,
          pullbackZoneHigh: 20.5, stopLevel: 18.5, close, reasons: [], barDate: day("2026-06-30"),
        },
      },
    };
  }
  const dna = (slug: string) => getManagerDna(slug)!;

  it("every manager has an order, and only the one whose rule has no quantity says so", () => {
    const slugs = PAPER_AGENT_SEEDS.map((a) => a.slug).filter((s) => s !== "cio");
    expect(Object.keys(AGENT_CANDIDATE_ORDER).sort()).toEqual([...slugs].sort());
    expect(slugs.filter((s) => AGENT_CANDIDATE_ORDER[s]!.ruleHasNoQuantity)).toEqual(["trend_follower"]);
  });

  it("only shows an agent what passes its own rule", () => {
    const screens = [
      screen("AAA", { quality: "A", rank: 90 }),
      screen("BBB", { quality: "B", rank: 99 }),
      screen("CCC", { quality: "A", rank: 95, vol: 1.2 }),
    ];
    // Breakout Hunter: tier A and volume >= 1.5 x MA20.
    expect(rankCandidatesForAgent("aggressive_investor", dna("aggressive_investor"), screens).candidates.map((c) => c.symbol)).toEqual(["AAA"]);
    // Swing Tactician: tier A or B, volume >= 1.2.
    expect(rankCandidatesForAgent("swing_trader", dna("swing_trader"), screens).candidates.map((c) => c.symbol)).toEqual(["BBB", "CCC", "AAA"]);
  });

  it("orders gate2 agents by the gate2 rank, then volume ratio, then the symbol", () => {
    const screens = [
      screen("DDD", { rank: 70, vol: 2 }),
      screen("BBB", { rank: 80, vol: 2 }),
      screen("CCC", { rank: 80, vol: 3 }),
      screen("AAA", { rank: 80, vol: 2 }),
    ];
    const { candidates: ranked } = rankCandidatesForAgent("aggressive_investor", dna("aggressive_investor"), screens);
    expect(ranked.map((c) => c.symbol)).toEqual(["CCC", "AAA", "BBB", "DDD"]);
    expect(ranked[0]).toMatchObject({ rank: 1, qualifying: 4, fillable: 4, keys: [{ name: "gate2.rankScore", value: 80 }, { name: "volRatioMa20", value: 3 }] });
  });

  it("orders the RS Rotator by RS50 and Mean-Reversion Dip by how far below MA20", () => {
    const rsScreens = [screen("AAA", { rs50: 8 }), screen("BBB", { rs50: 20 }), screen("CCC", { rs50: 4 })];
    expect(rankCandidatesForAgent("momentum_investor", dna("momentum_investor"), rsScreens).candidates.map((c) => c.symbol)).toEqual(["BBB", "AAA"]);

    const dips = [
      screen("AAA", { close: 18.9, ma20: 20 }), // 94.5%
      screen("BBB", { close: 18, ma20: 20 }), // 90%
      screen("CCC", { close: 19.5, ma20: 20 }), // 97.5%: not a dip
    ];
    expect(rankCandidatesForAgent("mean_reversion_trader", dna("mean_reversion_trader"), dips).candidates.map((c) => c.symbol)).toEqual(["BBB", "AAA"]);
  });

  it("cuts to the limit after ordering, and tells how many qualified", () => {
    const screens = Array.from({ length: 40 }, (_, i) => screen(`S${String(i).padStart(2, "0")}`, { rank: i }));
    const { candidates: ranked, qualifying } = rankCandidatesForAgent("safe_investor", dna("safe_investor"), screens);
    expect(qualifying).toBe(40);
    expect(rankCandidatesForAgent("safe_investor", dna("safe_investor"), screens, { limit: 3 }).candidates).toHaveLength(3);
    expect(ranked).toHaveLength(15);
    expect(ranked[0]!.symbol).toBe("S39");
    expect(ranked.every((c) => c.qualifying === 40)).toBe(true);
  });

  it("leaves out what the session could not have filled, and counts both", () => {
    const screens = [screen("AAA", { rank: 90 }), screen("BBB", { rank: 80 }), screen("CCC", { rank: 70 })];
    const { candidates: ranked } = rankCandidatesForAgent("safe_investor", dna("safe_investor"), screens, {
      canFill: (s) => s.symbol !== "AAA",
    });
    // Nothing fillable at all: the count of what passed the rule is still reported.
    expect(rankCandidatesForAgent("safe_investor", dna("safe_investor"), screens, { canFill: () => false })).toEqual({
      candidates: [], qualifying: 3, fillable: 0,
    });
    // AAA ranks first by the rule and is not shown: it could not have been bought.
    expect(ranked.map((c) => c.symbol)).toEqual(["BBB", "CCC"]);
    expect(ranked[0]).toMatchObject({ rank: 1, qualifying: 3, fillable: 2 });
  });

  it("computes the early-entry signal last: only where the rest of the rule passes and the stock could be bought", () => {
    // Early Bird: early-entry signal acceptable AND RS20 >= 0.
    const resolved: string[] = [];
    const withSpy = (symbol: string, rs20: number) => {
      const s = screen(symbol, { rs20 });
      s.resolveEarlyEntry = () => void resolved.push(symbol);
      return s;
    };
    const screens = [withSpy("AAA", 4), withSpy("BBB", -3), withSpy("CCC", 1), withSpy("DDD", 2)];
    const ranked = rankCandidatesForAgent("devils_advocate", dna("devils_advocate"), screens, {
      canFill: (s) => s.symbol !== "DDD",
    });
    // BBB fails RS20; DDD could not be bought: neither costs a signal.
    expect(resolved).toEqual(["AAA", "CCC"]);
    // No signal on these screens, so nothing qualifies.
    expect(ranked).toEqual({ candidates: [], qualifying: 0, fillable: 0 });
    // An agent that does not trade on the signal never asks for it.
    resolved.length = 0;
    rankCandidatesForAgent("safe_investor", dna("safe_investor"), [withSpy("AAA", 4)]);
    expect(resolved).toEqual([]);
  });

  it("gives an unknown agent nothing rather than an order nobody chose", () => {
    expect(rankCandidatesForAgent("someone_new", dna("safe_investor"), [screen("AAA", {})]).candidates).toEqual([]);
  });
});
