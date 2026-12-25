import { describe, expect, it } from "vitest";
import { FINFO_FOREIGN_SOURCE, type FinfoForeignRow } from "@/lib/market/foreign-finfo";
import { FINFO_CAPTURE_METHOD, type FinfoForeignFile } from "@/lib/market/foreign-finfo-fetch";
import {
  FINFO_FOREIGN_BACKFILL_SOURCE,
  assertCalendarDay,
  planBackfillSessions,
  runBackfillSessions,
  toBackfillRows,
} from "@/lib/market/foreign-finfo-backfill";
import { planFinfoImport } from "@/lib/market/foreign-finfo-import";

/** Tuesday 22 Dec 2026, 14:00 ICT: today's session is still open. */
const MIDDAY = new Date("2026-12-22T07:00:00.000Z");
/** The same day at 16:00 ICT: settled. */
const EVENING = new Date("2026-12-22T09:00:00.000Z");

const TRADING_DAYS = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];

function plan(over: Partial<Parameters<typeof planBackfillSessions>[0]> = {}) {
  return planBackfillSessions({
    from: "2026-12-17",
    to: "2026-12-22",
    tradingDays: TRADING_DAYS,
    sessionsWithRows: new Set<string>(),
    now: EVENING,
    ...over,
  });
}

describe("planBackfillSessions", () => {
  it("takes only trading sessions inside the range, oldest first", () => {
    // 19 and 20 December are a weekend: no VNINDEX bar, so they are not looked at.
    expect(plan().map((p) => p.session)).toEqual(["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"]);
    expect(plan().every((p) => p.action === "fetch")).toBe(true);
  });

  it("never touches a session that already has rows", () => {
    const out = plan({ sessionsWithRows: new Set(["2026-12-18"]) });
    expect(out.find((p) => p.session === "2026-12-18")).toEqual({
      session: "2026-12-18",
      action: "skip",
      reason: "already_has_rows",
    });
    expect(out.filter((p) => p.action === "fetch").map((p) => p.session)).toEqual([
      "2026-12-17",
      "2026-12-21",
      "2026-12-22",
    ]);
  });

  it("leaves today's session alone before 15:30 ICT", () => {
    const out = plan({ now: MIDDAY });
    expect(out.at(-1)).toEqual({ session: "2026-12-22", action: "skip", reason: "session_in_progress" });
    expect(out.slice(0, -1).every((p) => p.action === "fetch")).toBe(true);
  });

  it("an existing row wins over the clock: the session is reported as already stored", () => {
    const out = plan({ now: MIDDAY, sessionsWithRows: new Set(["2026-12-22"]) });
    expect(out.at(-1)).toMatchObject({ reason: "already_has_rows" });
  });

  it("refuses a malformed or inverted range", () => {
    expect(() => plan({ from: "2026-12-1" })).toThrow(/YYYY-MM-DD/);
    expect(() => plan({ from: "2026-12-22", to: "2026-12-17" })).toThrow(/after/);
  });

  it("refuses a day that is not in the calendar instead of sliding to the next month", () => {
    // Date.UTC(2026, 1, 30) is 2 March 2026.
    expect(() => plan({ from: "2026-02-30", to: "2026-12-22" })).toThrow(/--from 2026-02-30 is not a day of the calendar/);
    expect(() => plan({ to: "2026-12-32" })).toThrow(/--to 2026-12-32 is not a day of the calendar/);
    expect(() => plan({ from: "2026-13-01", to: "2026-12-22" })).toThrow(/not a day of the calendar/);
    expect(() => assertCalendarDay("--from", "2027-02-29")).toThrow(/not a day of the calendar/);
    expect(() => assertCalendarDay("--from", "2028-02-29")).not.toThrow();
    expect(() => assertCalendarDay("--from", " 2026-12-01")).toThrow(/YYYY-MM-DD/);
  });

  it("returns nothing when the range holds no trading session", () => {
    expect(plan({ from: "2026-12-19", to: "2026-12-20" })).toEqual([]);
  });
});

describe("toBackfillRows", () => {
  function row(symbol: string, buy: number, sell: number): FinfoForeignRow {
    return {
      symbol,
      floor: "HOSE",
      buyVolume: buy,
      sellVolume: sell,
      netVolume: buy - sell,
      buyValueVnd: buy * 25_000,
      sellValueVnd: sell * 25_000,
      netValueVnd: (buy - sell) * 25_000,
    };
  }

  it("marks every row as a backfill, captured when it was loaded", () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`A${String(i).padStart(2, "0")}`, 100 + i, 50));
    const file: FinfoForeignFile = {
      meta: {
        source: FINFO_FOREIGN_SOURCE,
        captureMethod: FINFO_CAPTURE_METHOD,
        sessionDate: "2026-11-10",
        // The fetch happened weeks after the session.
        fetchedAt: "2026-12-22T09:00:00.000Z",
        rowCount: rows.length,
        activeHoseInstruments: rows.length,
      },
      rows: [...rows, row("ZERO", 0, 0)],
    };
    const importPlan = planFinfoImport({
      file,
      wanted: ["A00", "A01", "ZERO"],
      symbolIds: new Map([
        ["A00", "id-a00"],
        ["A01", "id-a01"],
        ["ZERO", "id-zero"],
      ]),
      now: EVENING,
    });
    const loadedAt = new Date("2026-12-22T09:05:00.000Z");
    const out = toBackfillRows(importPlan, loadedAt);

    expect(out).toHaveLength(3);
    expect(new Set(out.map((r) => r.source))).toEqual(new Set([FINFO_FOREIGN_BACKFILL_SOURCE]));
    expect(out.every((r) => r.capturedAt.getTime() === loadedAt.getTime())).toBe(true);
    // The session and the figures are the importer's, untouched.
    expect(out.every((r) => r.sessionDate.toISOString().startsWith("2026-11-10"))).toBe(true);
    expect(out.find((r) => r.symbol === "A00")).toMatchObject({ buyVolume: 100, sellVolume: 50, dataQuality: "OK" });
    expect(out.find((r) => r.symbol === "ZERO")).toMatchObject({ dataQuality: "ALL_ZERO" });
    expect(out.every((r) => r.captureMethod === "VNDIRECT_FINFO_EOD")).toBe(true);
  });
});

describe("runBackfillSessions", () => {
  const plan = [
    { session: "2026-12-14", action: "skip" as const, reason: "already_has_rows" as const },
    ...["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((session) => ({ session, action: "fetch" as const })),
  ];
  const written = (session: string) => ({ session, outcome: "written" as const, rows: 280, ok: 280, allZero: 0, missingFromSource: 0 });

  it("an error half-way does not hide what was already written", async () => {
    const asked: string[] = [];
    const reports = await runBackfillSessions(plan, async (session) => {
      asked.push(session);
      if (session === "2026-12-17") throw new Error("Can't reach database\n  server");
      return written(session);
    });
    // As before, the load ends at the error; the sessions after it are named, not forgotten.
    expect(asked).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
    expect(reports).toEqual([
      { session: "2026-12-14", outcome: "skipped", reason: "already_has_rows" },
      written("2026-12-15"),
      written("2026-12-16"),
      { session: "2026-12-17", outcome: "failed", error: "Can't reach database server" },
      { session: "2026-12-18", outcome: "not_tried" },
    ]);
  });

  it("waits between two sessions that are fetched, not before the first", async () => {
    let pauses = 0;
    await runBackfillSessions(plan, async (session) => written(session), async () => void (pauses += 1));
    expect(pauses).toBe(3);
  });
});
