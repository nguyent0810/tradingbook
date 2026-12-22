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
/** `session` = S of the case; the VNINDEX bar for S exists iff the latest stored day IS S. */
let S = "";
/** An ordinary run: not forced, and it would trigger the daily scan. */
const SCAN = { force: false, requireScan: true };
const full = (benchmarkSession: string | null, withBar = U) => ({
  benchmarkSession,
  benchmarkHasSession: benchmarkSession === S,
  scanCompletedForSession: true,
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
    const s = (S = settledSession(vn("2026-12-19", "17:00")));
    const d = gateDecision(evaluateImportState(s, full("2026-12-18")), SCAN);
    expect(d.redundant).toBe(true);
  });

  it("after a manual skip_equity run the fallback still runs: equity bars are missing", () => {
    const s = (S = settledSession(vn("2026-12-22", "18:17")));
    // VNINDEX has today, but no equity symbol does.
    const d = gateDecision(evaluateImportState(s, full("2026-12-22", 0)), SCAN);
    expect(d.redundant).toBe(false);
    expect(d.reason).toContain("281 symbol(s) lack");
  });

  it("the on-time 16:17 run is not redundant: today's session is not stored yet", () => {
    const s = (S = settledSession(vn("2026-12-22", "16:17")));
    expect(gateDecision(evaluateImportState(s, full("2026-12-21")), SCAN).redundant).toBe(false);
  });

  it("the next morning, a late run is redundant only if yesterday is complete", () => {
    const s = (S = settledSession(vn("2026-12-23", "10:00")));
    expect(gateDecision(evaluateImportState(s, full("2026-12-22")), SCAN).redundant).toBe(true);
    expect(gateDecision(evaluateImportState(s, full("2026-12-21")), SCAN).redundant).toBe(false);
  });

  describe("whole-market bars", () => {
    const BARS = { force: false, requireScan: true, requireMarketBars: true };
    const withMarket = (rows: number) => ({ ...full("2026-12-22"), marketBarsOnSession: rows });

    it("imported and scanned but without its whole-market bars: not redundant, and only those are loaded", () => {
      const s = (S = "2026-12-22");
      const d = gateDecision(evaluateImportState(s, withMarket(0)), BARS);
      expect(d).toMatchObject({ redundant: false, onlyMarketBars: true });
      expect(d.reason).toContain("market_daily_bars has no row for it");
    });

    it("with them stored the run is redundant, as before", () => {
      const s = (S = "2026-12-22");
      expect(gateDecision(evaluateImportState(s, withMarket(1540)), BARS)).toMatchObject({ redundant: true, onlyMarketBars: false });
    });

    it("a run that would not load them (skip_equity) is not kept alive for them", () => {
      const s = (S = "2026-12-22");
      expect(gateDecision(evaluateImportState(s, withMarket(0)), SCAN)).toMatchObject({ redundant: true, onlyMarketBars: false });
    });

    it("when anything else is missing too, it is an ordinary full run", () => {
      const s = (S = "2026-12-22");
      // No scan yet.
      const noScan = evaluateImportState(s, { ...withMarket(0), scanCompletedForSession: false });
      expect(gateDecision(noScan, BARS)).toMatchObject({ redundant: false, onlyMarketBars: false });
      // Equity bars missing.
      const noBars = evaluateImportState(s, { ...full(s, 0), marketBarsOnSession: 0 });
      expect(gateDecision(noBars, BARS)).toMatchObject({ redundant: false, onlyMarketBars: false });
      // Forced, or the database could not be read.
      expect(gateDecision(evaluateImportState(s, withMarket(0)), { ...BARS, force: true }).onlyMarketBars).toBe(false);
      expect(gateDecision(null, BARS)).toMatchObject({ redundant: false, onlyMarketBars: false });
    });

    it("a caller that does not ask about the table gets the old decision", () => {
      const s = (S = "2026-12-22");
      const state = evaluateImportState(s, full(s));
      expect(state.marketBarsStored).toBeNull();
      expect(gateDecision(state, BARS)).toMatchObject({ redundant: true, onlyMarketBars: false });
    });
  });

  it("tolerates exactly what an accepted import can leave missing", () => {
    const s = (S = "2026-12-22");
    expect(gateDecision(evaluateImportState(s, full(s, U - 17)), SCAN).redundant).toBe(true);
    expect(gateDecision(evaluateImportState(s, full(s, U - 18)), SCAN).redundant).toBe(false);
  });

  it("runs when the database could not be read, and when forced", () => {
    expect(gateDecision(null, SCAN).redundant).toBe(false);
    expect(gateDecision(evaluateImportState((S = "2026-12-22"), full("2026-12-22")), { force: true, requireScan: true }).redundant).toBe(false);
  });

  it("an empty universe is never 'complete'", () => {
    const st = evaluateImportState("2026-12-22", {
      benchmarkSession: "2026-12-22",
      benchmarkHasSession: true,
      scanCompletedForSession: true,
      universeSize: 0,
      universeWithBarOnSession: 0,
    });
    expect(st.complete).toBe(false);
  });
});

