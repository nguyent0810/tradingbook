import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AdjustmentReloadPlan } from "@/lib/market/market-bars-adjustment";
import { vnCalendarDay, type MarketBarRow } from "@/lib/market/market-bars-finfo";
import {
  dryRunFoundReadjusted,
  planAdjustmentChecks,
  workingDayNumber,
  planMarketBarBackfill,
  reconcileIsClean,
  reconcileStoredAdjustments,
  reconcileWarnings,
  type AdjustmentCandidate,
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

/**
 * A small market. Raw closes never change; on an ex-rights day the feed
 * multiplies the adjusted close of every EARLIER date of that symbol, from
 * that day on. The table keeps, with each row, the day it was read.
 */
type Stored = { symbol: string; date: string; adClose: number; readOn: string };
type Event = { symbol: string; exDate: string; factor: number };

function world(raw: Record<string, Record<string, number>>, events: Event[]) {
  const table: Stored[] = [];
  const state = { today: "" };
  const calls = { sessions: [] as string[], histories: [] as string[] };
  const applied: AdjustmentReloadPlan[] = [];

  const adjusted = (symbol: string, date: string, asOf: string) => {
    let price = raw[symbol]![date]!;
    for (const e of events) if (e.symbol === symbol && e.exDate > date && e.exDate <= asOf) price *= e.factor;
    return Math.round(price * 1000) / 1000;
  };
  const symbolsOn = (session: string) => Object.keys(raw).filter((s) => raw[s]![session] !== undefined);
  const feedSession = (session: string) => symbolsOn(session).map((s) => bar(s, session, adjusted(s, session, state.today)));

  /** The evening import of `session`, or a history load of it on a later day. */
  const store = (session: string, readOn = session) => {
    for (const symbol of symbolsOn(session)) {
      if (table.some((r) => r.symbol === symbol && r.date === session)) continue;
      table.push({ symbol, date: session, adClose: adjusted(symbol, session, readOn), readOn });
    }
  };

  const deps: ReconcileDeps = {
    candidates: async (scope) => {
      const newest = table.map((r) => r.date).sort().at(-1);
      const wanted = new Set(
        table.filter((r) => scope === "all" || r.date === newest).map((r) => r.symbol)
      );
      const out: AdjustmentCandidate[] = [];
      for (const symbol of [...wanted].sort()) {
        const rows = table.filter((r) => r.symbol === symbol);
        const readOn = rows.map((r) => r.readOn).sort()[0]!;
        const dates = rows.filter((r) => r.readOn === readOn).map((r) => r.date).sort();
        out.push({ symbol, readOn, oldest: dates[0]!, newest: dates.at(-1)! });
      }
      return out;
    },
    storedSessions: async () => [...new Set(table.map((r) => r.date))].sort(),
    storedAdCloses: async (session) => table.filter((r) => r.date === session).map((r) => ({ symbol: r.symbol, adClose: r.adClose })),
    storedDates: async (symbol) => table.filter((r) => r.symbol === symbol).map((r) => r.date).sort(),
    fetchSession: async (session) => {
      calls.sessions.push(session);
      return feedSession(session);
    },
    fetchHistory: async (symbol, fromDay) => {
      calls.histories.push(`${symbol} from ${fromDay}`);
      const rows = Object.keys(raw[symbol]!)
        .filter((d) => d >= fromDay && d <= state.today)
        .sort()
        .map((d) => bar(symbol, d, adjusted(symbol, d, state.today)));
      // 17:00 ICT of the day of the run.
      return { rows, readAt: new Date(`${state.today}T10:00:00.000Z`) };
    },
    apply: async (plan, readAt) => {
      applied.push(plan);
      for (const u of plan.updates) {
        const row = table.find((r) => r.symbol === plan.symbol && r.date === u.date)!;
        row.adClose = u.adClose;
        row.readOn = vnCalendarDay(readAt).toISOString().slice(0, 10);
      }
      return plan.updates.length;
    },
  };

  return {
    table,
    calls,
    applied,
    store,
    deps,
    /** Run the check on `today`, as the daily import does after storing. */
    run: (
      today: string,
      over: Partial<ReconcileDeps> = {},
      mode: "daily" | "full" | "exact" = "daily",
      maxSymbols?: number,
      outOfTime?: () => boolean
    ) => {
      state.today = today;
      return reconcileStoredAdjustments({ ...deps, ...over }, { mode, today, maxSymbols, outOfTime });
    },
    /** Symbols whose stored series is not what the feed says today: on two bases. */
    spliced: (today: string) => {
      const bad = new Set<string>();
      for (const r of table) if (Math.abs(r.adClose - adjusted(r.symbol, r.date, today)) > 1e-9) bad.add(r.symbol);
      return [...bad].sort();
    },
  };
}

const D = (n: number) => `2026-01-${String(n).padStart(2, "0")}`;
/** Closes for days from..to. */
const flat = (from: number, to: number, close: number, skip: number[] = []) =>
  Object.fromEntries(
    Array.from({ length: to - from + 1 }, (_, i) => from + i)
      .filter((n) => !skip.includes(n))
      .map((n) => [D(n), close])
  );

/** SSI goes ex-rights on the 15th (33.35 -> 26.657 for the 14th, as on the real feed). */
const SSI_EVENT: Event = { symbol: "SSI", exDate: D(15), factor: 26.657 / 33.35 };
const market = () => world({ SSI: flat(9, 19, 33.35), HPG: flat(9, 19, 27) }, [SSI_EVENT]);

describe("reconcileStoredAdjustments: an ordinary run", () => {
  it("reloads the one symbol the feed re-adjusted, for every stored date", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    // Stored on the 14th before the event, on the 15th after it: a false fall.
    expect(w.spliced(D(15))).toEqual(["SSI"]);

    const result = await w.run(D(15));
    expect(result).toMatchObject({
      ok: true,
      mode: "daily",
      sessionsRead: 1,
      compared: 2,
      reloaded: [{ symbol: "SSI", session: D(12), storedAdClose: 33.35, freshAdClose: 26.657, dates: 4, written: true }],
      failed: [],
      unchecked: [],
    });
    expect(reconcileIsClean(result)).toBe(true);
    expect(w.calls.histories).toEqual([`SSI from ${D(12)}`]);
    expect(w.spliced(D(15))).toEqual([]);
  });

  it("writes nothing in a dry run, and still says what it would reload", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const result = await w.run(D(15), { apply: undefined });
    expect(result).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI", written: false }] });
    expect(w.applied).toHaveLength(0);
    expect(w.spliced(D(15))).toEqual(["SSI"]);
  });

  it("does nothing on a day without a corporate action, with one request", async () => {
    const w = market();
    for (const n of [12, 13, 14]) w.store(D(n));
    const result = await w.run(D(14));
    expect(result).toMatchObject({ ok: true, reloaded: [], failed: [], sessionsRead: 1 });
    expect(w.calls.histories).toEqual([]);
  });

  it("does not read the feed again for rows it read today", async () => {
    const w = market();
    // A history load on the 19th of an empty table: every row was read today.
    for (const n of [12, 13, 14, 15, 16]) w.store(D(n), D(19));
    const result = await w.run(D(19), {}, "full");
    expect(result).toMatchObject({ ok: true, sessionsRead: 0, compared: 0, readToday: 2, reloaded: [] });
    expect(w.calls.sessions).toEqual([]);
  });
});

