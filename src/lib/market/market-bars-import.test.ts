import { describe, expect, it } from "vitest";
import type { MarketBarRecord, MarketBarRow } from "@/lib/market/market-bars-finfo";
import {
  importRecentMarketBarSessions,
  importWarnings,
  sessionsLeftMissing,
  type MarketBarImportDeps,
} from "@/lib/market/market-bars-import";

const DAYS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];

function sessionRows(day: string, symbols = 150): MarketBarRow[] {
  return Array.from({ length: symbols }, (_, i) => ({
    symbol: `S${String(i).padStart(3, "0")}`,
    date: day,
    floor: "HOSE" as const,
    type: "STOCK",
    open: 30, high: 31, low: 29, close: 30,
    basicPrice: 30, ceilingPrice: 32.1, floorPrice: 27.9,
    adOpen: 30, adHigh: 31, adLow: 29, adClose: 30,
    nmVolume: 1000, nmValue: 30_000_000, ptVolume: 0, ptValue: 0,
  }));
}

/** A table and a feed. `now` is the evening (17:00 ICT) of the day of the run. */
function world(options: { feedDown?: Set<string>; emptyAtFeed?: Set<string> } = {}) {
  const table = new Map<string, MarketBarRecord[]>();
  const state = { today: "", fetched: [] as string[], feedDown: options.feedDown ?? new Set<string>() };
  const deps: MarketBarImportDeps = {
    recentTradingDays: async (upTo, count) => DAYS.filter((d) => d <= upTo).slice(-count),
    sessionsWithRows: async (sessions) => new Set(sessions.filter((s) => (table.get(s)?.length ?? 0) > 0)),
    fetchSession: async (session) => {
      state.fetched.push(session);
      if (state.feedDown.has(session)) throw new Error("finfo answered HTTP 503");
      const rows = options.emptyAtFeed?.has(session) ? [] : sessionRows(session);
      return { rows, otherFloors: 0, withoutPrice: 0, readAt: new Date(`${state.today}T10:00:00.000Z`) };
    },
    write: async (records, { onlyIfEmpty }) => {
      const day = records[0]!.date.toISOString().slice(0, 10);
      const existing = table.get(day) ?? [];
      if (onlyIfEmpty && existing.length > 0) return null;
      const known = new Set(existing.map((r) => r.symbol));
      const added = records.filter((r) => !known.has(r.symbol));
      table.set(day, [...existing, ...added]);
      return { created: added.length, alreadyStored: records.length - added.length };
    },
  };
  return {
    table,
    state,
    deps,
    run: (session: string, over: Partial<MarketBarImportDeps> = {}) => {
      state.today = session;
      state.fetched = [];
      return importRecentMarketBarSessions({ ...deps, ...over }, { session });
    },
  };
}