describe("assertDecision", () => {
  it("16:17 run, feed has not published today's bar: not a success", () => {
    const s = (S = settledSession(vn("2026-12-22", "16:50")));
    const st = evaluateImportState(s, full("2026-12-21", 0));
    const d = assertDecision(st, "2026-12-21", false);
    expect(d.outcome).toBe("no_session_at_source");
  });

  it("an exchange holiday looks the same: the feed stops at the session before", () => {
    const s = (S = settledSession(vn("2026-11-24", "16:50"))); // closed, not in a holiday list
    const d = assertDecision(evaluateImportState(s, full("2026-11-23", 0)), "2026-11-23", false);
    expect(d.outcome).toBe("no_session_at_source");
  });

  it("fails when the feed HAD the session but the database does not", () => {
    const st = evaluateImportState((S = "2026-12-22"), full("2026-12-21", 0));
    expect(assertDecision(st, "2026-12-22", false).outcome).toBe("fail");
  });

  it("fails when the fetched index file is unreadable — never read as a holiday", () => {
    const st = evaluateImportState((S = "2026-12-22"), full("2026-12-21", 0));
    expect(assertDecision(st, null, false).outcome).toBe("fail");
  });

  it("fails when VNINDEX is current but equity coverage is not", () => {
    const st = evaluateImportState((S = "2026-12-22"), full("2026-12-22", 100));
    expect(assertDecision(st, "2026-12-22", false).outcome).toBe("fail");
    expect(assertDecision(st, "2026-12-22", true).outcome).toBe("ok");
  });

  it("is ok when the session is in", () => {
    const st = evaluateImportState((S = "2026-12-22"), full("2026-12-22", U - 1));
    expect(assertDecision(st, "2026-12-22", false)).toMatchObject({ outcome: "ok" });
  });

  it("the next morning before 15:30 a run that re-imports yesterday is ok", () => {
    const s = (S = settledSession(vn("2026-12-23", "10:00")));
    expect(assertDecision(evaluateImportState(s, full("2026-12-22")), "2026-12-22", false).outcome).toBe("ok");
  });
});

describe("a stored VNINDEX bar dated after S", () => {
  const ahead = (hasS: boolean) =>
    evaluateImportState("2026-12-22", {
      benchmarkSession: "2026-12-23",
      benchmarkHasSession: hasS,
      scanCompletedForSession: true,
      universeSize: U,
      universeWithBarOnSession: U,
    });

  it("does not stand in for the bar of S: the gate runs the import and says why", () => {
    const st = ahead(false);
    expect(st).toMatchObject({ benchmarkCurrent: false, benchmarkAhead: true, complete: false });
    const d = gateDecision(st, SCAN);
    expect(d.redundant).toBe(false);
    expect(d.reason).toContain("2026-12-23, is dated after 2026-12-22");
  });

  it("fails the assertion — never 'ok', never a holiday", () => {
    expect(assertDecision(ahead(false), "2026-12-21", false).outcome).toBe("fail");
    expect(assertDecision(ahead(false), "2026-12-23", false).outcome).toBe("fail");
    expect(assertDecision(ahead(false), "2026-12-21", false).reason).toContain("a VNINDEX bar dated 2026-12-23");
  });

  it("with the bar of S present and no scan: the gate runs, and the assertion FAILS before the scan", () => {
    // The scan reads its session from the LATEST VNINDEX bar, so it would
    // evaluate 23/12, never 22/12 — "ok" here would loop on every later run.
    const st = { ...ahead(true), scanCompleted: false };
    expect(st.complete).toBe(true);
    expect(gateDecision(st, SCAN).redundant).toBe(false);
    for (const skipEquity of [false, true]) {
      const d = assertDecision(st, "2026-12-23", skipEquity);
      expect(d.outcome).toBe("fail");
      expect(d.reason).toContain("a VNINDEX bar dated 2026-12-23");
      expect(d.reason).toContain("after the settled session 2026-12-22");
    }
  });

  it("with S imported and scanned the gate still calls the run redundant, naming the stray bar", () => {
    const d = gateDecision(ahead(true), SCAN);
    expect(d.redundant).toBe(true);
    expect(d.reason).toContain("does not count");
  });
});

describe("bars stored, daily scan not done", () => {
  // The primary run imported 22/12 and then failed (health check, upload, the
  // scan call). The fallback looks at the database two hours later.
  const state = (scanCompleted: boolean) =>
    evaluateImportState((S = "2026-12-22"), { ...full("2026-12-22"), scanCompletedForSession: scanCompleted });

  it("is not redundant: the fallback runs again so the session gets scanned", () => {
    const st = state(false);
    expect(st.complete).toBe(true);
    const d = gateDecision(st, SCAN);
    expect(d.redundant).toBe(false);
    expect(d.reason).toContain("no completed daily scan");
  });

  it("is redundant once the scan completed", () => {
    expect(gateDecision(state(true), SCAN).redundant).toBe(true);
  });

  it("a run that would not scan (trigger_scan off) is judged on bars alone", () => {
    expect(gateDecision(state(false), { force: false, requireScan: false }).redundant).toBe(true);
  });

  it("a scan without the bars is never redundant", () => {
    const st = evaluateImportState((S = "2026-12-22"), { ...full("2026-12-21"), scanCompletedForSession: true });
    expect(gateDecision(st, SCAN).redundant).toBe(false);
  });
});