describe("reconcileStoredAdjustments: the day reloaded prices are as of", () => {
  it("is the day the symbol's history was read, not the day the run began", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    // The run starts late on the 15th; the history answer arrives at 00:10 ICT on the 16th.
    const readAt = new Date("2026-01-15T17:10:00.000Z");
    const stamps: Date[] = [];
    await w.run(D(15), {
      fetchHistory: async (symbol, from) => ({ rows: (await w.deps.fetchHistory(symbol, from)).rows, readAt }),
      apply: async (plan, at) => {
        stamps.push(at);
        return w.deps.apply!(plan, at);
      },
    });
    expect(stamps).toEqual([readAt]);
    expect(w.table.filter((r) => r.symbol === "SSI").map((r) => r.readOn)).toEqual([D(16), D(16), D(16), D(16)]);
  });
});

describe("reconcileStoredAdjustments: it heals itself", () => {
  it("a check that failed on the day of the event is made good by the next day's run", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));

    // The 15th: the feed cannot be read again. Nothing is reloaded.
    const failedRun = await w.run(D(15), {
      fetchSession: async () => {
        throw new Error("finfo answered HTTP 503");
      },
    });
    expect(failedRun).toMatchObject({
      ok: true,
      reloaded: [],
      unchecked: [{ session: D(12), symbols: 2, reason: "finfo answered HTTP 503" }],
    });
    expect(reconcileIsClean(failedRun)).toBe(false);
    expect(w.spliced(D(15))).toEqual(["SSI"]);

    // The 16th. The session stored just before it is the 15th, already on the
    // new basis: comparing that one (what the first version did) sees nothing.
    w.store(D(16));
    const stored15 = await w.deps.storedAdCloses(D(15));
    expect(stored15.find((r) => r.symbol === "SSI")!.adClose).toBe(33.35);
    const next = await w.run(D(16));
    expect(next).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI", dates: 5, written: true }], unchecked: [] });
    expect(w.spliced(D(16))).toEqual([]);
  });

  it("the same when it was the symbol's history that could not be read", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const failedRun = await w.run(D(15), {
      fetchHistory: async () => {
        throw new Error("socket hang up");
      },
    });
    expect(failedRun).toMatchObject({ ok: true, reloaded: [], failed: [{ symbol: "SSI", reason: "socket hang up" }] });
    w.store(D(16));
    expect(await w.run(D(16))).toMatchObject({ reloaded: [{ symbol: "SSI" }] });
    expect(w.spliced(D(16))).toEqual([]);
  });

  it("the same when the run was refused for too many symbols: found again every day until it is lifted", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const refused = await w.run(D(15), {}, "daily", 0);
    expect(refused).toMatchObject({ ok: false, reason: "too_many_readjusted", readjusted: 1, symbols: ["SSI"] });
    expect(w.applied).toHaveLength(0);

    w.store(D(16));
    expect(await w.run(D(16), {}, "daily", 0)).toMatchObject({ ok: false, symbols: ["SSI"] });
    // The manual command has no ceiling.
    expect(await w.run(D(16), {}, "full")).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI" }] });
    expect(w.spliced(D(16))).toEqual([]);
  });

  it("several days of failures later it is still found", async () => {
    const w = market();
    for (const n of [12, 13, 14]) w.store(D(n));
    for (const n of [15, 16, 19]) w.store(D(n)); // no check ran on any of these days
    expect(await w.run(D(19))).toMatchObject({ reloaded: [{ symbol: "SSI", dates: 6 }] });
    expect(w.spliced(D(19))).toEqual([]);
  });

  it("finds a symbol that had no row on the session before the event", async () => {
    // VIC is suspended on the 14th and comes back, ex-rights, on the 15th.
    const w = world(
      { VIC: flat(12, 16, 50, [14]), HPG: flat(12, 16, 27) },
      [{ symbol: "VIC", exDate: D(15), factor: 0.8 }]
    );
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    expect((await w.deps.storedAdCloses(D(14))).map((r) => r.symbol)).toEqual(["HPG"]);
    expect(await w.run(D(15))).toMatchObject({ reloaded: [{ symbol: "VIC", dates: 3 }] });
    expect(w.spliced(D(15))).toEqual([]);
  });

  it("finds stale rows that are not the oldest ones, after a later history load", async () => {
    const w = market();
    // Evening imports of the 13th and 14th, the event on the 15th, two more
    // evenings, and no check succeeded. Then a history load on the 19th adds
    // the 9th and the 12th, read on the 19th: the OLDEST stored rows are
    // fresh, the stale ones (13th, 14th) are in the middle.
    for (const n of [13, 14, 15, 16]) w.store(D(n));
    for (const n of [9, 12]) w.store(D(n), D(19));
    expect(w.spliced(D(19))).toEqual(["SSI"]);

    const result = await w.run(D(19), {}, "full");
    expect(result).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI", session: D(13), dates: 6 }] });
    expect(w.spliced(D(19))).toEqual([]);
  });

  it("a symbol with no row on the newest session waits for the full check", async () => {
    // OLD stops trading after the 13th; its history was re-adjusted on the 15th.
    const w = world(
      { OLD: flat(12, 13, 10), HPG: flat(12, 16, 27) },
      [{ symbol: "OLD", exDate: D(15), factor: 0.5 }]
    );
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    expect(await w.run(D(15))).toMatchObject({ ok: true, reloaded: [] });
    expect(await w.run(D(15), {}, "full")).toMatchObject({ reloaded: [{ symbol: "OLD", dates: 2 }] });
  });
});

