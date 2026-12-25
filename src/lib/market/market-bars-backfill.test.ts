import { describe, expect, it } from "vitest";
import { MAX_FAILURES_IN_A_ROW, loadBackfillSessions, type BackfillDeps } from "@/lib/market/market-bars-backfill";
import type { MarketBarRecord, MarketBarRow } from "@/lib/market/market-bars-finfo";

const rowsOf = (day: string): MarketBarRow[] =>
  Array.from({ length: 150 }, (_, i) => ({
    symbol: `S${String(i).padStart(3, "0")}`,
    date: day,
    floor: "HOSE" as const,
    type: "STOCK",
    open: 30, high: 31, low: 29, close: 30,
    basicPrice: 30, ceilingPrice: 32.1, floorPrice: 27.9,
    adOpen: 30, adHigh: 31, adLow: 29, adClose: 30,
    nmVolume: 1000, nmValue: 30_000_000, ptVolume: 0, ptValue: 0,
  }));

const DAYS = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
const plan = DAYS.map((session) => ({ session, action: "fetch" as const }));

function world(bad: { read?: string; write?: string }) {
  const stored: string[] = [];
  const deps: BackfillDeps = {
    fetchSession: async (session) => {
      if (session === bad.read) throw new Error("row 12 of 2026-12-16:\n  adClose is not a number");
      return { rows: rowsOf(session), otherFloors: 0, withoutPrice: 0, readAt: new Date("2026-12-22T10:00:00.000Z") };
    },
    writeIfEmpty: async (records: MarketBarRecord[]) => {
      const day = records[0]!.date.toISOString().slice(0, 10);
      if (day === bad.write) throw new Error("write refused");
      stored.push(day);
      return { created: records.length, alreadyStored: 0 };
    },
  };
  return { deps, stored };
}

describe("loadBackfillSessions", () => {
  it("a session with a bad row is recorded, and the sessions after it are still loaded", async () => {
    const { deps, stored } = world({ read: "2026-12-16", write: "2026-12-17" });
    const lines = await loadBackfillSessions(plan, deps);
    expect(lines.map((l) => l.outcome)).toEqual(["written", "failed", "failed", "written"]);
    expect(lines[1]).toEqual({ session: "2026-12-16", outcome: "failed", error: "row 12 of 2026-12-16: adClose is not a number" });
    expect(stored).toEqual(["2026-12-15", "2026-12-18"]);
  });

  it("a source that is gone is not asked for every session left; failures that are not in a row do not add up", async () => {
    const days = Array.from({ length: 20 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
    const load = async (fails: (i: number) => boolean) => {
      const asked: string[] = [];
      const { deps } = world({});
      const lines = await loadBackfillSessions(days.map((session) => ({ session, action: "fetch" as const })), {
        ...deps,
        fetchSession: async (session) => {
          asked.push(session);
          if (fails(days.indexOf(session))) throw new Error("connect ETIMEDOUT");
          return deps.fetchSession(session);
        },
      });
      return { asked, outcomes: lines.map((l) => l.outcome), last: lines.at(-1) };
    };
    const gone = await load((i) => i >= 2);
    expect(gone.asked).toHaveLength(2 + MAX_FAILURES_IN_A_ROW);
    expect(gone.outcomes.filter((o) => o === "failed")).toHaveLength(MAX_FAILURES_IN_A_ROW);
    expect(gone.outcomes).toHaveLength(20);
    expect(gone.last).toMatchObject({ outcome: "skipped", reason: expect.stringContaining("not_tried") });

    const flaky = await load((i) => i % 2 === 0);
    expect(flaky.asked).toHaveLength(20);
  });

  it("with nothing to write to, says what it would store", async () => {
    const { deps, stored } = world({});
    const lines = await loadBackfillSessions([{ session: "2026-12-14", action: "skip", reason: "already_has_rows" }, ...plan], {
      ...deps,
      writeIfEmpty: undefined,
    });
    expect(lines.map((l) => l.outcome)).toEqual(["skipped", "would_write", "would_write", "would_write", "would_write"]);
    expect(lines[1]).toMatchObject({ rows: 150, byFloor: { HOSE: 150 } });
    expect(stored).toEqual([]);
  });
});
