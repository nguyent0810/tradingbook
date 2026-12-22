import { describe, expect, it } from "vitest";
import {
  assertDecision,
  evaluateImportState,
  gateDecision,
  settledSession,
} from "./session-import-state";

/** An instant given as VN wall-clock time. 2026-12-18 is a Friday. */
const vn = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);
const U = 281; // universe size; allowance = 3 + floor(5% of 281) = 17
const full = (benchmarkSession: string | null, withBar = U) => ({
  benchmarkSession,
  universeSize: U,
  universeWithBarOnSession: withBar,
});

describe("settledSession", () => {
  it("is today from 15:30 ICT and the previous trading day before", () => {
    expect(settledSession(vn("2026-12-22", "16:17"))).toBe("2026-12-22");
    expect(settledSession(vn("2026-12-22", "15:30"))).toBe("2026-12-22");
    expect(settledSession(vn("2026-12-22", "15:29"))).toBe("2026-12-21");
  });

  it("the next morning before 15:30, S is the day before", () => {
    expect(settledSession(vn("2026-12-23", "10:00"))).toBe("2026-12-22");
  });

  it("on Saturday and Sunday, S is Friday", () => {
    expect(settledSession(vn("2026-12-19", "17:00"))).toBe("2026-12-18");
    expect(settledSession(vn("2026-12-20", "09:00"))).toBe("2026-12-18");
  });

  it("skips a holiday that is passed in", () => {
    expect(settledSession(vn("2026-11-24", "18:00"), new Set(["2026-11-24"]))).toBe("2026-11-23");
    expect(settledSession(vn("2026-11-24", "18:00"))).toBe("2026-11-24");
  });
});

describe("gateDecision", () => {
  it("Saturday, after Friday was imported: the delayed fallback is redundant", () => {
    const s = settledSession(vn("2026-12-19", "17:00"));
    const d = gateDecision(evaluateImportState(s, full("2026-12-18")), false);
    expect(d.redundant).toBe(true);
  });

  it("after a manual skip_equity run the fallback still runs: equity bars are missing", () => {
    const s = settledSession(vn("2026-12-22", "18:17"));
    // VNINDEX has today, but no equity symbol does.
    const d = gateDecision(evaluateImportState(s, full("2026-12-22", 0)), false);
    expect(d.redundant).toBe(false);
    expect(d.reason).toContain("281 symbol(s) lack");
  });

  it("the on-time 16:17 run is not redundant: today's session is not stored yet", () => {
    const s = settledSession(vn("2026-12-22", "16:17"));
    expect(gateDecision(evaluateImportState(s, full("2026-12-21")), false).redundant).toBe(false);
  });

  it("the next morning, a late run is redundant only if yesterday is complete", () => {
    const s = settledSession(vn("2026-12-23", "10:00"));
    expect(gateDecision(evaluateImportState(s, full("2026-12-22")), false).redundant).toBe(true);
    expect(gateDecision(evaluateImportState(s, full("2026-12-21")), false).redundant).toBe(false);
  });

  it("tolerates exactly what an accepted import can leave missing", () => {
    const s = "2026-12-22";
    expect(gateDecision(evaluateImportState(s, full(s, U - 17)), false).redundant).toBe(true);
    expect(gateDecision(evaluateImportState(s, full(s, U - 18)), false).redundant).toBe(false);
  });

  it("runs when the database could not be read, and when forced", () => {
    expect(gateDecision(null, false).redundant).toBe(false);
    expect(gateDecision(evaluateImportState("2026-12-22", full("2026-12-22")), true).redundant).toBe(false);
  });

  it("an empty universe is never 'complete'", () => {
    const st = evaluateImportState("2026-12-22", {
      benchmarkSession: "2026-12-22",
      universeSize: 0,
      universeWithBarOnSession: 0,
    });
    expect(st.complete).toBe(false);
  });
});

describe("assertDecision", () => {
  it("16:17 run, feed has not published today's bar: not a success", () => {
    const s = settledSession(vn("2026-12-22", "16:50"));
    const st = evaluateImportState(s, full("2026-12-21", 0));
    const d = assertDecision(st, "2026-12-21", false);
    expect(d.outcome).toBe("no_session_at_source");
  });

  it("an exchange holiday looks the same: the feed stops at the session before", () => {
    const s = settledSession(vn("2026-11-24", "16:50")); // closed, not in a holiday list
    const d = assertDecision(evaluateImportState(s, full("2026-11-23", 0)), "2026-11-23", false);
    expect(d.outcome).toBe("no_session_at_source");
  });

  it("fails when the feed HAD the session but the database does not", () => {
    const st = evaluateImportState("2026-12-22", full("2026-12-21", 0));
    expect(assertDecision(st, "2026-12-22", false).outcome).toBe("fail");
  });

  it("fails when the fetched index file is unreadable — never read as a holiday", () => {
    const st = evaluateImportState("2026-12-22", full("2026-12-21", 0));
    expect(assertDecision(st, null, false).outcome).toBe("fail");
  });

  it("fails when VNINDEX is current but equity coverage is not", () => {
    const st = evaluateImportState("2026-12-22", full("2026-12-22", 100));
    expect(assertDecision(st, "2026-12-22", false).outcome).toBe("fail");
    expect(assertDecision(st, "2026-12-22", true).outcome).toBe("ok");
  });

  it("is ok when the session is in", () => {
    const st = evaluateImportState("2026-12-22", full("2026-12-22", U - 1));
    expect(assertDecision(st, "2026-12-22", false)).toMatchObject({ outcome: "ok" });
  });

  it("the next morning before 15:30 a run that re-imports yesterday is ok", () => {
    const s = settledSession(vn("2026-12-23", "10:00"));
    expect(assertDecision(evaluateImportState(s, full("2026-12-22")), "2026-12-22", false).outcome).toBe("ok");
  });
});