describe("reconcileStoredAdjustments: failures and limits", () => {
  it("reports a symbol it could not reload and carries on with the others", async () => {
    const w = world({ SSI: flat(12, 16, 33.35), HPG: flat(12, 16, 27) }, [
      SSI_EVENT,
      { symbol: "HPG", exDate: D(15), factor: 0.9 },
    ]);
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const result = await w.run(D(15), {
      fetchHistory: async (symbol, from) => {
        if (symbol === "HPG") throw new Error("finfo answered HTTP 503");
        return w.deps.fetchHistory(symbol, from);
      },
    });
    expect(result).toMatchObject({
      ok: true,
      reloaded: [{ symbol: "SSI" }],
      failed: [{ symbol: "HPG", reason: "finfo answered HTTP 503" }],
    });
    expect(w.spliced(D(15))).toEqual(["HPG"]);
  });

  it("does not apply a reload the feed's history cannot cover", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const result = await w.run(D(15), {
      fetchHistory: async () => ({ rows: [bar("SSI", D(15), 33.35)], readAt: new Date() }),
    });
    expect(result).toMatchObject({ ok: true, reloaded: [], failed: [{ symbol: "SSI" }] });
    expect(result.ok && result.failed[0]!.reason).toMatch(/3 stored date\(s\) not in the feed's history, first 2026-01-12/);
    expect(w.applied).toHaveLength(0);
  });

  it("one session that cannot be read does not stop the others being checked", async () => {
    // NEW is listed on the 14th, so its stalest row is of another session than the others'.
    const w = world({ SSI: flat(12, 16, 33.35), NEW: flat(14, 16, 8) }, [
      SSI_EVENT,
      { symbol: "NEW", exDate: D(15), factor: 0.5 },
    ]);
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const result = await w.run(D(15), {
      fetchSession: async (session) => {
        if (session === D(12)) throw new Error("timeout");
        return w.deps.fetchSession(session);
      },
    });
    expect(result).toMatchObject({
      ok: true,
      reloaded: [{ symbol: "NEW", session: D(14) }],
      unchecked: [{ session: D(12), symbols: 1, reason: "timeout" }],
    });
  });

  it("exact mode sees a row read on the day of the event but before the feed re-adjusted", async () => {
    const w = market();
    // Everything read on the 15th; the 14th was read in the early hours, on the old basis.
    for (const n of [12, 13, 15]) w.store(D(n), D(15));
    w.table.push({ symbol: "SSI", date: D(14), adClose: 33.35, readOn: D(15) });
    w.table.push({ symbol: "HPG", date: D(14), adClose: 27, readOn: D(15) });

    // Read on a later day, the stalest-row check may pick a row that is fine.
    expect(await w.run(D(16), {}, "full")).toMatchObject({ ok: true, reloaded: [] });
    expect(w.spliced(D(16))).toEqual(["SSI"]);

    const exact = await w.run(D(16), {}, "exact");
    expect(exact).toMatchObject({ ok: true, mode: "exact", sessionsRead: 4, reloaded: [{ symbol: "SSI", session: D(14) }] });
    expect(w.spliced(D(16))).toEqual([]);
  });
});

