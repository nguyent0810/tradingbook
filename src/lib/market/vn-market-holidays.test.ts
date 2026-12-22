import { describe, expect, it } from "vitest";
import {
  VN_MARKET_HOLIDAY_LIST,
  VN_MARKET_HOLIDAYS,
  VN_MARKET_HOLIDAYS_FROM,
  VN_MARKET_HOLIDAYS_TO,
  vnMarketHolidaysCover,
} from "./vn-market-holidays";
import { buildSessionLag, expectedLatestSession } from "./session-lag";
import { buildMarketFreshnessDto } from "./market-freshness-dto";

const vn = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);

describe("VN_MARKET_HOLIDAY_LIST", () => {
  it("holds only weekdays, sorted, unique, inside the covered range", () => {
    const days = VN_MARKET_HOLIDAY_LIST.map((h) => h.day);
    expect([...days].sort()).toEqual(days);
    expect(new Set(days).size).toBe(days.length);
    for (const d of days) {
      const dow = new Date(`${d}T00:00:00.000Z`).getUTCDay();
      expect(dow, d).not.toBe(0);
      expect(dow, d).not.toBe(6);
      expect(d >= VN_MARKET_HOLIDAYS_FROM && d <= VN_MARKET_HOLIDAYS_TO, d).toBe(true);
    }
  });

  it("2026 is the fourteen closures both bar feeds show; nothing in 2027 is marked observed", () => {
    const y26 = VN_MARKET_HOLIDAY_LIST.filter((h) => h.day.startsWith("2026"));
    expect(y26).toHaveLength(14);
    expect(y26.every((h) => h.status === "observed")).toBe(true);
    const y27 = VN_MARKET_HOLIDAY_LIST.filter((h) => h.day.startsWith("2027"));
    expect(y27.every((h) => h.status === "expected")).toBe(true);
  });
});

describe("vnMarketHolidaysCover", () => {
  it("is true only when both ends are inside the list's range", () => {
    expect(vnMarketHolidaysCover("2026-12-21", "2027-01-04")).toBe(true);
    expect(vnMarketHolidaysCover("2027-12-30", "2028-01-03")).toBe(false);
    expect(vnMarketHolidaysCover("2025-12-31", "2026-01-05")).toBe(false);
    expect(vnMarketHolidaysCover("2027-01-04", "2026-12-21")).toBe(true);
  });
});

describe("session lag with the holiday list", () => {
  it("Tết 2026: the last session before the break is still current during it", () => {
    const now = vn("2026-02-19", "20:00"); // Thursday inside the break
    expect(expectedLatestSession(now, VN_MARKET_HOLIDAYS)).toBe("2026-02-13");
    const dto = buildMarketFreshnessDto({
      snapshot: {
        benchmarkSessionDate: new Date(Date.UTC(2026, 1, 13)),
        latestEquityBarSessionDate: new Date(Date.UTC(2026, 1, 13)),
        latestScanRunAt: null,
        error: null,
      },
      now,
    });
    expect(dto.sessionLag).toMatchObject({ level: "ok", lagSessions: 0, holidaysKnown: true });
  });

  it("without the list the same moment would read as stalled", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-02-13",
      equitySession: "2026-02-13",
      now: vn("2026-02-19", "20:00"),
    });
    expect(r).toMatchObject({ level: "stalled", lagSessions: 4, holidaysKnown: false });
    expect(r.message).toContain("Nếu sàn nghỉ lễ thì bỏ qua");
  });

  it("the day after a holiday counts one session, not two", () => {
    // 24/11/2026 closed. Evening of 25/11 with data still at 23/11: one session behind.
    const r = buildSessionLag({
      benchmarkSession: "2026-11-23",
      equitySession: "2026-11-23",
      now: vn("2026-11-25", "20:00"),
      calendar: { holidays: VN_MARKET_HOLIDAYS, from: VN_MARKET_HOLIDAYS_FROM, to: VN_MARKET_HOLIDAYS_TO },
    });
    expect(r).toMatchObject({ lagSessions: 1, level: "late", holidaysKnown: true });
    expect(r.message).not.toContain("nghỉ lễ");
  });

  it("past the end of the list it falls back to weekdays and says so", () => {
    const dto = buildMarketFreshnessDto({
      snapshot: {
        benchmarkSessionDate: new Date(Date.UTC(2027, 11, 30)),
        latestEquityBarSessionDate: new Date(Date.UTC(2027, 11, 30)),
        latestScanRunAt: null,
        error: null,
      },
      now: vn("2028-01-04", "20:00"), // Tuesday
    });
    expect(dto.sessionLag).toMatchObject({ holidaysKnown: false, lagSessions: 3, level: "stalled" });
    expect(dto.sessionLag?.message).toContain("Nếu sàn nghỉ lễ thì bỏ qua");
  });
});
