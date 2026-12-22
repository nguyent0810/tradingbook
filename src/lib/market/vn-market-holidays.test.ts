import { describe, expect, it } from "vitest";
import raw from "../../../data/trading-holidays.json";
import { loadTradingHolidays, parseTradingHolidays } from "./vn-market-holidays";
import { buildSessionLag, expectedLatestSession } from "./session-lag";
import { buildMarketFreshnessDto } from "./market-freshness-dto";
import { settledSession } from "./session-import-state";

const vn = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);
const snapshotAt = (y: number, m: number, d: number) => ({
  benchmarkSessionDate: new Date(Date.UTC(y, m - 1, d)),
  latestEquityBarSessionDate: new Date(Date.UTC(y, m - 1, d)),
  latestScanRunAt: null,
  error: null,
});

describe("data/trading-holidays.json", () => {
  const cal = loadTradingHolidays();

  it("every listed day is a weekday inside the covered range, sorted and unique", () => {
    const days = raw.holidays.map((h) => h.day);
    expect([...days].sort()).toEqual(days);
    expect(new Set(days).size).toBe(days.length);
    // Nothing was dropped by validation.
    expect(cal.holidays.size).toBe(days.length);
    expect(cal.from <= cal.to).toBe(true);
  });

  it("applies the fourteen 2026 closures and none of the unannounced 2027 candidates", () => {
    expect([...cal.holidays].filter((d) => d.startsWith("2026"))).toHaveLength(14);
    for (const c of raw.candidates) expect(cal.holidays.has(c.day), c.day).toBe(false);
    expect(cal.to < raw.candidates[0]!.day).toBe(true);
  });
});

describe("parseTradingHolidays", () => {
  it("a malformed file means nothing is known, not a partial calendar", () => {
    for (const bad of [null, [], {}, { coveredFrom: "2026-01-01", coveredTo: "2026-12-31" }, { coveredFrom: "x", coveredTo: "y", holidays: [] }]) {
      const c = parseTradingHolidays(bad);
      expect(c.holidays.size).toBe(0);
      expect(c.from > c.to).toBe(true);
    }
  });

  it("drops weekends, impossible dates and days outside the covered range", () => {
    const c = parseTradingHolidays({
      coveredFrom: "2026-01-01",
      coveredTo: "2026-12-31",
      holidays: [
        { day: "2026-11-24" },
        { day: "2026-11-21" }, // Saturday
        { day: "2026-02-30" },
        { day: "2027-01-01" },
        { day: 20261124 },
        null,
      ],
    });
    expect([...c.holidays]).toEqual(["2026-11-24"]);
  });
});

describe("the calendar in use", () => {
  it("Tết 2026: the last session before the break stays current during it", () => {
    const now = vn("2026-02-19", "20:00");
    expect(expectedLatestSession(now, loadTradingHolidays().holidays)).toBe("2026-02-13");
    const dto = buildMarketFreshnessDto({ snapshot: snapshotAt(2026, 2, 13), now });
    expect(dto.sessionLag).toMatchObject({ level: "ok", lagSessions: 0, holidaysKnown: true });
  });

  it("without a calendar the same moment reads as stalled, with the holiday caveat", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-02-13",
      equitySession: "2026-02-13",
      now: vn("2026-02-19", "20:00"),
    });
    expect(r).toMatchObject({ level: "stalled", lagSessions: 4, holidaysKnown: false });
    expect(r.message).toContain("Nếu sàn nghỉ lễ thì bỏ qua");
  });

  it("the day after a listed holiday counts one session, and drops the caveat", () => {
    const dto = buildMarketFreshnessDto({ snapshot: snapshotAt(2026, 11, 23), now: vn("2026-11-25", "20:00") });
    expect(dto.sessionLag).toMatchObject({ lagSessions: 1, level: "late", holidaysKnown: true });
    expect(dto.sessionLag?.message).not.toContain("nghỉ lễ");
  });

  it("past the covered range (2027 on) it counts weekdays and keeps the caveat at late AND stalled", () => {
    // Tết 2027 is only a candidate: Thursday 4 Feb evening, data at Wed 3 Feb.
    const late = buildMarketFreshnessDto({ snapshot: snapshotAt(2027, 2, 3), now: vn("2027-02-04", "20:00") });
    expect(late.sessionLag).toMatchObject({ level: "late", lagSessions: 1, holidaysKnown: false });
    expect(late.sessionLag?.message).toContain("Nếu sàn nghỉ lễ thì bỏ qua");
    const stalled = buildMarketFreshnessDto({ snapshot: snapshotAt(2027, 2, 3), now: vn("2027-02-10", "20:00") });
    expect(stalled.sessionLag).toMatchObject({ level: "stalled", lagSessions: 5, holidaysKnown: false });
    expect(stalled.sessionLag?.message).toContain("Nếu sàn nghỉ lễ thì bỏ qua");
  });

  it("a stretch that starts inside and ends outside the range is not 'known'", () => {
    const dto = buildMarketFreshnessDto({ snapshot: snapshotAt(2026, 12, 30), now: vn("2027-01-04", "20:00") });
    expect(dto.sessionLag?.holidaysKnown).toBe(false);
  });

  it("the import gate's S skips a listed holiday and not a candidate", () => {
    const h = loadTradingHolidays().holidays;
    expect(settledSession(vn("2026-11-24", "18:00"), h)).toBe("2026-11-23");
    expect(settledSession(vn("2027-02-04", "18:00"), h)).toBe("2027-02-04");
  });
});