describe("reconcileStoredAdjustments: a time limit", () => {
  const TWO_EVENTS: Event[] = [SSI_EVENT, { symbol: "HPG", exDate: D(15), factor: 0.9 }];
  const both = () => world({ SSI: flat(9, 19, 33.35), HPG: flat(9, 19, 27) }, TWO_EVENTS);

  it("stops between two symbols, leaves the second whole, and the next run reloads it", async () => {
    const w = both();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    expect(w.spliced(D(15))).toEqual(["HPG", "SSI"]);

    // Time for the session to be read and one symbol to be reloaded.
    let asked = 0;
    const first = await w.run(D(15), {}, "daily", undefined, () => (asked += 1) > 2);
    expect(first).toMatchObject({
      ok: true,
      sessionsRead: 1,
      reloaded: [{ symbol: "HPG", dates: 4 }],
      failed: [],
      stoppedForTime: { sessions: 0, symbols: ["SSI"] },
    });
    expect(reconcileIsClean(first)).toBe(false);
    // HPG is on one basis; SSI is exactly as it was, not half written.
    expect(w.spliced(D(15))).toEqual(["SSI"]);
    const [line, ...more] = reconcileWarnings(first);
    expect(more).toEqual([]);
    expect(line).toContain("the run stopped at its time limit");
    expect(line).toContain("1 re-adjusted symbol(s) NOT reloaded (on two bases until the next run): SSI");

    // The next day's run starts from what is stored and finds SSI again.
    w.store(D(16));
    const second = await w.run(D(16));
    expect(second).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI" }], stoppedForTime: { sessions: 0, symbols: [] } });
    expect(reconcileIsClean(second)).toBe(true);
    expect(w.spliced(D(16))).toEqual([]);
  });

  it("reads no session at all when the time is already up, and says so", async () => {
    const w = both();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const result = await w.run(D(15), {}, "daily", undefined, () => true);
    expect(result).toMatchObject({ ok: true, sessionsRead: 0, compared: 0, reloaded: [], stoppedForTime: { sessions: 1, symbols: [] } });
    expect(w.calls.sessions).toEqual([]);
    expect(reconcileIsClean(result)).toBe(false);
    expect(reconcileWarnings(result)[0]).toContain("1 stored session(s) not read again");
  });
});