describe("importRecentMarketBarSessions", () => {
  it("on an ordinary day stores the session of the run and asks for nothing else", async () => {
    const w = world();
    for (const d of DAYS.slice(0, 5)) w.table.set(d, [{ symbol: "X" } as MarketBarRecord]);
    const result = await w.run("2026-12-21");
    expect(result.target).toMatchObject({ outcome: "stored", rows: 150, source: "vndirect:finfo" });
    expect(result.caughtUp).toEqual([]);
    expect(w.state.fetched).toEqual(["2026-12-21"]);
  });

  it("a session the run of its own day could not store is stored by the next day's run, after that day's own", async () => {
    const w = world();
    for (const d of DAYS.slice(0, 5)) w.table.set(d, [{ symbol: "X" } as MarketBarRecord]);

    // Monday the 21st: the feed is down.
    w.state.feedDown.add("2026-12-21");
    const monday = await w.run("2026-12-21");
    expect(monday.target).toEqual({ session: "2026-12-21", outcome: "failed", error: "finfo answered HTTP 503" });
    expect(w.table.has("2026-12-21")).toBe(false);
    expect(sessionsLeftMissing(monday).map((s) => s.session)).toEqual(["2026-12-21"]);

    // Tuesday: the feed is back. Both sessions are stored, the run's own first.
    w.state.feedDown.clear();
    const tuesday = await w.run("2026-12-22");
    expect(w.state.fetched).toEqual(["2026-12-22", "2026-12-21"]);
    expect(tuesday.caughtUp).toMatchObject([
      // Read a day late: its adjusted prices are of the 22nd and the row says so.
      { session: "2026-12-21", outcome: "stored", rows: 150, source: "vndirect:finfo:backfill" },
    ]);
    expect(tuesday.target).toMatchObject({ session: "2026-12-22", outcome: "stored", source: "vndirect:finfo" });
    expect(w.table.get("2026-12-21")).toHaveLength(150);
    expect(w.table.get("2026-12-21")![0]!.adjustedAsOf.toISOString().slice(0, 10)).toBe("2026-12-22");
    expect(sessionsLeftMissing(tuesday)).toEqual([]);
    expect(importWarnings(tuesday)).toEqual([]);
  });

  it("fills several missed sessions, and only those within the last ten", async () => {
    const days = Array.from({ length: 14 }, (_, i) => `2026-11-${String(i + 2).padStart(2, "0")}`);
    const w = world();
    w.state.today = days.at(-1)!;
    const result = await importRecentMarketBarSessions(
      { ...w.deps, recentTradingDays: async (upTo, count) => days.filter((d) => d <= upTo).slice(-count) },
      { session: days.at(-1)! }
    );
    // Ten earlier sessions and the run's own; the three oldest are out of reach.
    expect(result.caughtUp.map((s) => s.session)).toEqual(days.slice(3, 13));
    expect(result.target.session).toBe(days[13]);
    expect(w.table.size).toBe(11);
  });

  it("says so when the session it could not load is out of the next run's reach", async () => {
    const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 2).padStart(2, "0")}`);
    const run = async (bad: string) => {
      const w = world({ feedDown: new Set([bad]) });
      const at = async (session: string) => {
        w.state.today = session;
        return importRecentMarketBarSessions(
          { ...w.deps, recentTradingDays: async (upTo, count) => days.filter((d) => d <= upTo).slice(-count) },
          { session }
        );
      };
      return { today: importWarnings(await at(days[10]!)), next: await at(days[11]!) };
    };
    const oldest = await run(days[0]!);
    expect(oldest.today).toHaveLength(2);
    expect(oldest.today[1]).toContain(`--from ${days[0]} --to ${days[0]} --apply`);
    // And it is true: the next session's run does not look at it.
    expect(oldest.next.caughtUp.map((s) => s.session)).not.toContain(days[0]);
    // The one after the oldest is tried again, and is not announced as lost.
    const second = await run(days[1]!);
    expect(second.today).toHaveLength(1);
    expect(second.next.caughtUp.map((s) => s.session)).toContain(days[1]);
  });

  it("never touches an earlier session that has rows, and only adds to the run's own", async () => {
    const w = world();
    for (const d of DAYS.slice(0, 6)) w.table.set(d, [{ symbol: "KEEP", date: new Date(`${d}T00:00:00.000Z`) } as MarketBarRecord]);
    w.table.set("2026-12-22", [{ symbol: "S000", adClose: 99, date: new Date("2026-12-22T00:00:00.000Z") } as MarketBarRecord]);
    const result = await w.run("2026-12-22");
    expect(w.state.fetched).toEqual(["2026-12-22"]);
    expect(result.target).toMatchObject({ outcome: "stored", rows: 149, alreadyStored: 1 });
    expect(w.table.get("2026-12-22")!.find((r) => r.symbol === "S000")!.adClose).toBe(99);
    expect(w.table.get("2026-12-21")).toHaveLength(1);
  });

  it("carries on with the run's own session when an older one cannot be loaded, and names it", async () => {
    const w = world({ feedDown: new Set(["2026-12-18"]) });
    for (const d of DAYS.slice(0, 4)) w.table.set(d, [{ symbol: "X" } as MarketBarRecord]);
    w.table.set("2026-12-21", [{ symbol: "X" } as MarketBarRecord]);
    const result = await w.run("2026-12-22");
    expect(result.caughtUp).toEqual([{ session: "2026-12-18", outcome: "failed", error: "finfo answered HTTP 503" }]);
    expect(result.target).toMatchObject({ outcome: "stored" });
    const [line, ...more] = importWarnings(result);
    expect(more).toEqual([]);
    expect(line).toMatch(/^::warning title=market_daily_bars sessions::1 session\(s\) still have no bars/);
    expect(line).toContain("2026-12-18 (finfo answered HTTP 503)");
  });

  it("an earlier session the feed has nothing for is reported as a gap; the run's own, refused, is not", async () => {
    const w = world({ emptyAtFeed: new Set(["2026-12-21", "2026-12-22"]) });
    for (const d of DAYS.slice(0, 5)) w.table.set(d, [{ symbol: "X" } as MarketBarRecord]);
    const result = await w.run("2026-12-22");
    expect(result.caughtUp).toMatchObject([{ session: "2026-12-21", outcome: "refused", refusal: "no_rows" }]);
    expect(result.target).toMatchObject({ outcome: "refused", refusal: "no_rows" });
    expect(sessionsLeftMissing(result).map((s) => s.session)).toEqual(["2026-12-21"]);
  });

  it("starts nothing new once the run is out of time, and says which sessions wait", async () => {
    const w = world();
    let calls = 0;
    const result = await w.run("2026-12-22", { outOfTime: () => (calls += 1) > 2 });
    // Six earlier sessions are missing; the run's own and the oldest missed one
    // are loaded before the time is up.
    expect(result.target).toMatchObject({ session: "2026-12-22", outcome: "stored" });
    expect(result.caughtUp.map((s) => s.outcome)).toEqual(["stored", "out_of_time", "out_of_time", "out_of_time", "out_of_time", "out_of_time"]);
    expect(importWarnings(result)[0]).toContain("5 session(s) still have no bars");
  });

  it("two missed sessions that fail slowly do not keep the run's own session from being stored", async () => {
    // Each failing read uses 150 of the run's 240 seconds (every retry used up).
    const w = world({ feedDown: new Set(["2026-12-18", "2026-12-21"]) });
    for (const d of DAYS.slice(0, 4)) w.table.set(d, [{ symbol: "X" } as MarketBarRecord]);
    let elapsed = 0;
    const slow: Partial<MarketBarImportDeps> = {
      fetchSession: async (session) => {
        if (w.state.feedDown.has(session)) elapsed += 150;
        return w.deps.fetchSession(session);
      },
      outOfTime: () => elapsed >= 240,
    };
    const result = await w.run("2026-12-22", slow);

    expect(w.state.fetched[0]).toBe("2026-12-22");
    expect(result.target).toMatchObject({ session: "2026-12-22", outcome: "stored", rows: 150, source: "vndirect:finfo" });
    expect(w.table.get("2026-12-22")).toHaveLength(150);
    expect(result.caughtUp.map((s) => [s.session, s.outcome])).toEqual([
      ["2026-12-18", "failed"],
      ["2026-12-21", "failed"],
    ]);
    // The gap does not grow: the next day finds the same two sessions and no third.
    w.state.feedDown.clear();
    const next = await w.run("2026-12-22");
    expect(next.target).toMatchObject({ outcome: "stored", rows: 0, alreadyStored: 150 });
    expect(next.caughtUp.map((s) => [s.session, s.outcome])).toEqual([
      ["2026-12-18", "stored"],
      ["2026-12-21", "stored"],
    ]);
    expect(sessionsLeftMissing(next)).toEqual([]);
  });
});
