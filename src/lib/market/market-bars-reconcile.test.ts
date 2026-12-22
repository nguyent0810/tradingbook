import { describe, expect, it } from "vitest";
import type { AdjustmentReloadPlan } from "@/lib/market/market-bars-adjustment";
import type { MarketBarRow } from "@/lib/market/market-bars-finfo";
import {
  planMarketBarBackfill,
  reconcileAdjustments,
  type ReconcileDeps,
} from "@/lib/market/market-bars-reconcile";

function bar(symbol: string, date: string, adClose: number): MarketBarRow {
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
    adOpen: adClose,
    adHigh: adClose,
    adLow: adClose,
    adClose,
    nmVolume: 1000,
    nmValue: 30_000_000,
    ptVolume: 0,
    ptValue: 0,
  };
}

const SSI_DATES = ["2026-01-12", "2026-01-13", "2026-01-14"];

function deps(over: Partial<ReconcileDeps> = {}) {
  const applied: AdjustmentReloadPlan[] = [];
  const asked: string[] = [];
  const base: ReconcileDeps = {
    storedAdCloses: async () => [
      { symbol: "SSI", adClose: 33.35 },
      { symbol: "HPG", adClose: 27 },
    ],
    storedDates: async () => SSI_DATES,
    fetchSession: async () => [bar("SSI", "2026-01-14", 26.657), bar("HPG", "2026-01-14", 27)],
    fetchHistory: async (symbol, from) => {
      asked.push(`${symbol} from ${from}`);
      return [bar("SSI", "2026-01-12", 25.937), bar("SSI", "2026-01-13", 26.177), bar("SSI", "2026-01-14", 26.657)];
    },
    apply: async (plan) => {
      applied.push(plan);
      return plan.updates.length;
    },
    ...over,
  };
  return { deps: base, applied, asked };
}

describe("reconcileAdjustments", () => {
  it("reloads the one symbol the feed re-adjusted, from its oldest stored date", async () => {
    const d = deps();
    const result = await reconcileAdjustments(d.deps, "2026-01-14");
    expect(result).toEqual({
      ok: true,
      session: "2026-01-14",
      compared: 2,
      reloaded: [{ symbol: "SSI", storedAdClose: 33.35, freshAdClose: 26.657, dates: 3, written: true }],
      failed: [],
    });
    expect(d.asked).toEqual(["SSI from 2026-01-12"]);
    expect(d.applied).toHaveLength(1);
    expect(d.applied[0]!.updates.map((u) => u.adClose)).toEqual([25.937, 26.177, 26.657]);
  });

  it("writes nothing in a dry run, and still says what it would reload", async () => {
    const d = deps({ apply: undefined });
    const result = await reconcileAdjustments(d.deps, "2026-01-14");
    expect(result).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI", written: false }] });
    expect(d.applied).toHaveLength(0);
  });

  it("does nothing on an ordinary day", async () => {
    const d = deps({ fetchSession: async () => [bar("SSI", "2026-01-14", 33.35), bar("HPG", "2026-01-14", 27)] });
    expect(await reconcileAdjustments(d.deps, "2026-01-14")).toMatchObject({ ok: true, reloaded: [], failed: [] });
    expect(d.asked).toEqual([]);
  });

  it("reloads nothing when a whole session looks re-adjusted", async () => {
    const d = deps({ maxSymbols: 1, fetchSession: async () => [bar("SSI", "2026-01-14", 26.657), bar("HPG", "2026-01-14", 20)] });
    expect(await reconcileAdjustments(d.deps, "2026-01-14")).toEqual({
      ok: false,
      session: "2026-01-14",
      compared: 2,
      reason: "too_many_readjusted",
      readjusted: 2,
    });
    expect(d.applied).toHaveLength(0);
  });

  it("reports a symbol it could not reload and carries on with the others", async () => {
    const d = deps({
      fetchSession: async () => [bar("SSI", "2026-01-14", 26.657), bar("HPG", "2026-01-14", 20)],
      fetchHistory: async (symbol) => {
        if (symbol === "HPG") throw new Error("finfo answered HTTP 503");
        return [bar("SSI", "2026-01-12", 25.937), bar("SSI", "2026-01-13", 26.177), bar("SSI", "2026-01-14", 26.657)];
      },
    });
    const result = await reconcileAdjustments(d.deps, "2026-01-14");
    expect(result).toMatchObject({
      ok: true,
      reloaded: [{ symbol: "SSI" }],
      failed: [{ symbol: "HPG", reason: "finfo answered HTTP 503" }],
    });
  });

  it("does not apply a reload the feed's history cannot cover", async () => {
    const d = deps({ fetchHistory: async () => [bar("SSI", "2026-01-14", 26.657)] });
    const result = await reconcileAdjustments(d.deps, "2026-01-14");
    expect(result).toMatchObject({ ok: true, reloaded: [], failed: [{ symbol: "SSI" }] });
    expect(d.applied).toHaveLength(0);
  });
});

describe("planMarketBarBackfill", () => {
  const tradingDays = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];
  const settled = () => null;

  it("takes the newest N trading sessions, oldest first", () => {
    const plan = planMarketBarBackfill({ tradingDays, sessionsWithRows: new Set(), unsettled: settled, sessions: 3 });
    expect(plan).toEqual([
      { session: "2026-12-18", action: "fetch" },
      { session: "2026-12-21", action: "fetch" },
      { session: "2026-12-22", action: "fetch" },
    ]);
  });

  it("never touches a session that has rows, and leaves an open session alone", () => {
    const plan = planMarketBarBackfill({
      tradingDays,
      sessionsWithRows: new Set(["2026-12-21"]),
      unsettled: (s) => (s === "2026-12-22" ? "session_in_progress" : null),
      sessions: 3,
    });
    expect(plan).toEqual([
      { session: "2026-12-18", action: "fetch" },
      { session: "2026-12-21", action: "skip", reason: "already_has_rows" },
      { session: "2026-12-22", action: "skip", reason: "session_in_progress" },
    ]);
  });

  it("takes a date range instead, trading sessions only", () => {
    const plan = planMarketBarBackfill({
      tradingDays,
      sessionsWithRows: new Set(),
      unsettled: settled,
      from: "2026-12-17",
      to: "2026-12-20",
    });
    expect(plan.map((p) => p.session)).toEqual(["2026-12-17", "2026-12-18"]);
  });

  it("refuses a missing, malformed or inverted selection", () => {
    const base = { tradingDays, sessionsWithRows: new Set<string>(), unsettled: settled };
    expect(() => planMarketBarBackfill(base)).toThrow(/--sessions/);
    expect(() => planMarketBarBackfill({ ...base, sessions: 0 })).toThrow(/--sessions/);
    expect(() => planMarketBarBackfill({ ...base, from: "2026-12-17" })).toThrow(/both/);
    expect(() => planMarketBarBackfill({ ...base, from: "2026-12-22", to: "2026-12-17" })).toThrow(/after/);
  });
});