describe("the weekly exact check", () => {
  it("stopped by its time limit, names what it had found and does not promise that a later run does the rest", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    let asked = 0;
    const result = await w.run(D(15), {}, "exact", undefined, () => (asked += 1) > 2);
    expect(result).toMatchObject({ sessionsRead: 2, stoppedForTime: { sessions: 2 } });
    const [line] = reconcileWarnings(result);
    expect(line).toContain("2 stored session(s) not read again");
    // It starts from the oldest session every week: the same ones would be left out again.
    expect(line).not.toContain("does them");
    expect(line).toContain("--budget-seconds");
  });

  it("stopped after it had found symbols, says how to reload them: no later run will", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const [line] = reconcileWarnings({
      ...(await w.run(D(15), {}, "exact")),
      stoppedForTime: { sessions: 3, symbols: ["LSG", "SIV"] },
    } as never);
    expect(line).toContain("LSG, SIV");
    expect(line).toContain("npx tsx scripts/reconcile-market-bars.ts --exact --apply");
    expect(line).not.toContain("until the next run");
  });

  it("ends by itself well before GitHub stops the job, which would print nothing", () => {
    const yml = readFileSync(".github/workflows/market-bars-exact-check.yml", "utf8");
    const jobMinutes = Number(/timeout-minutes: (\d+)/.exec(yml)![1]);
    const budget = /run: npx tsx scripts\/reconcile-market-bars\.ts --exact --budget-seconds (\d+)/.exec(yml);
    expect(budget).not.toBeNull();
    // Setup before it, and one session with every retry used up after it.
    expect(Number(budget![1]) / 60).toBeLessThanOrEqual(jobMinutes - 8);
  });
});

describe("reconcileWarnings", () => {
  it("says nothing after a clean run, reloads included", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    expect(reconcileWarnings(await w.run(D(15)))).toEqual([]);
  });

  it("a dry run that finds a re-adjusted symbol names it and the command that reloads it", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const result = await w.run(D(15), { apply: undefined }, "exact");
    expect(result).toMatchObject({ ok: true, reloaded: [{ symbol: "SSI", written: false }] });
    expect(dryRunFoundReadjusted(result)).toBe(true);
    const lines = reconcileWarnings(result);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("dry run: 1 symbol(s) are re-adjusted at the feed and NOT yet reloaded");
    expect(lines[0]).toContain("npx tsx scripts/reconcile-market-bars.ts --exact --apply");
    expect(lines[0]).toContain("Symbols: SSI");
    // Nothing was written.
    expect(w.spliced(D(15))).toEqual(["SSI"]);
    // A run that writes says nothing and is not "found by a dry run".
    const written = await w.run(D(15));
    expect(dryRunFoundReadjusted(written)).toBe(false);
    expect(reconcileWarnings(written)).toEqual([]);
  });

  it("says how many sessions the daily limit left for a later run", () => {
    const lines = reconcileWarnings({
      ok: true,
      mode: "daily",
      sessionsRead: 40,
      compared: 900,
      readToday: 0,
      deferred: { sessions: 234, symbols: 260 },
      unchecked: [],
      stoppedForTime: { sessions: 0, symbols: [] },
      reloaded: [],
      failed: [],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^::warning title=market_daily_bars adjusted prices::234 stored session\(s\) \(260 symbol\(s\)\) were left for a later run/);
    expect(lines[0]).toContain("npx tsx scripts/reconcile-market-bars.ts (dry run)");
  });

  it("names the symbols the ceiling stopped, and the command that lifts it", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const [line, ...more] = reconcileWarnings(await w.run(D(15), {}, "daily", 0));
    expect(more).toEqual([]);
    expect(line).toMatch(/^::warning title=market_daily_bars adjusted prices::1 symbols look re-adjusted at once/);
    expect(line).toContain("NOTHING was reloaded");
    expect(line).toContain("npx tsx scripts/reconcile-market-bars.ts --apply");
    expect(line).toMatch(/Symbols: SSI$/);
  });

  it("names a symbol that could not be reloaded, with the reason", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const lines = reconcileWarnings(
      await w.run(D(15), {
        fetchHistory: async () => {
          throw new Error("finfo answered HTTP 503");
        },
      })
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^::warning /);
    expect(lines[0]).toContain("NOT reloaded");
    expect(lines[0]).toContain("SSI (finfo answered HTTP 503)");
  });

  it("names a session that could not be read again", async () => {
    const w = market();
    for (const n of [12, 13, 14, 15]) w.store(D(n));
    const lines = reconcileWarnings(
      await w.run(D(15), {
        fetchSession: async () => {
          throw new Error("timeout");
        },
      })
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("NOT checked");
    expect(lines[0]).toContain("2026-01-12 (2 symbol(s): timeout)");
  });

  it("keeps a long list on one line: forty names and a count", () => {
    const symbols = Array.from({ length: 200 }, (_, i) => `S${String(i).padStart(3, "0")}`);
    const [line] = reconcileWarnings({
      ok: false,
      reason: "too_many_readjusted",
      readjusted: 200,
      symbols,
      mode: "daily",
      sessionsRead: 1,
      compared: 1500,
      readToday: 0,
      deferred: { sessions: 0, symbols: 0 },
      unchecked: [],
      stoppedForTime: { sessions: 0, symbols: [] },
    });
    expect(line).toContain("S039 and 160 more");
    expect(line).not.toContain("S040");
    expect(line).not.toContain("\n");
  });
});

describe("planAdjustmentChecks", () => {
  const c = (symbol: string, readOn: string, oldest: string, newest: string): AdjustmentCandidate => ({ symbol, readOn, oldest, newest });

  it("checks nearly the whole market with one request after a history load", () => {
    // Loaded on the 19th: most symbols from the 2nd to the 16th; one listed on
    // the 9th, one that stopped on the 13th.
    const plan = planAdjustmentChecks(
      [
        c("AAA", D(19), D(2), D(16)),
        c("BBB", D(19), D(2), D(16)),
        c("NEW", D(19), D(9), D(16)),
        c("OLD", D(19), D(2), D(13)),
      ],
      { today: D(20) }
    );
    // AAA and BBB could go either way; NEW only shares the 16th, OLD only the 2nd.
    expect(plan.checks.map((k) => [k.session, [...(k.symbols as Set<string>)].sort()])).toEqual([
      [D(2), ["AAA", "BBB", "OLD"]],
      [D(16), ["NEW"]],
    ]);
    expect(plan.deferred).toEqual({ sessions: 0, symbols: 0 });
  });

  it("leaves out symbols read today and counts them", () => {
    const plan = planAdjustmentChecks([c("AAA", D(20), D(2), D(16)), c("BBB", D(19), D(2), D(16))], { today: D(20) });
    expect(plan.readToday).toBe(1);
    expect(plan.checks).toHaveLength(1);
    expect([...(plan.checks[0]!.symbols as Set<string>)]).toEqual(["BBB"]);
  });

  it("above the limit, always reads the fullest session and gives the others a turn within days", () => {
    // 100 symbols share the 2nd; ten more each have a session of their own.
    const candidates = [
      ...Array.from({ length: 100 }, (_, i) => c(`S${i}`, D(5), D(2), D(2))),
      ...Array.from({ length: 10 }, (_, i) => c(`T${i}`, D(5), D(6 + i), D(6 + i))),
    ];
    const seen = new Set<string>();
    // Monday the 21st to Thursday the 24th.
    for (let day = 21; day < 25; day += 1) {
      const plan = planAdjustmentChecks(candidates, { today: D(day), maxSessions: 4 });
      expect(plan.checks).toHaveLength(4);
      expect(plan.checks[0]!.session).toBe(D(2));
      expect(plan.deferred).toEqual({ sessions: 7, symbols: 7 });
      for (const k of plan.checks) seen.add(k.session);
    }
    // 1 + 10 sessions, three of the ten a day: all read within four days.
    expect(seen.size).toBe(11);
  });

  /** Every Monday-to-Friday day from `from`, `count` of them. */
  const workingDays = (from: string, count: number): string[] => {
    const out: string[] = [];
    for (let t = Date.parse(`${from}T00:00:00.000Z`); out.length < count; t += 86_400_000) {
      const weekday = new Date(t).getUTCDay();
      if (weekday !== 0 && weekday !== 6) out.push(new Date(t).toISOString().slice(0, 10));
    }
    return out;
  };

  it("counts working days: a weekend adds nothing, each weekday adds one", () => {
    const days = workingDays("2026-12-14", 15);
    const numbers = days.map(workingDayNumber);
    expect(numbers.map((n) => n - numbers[0]!)).toEqual(Array.from({ length: 15 }, (_, i) => i));
    // Saturday and Sunday count as the Monday after them.
    expect(workingDayNumber("2026-12-19")).toBe(workingDayNumber("2026-12-21"));
    expect(workingDayNumber("2026-12-20")).toBe(workingDayNumber("2026-12-21"));
  });

  it("runs on working days only still read every session: 273 others, 39 a run, all within 7 runs", () => {
    // Counted in calendar days this list had a cycle of exactly seven days, and
    // the two stretches that fell on Saturday and Sunday were never read.
    const others = Array.from({ length: 273 }, (_, i) => {
      const session = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
      return c(`T${i}`, "2026-11-01", session, session);
    });
    const candidates = [...Array.from({ length: 300 }, (_, i) => c(`S${i}`, "2026-11-01", "2024-06-03", "2024-06-03")), ...others];
    for (const start of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"]) {
      const seen = new Set<string>();
      for (const today of workingDays(start, 7)) {
        const plan = planAdjustmentChecks(candidates, { today, maxSessions: 40 });
        expect(plan.checks).toHaveLength(40);
        expect(plan.deferred.sessions).toBe(273 - 39);
        for (const k of plan.checks) seen.add(k.session);
      }
      expect(seen.size).toBe(274);
    }
  });

  it("reads every session within ceil(others / turn) working-day runs, whatever the sizes", () => {
    for (const [othersCount, max] of [[10, 4], [41, 40], [100, 7], [273, 40], [500, 40], [7, 2]] as const) {
      const candidates = [
        ...Array.from({ length: 50 }, (_, i) => c(`S${i}`, "2026-11-01", "2024-06-03", "2024-06-03")),
        ...Array.from({ length: othersCount }, (_, i) => {
          const session = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
          return c(`T${i}`, "2026-11-01", session, session);
        }),
      ];
      const runs = Math.ceil(othersCount / (max - 1));
      const seen = new Set<string>();
      for (const today of workingDays("2026-12-03", runs)) {
        for (const k of planAdjustmentChecks(candidates, { today, maxSessions: max }).checks) seen.add(k.session);
      }
      expect([othersCount, max, seen.size]).toEqual([othersCount, max, othersCount + 1]);
    }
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
