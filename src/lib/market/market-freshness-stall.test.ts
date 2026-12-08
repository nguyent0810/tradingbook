import { describe, expect, it } from "vitest";
import {
  DATA_STALL_ERROR_WEEKDAYS,
  DATA_STALL_WARNING_WEEKDAYS,
  buildMarketFreshnessDto,
  dataStallFlag,
  weekdaysSinceSession,
} from "./market-freshness-dto";
import type { MarketSessionSnapshot } from "./market-session-snapshot";

/** A wall-clock instant given as Vietnam local time (UTC+7). */
const vn = (isoLocal: string) => new Date(`${isoLocal}+07:00`);

describe("weekdaysSinceSession", () => {
  it.each([
    // [session, now (VN), expected]
    ["2026-12-07", "2026-12-07T20:00:00", 0], // same day, before the evening import
    ["2026-12-07", "2026-12-08T09:00:00", 1], // next morning: normal lag
    ["2026-12-04", "2026-12-05T10:00:00", 0], // Fri session, Saturday
    ["2026-12-04", "2026-12-07T09:00:00", 1], // Fri session, Monday morning: normal
    ["2026-12-03", "2026-12-08T09:00:00", 3], // Thu session, next Tue: 2 sessions missed
    ["2026-11-06", "2026-12-08T20:00:00", 22], // the Nov–Dec 2026 outage
  ])("session %s at %s VN → %i", (session, now, expected) => {
    expect(weekdaysSinceSession(session, vn(now))).toBe(expected);
  });

  it("uses Vietnam's date, not UTC's, near midnight", () => {
    // 2026-12-08 00:30 in Vietnam is still 2026-12-07 in UTC.
    expect(weekdaysSinceSession("2026-12-07", vn("2026-12-08T00:30:00"))).toBe(1);
  });

  it("is 0 for a session in the future or an unparseable day", () => {
    expect(weekdaysSinceSession("2026-12-09", vn("2026-12-08T09:00:00"))).toBe(0);
    expect(weekdaysSinceSession("not-a-day", vn("2026-12-08T09:00:00"))).toBe(0);
  });
});

describe("dataStallFlag", () => {
  it("stays quiet through normal lag and a weekend", () => {
    expect(dataStallFlag("2026-12-04", vn("2026-12-08T09:00:00"))).toBeNull(); // 2 weekdays
    expect(dataStallFlag(null, vn("2026-12-08T09:00:00"))).toBeNull();
  });

  it(`warns from ${DATA_STALL_WARNING_WEEKDAYS} weekdays and errors from ${DATA_STALL_ERROR_WEEKDAYS}`, () => {
    expect(dataStallFlag("2026-12-03", vn("2026-12-08T09:00:00"))?.severity).toBe("warning");
    const outage = dataStallFlag("2026-11-06", vn("2026-12-08T20:00:00"));
    expect(outage?.severity).toBe("error");
    expect(outage?.code).toBe("data_import_stalled");
    expect(outage?.message).toContain("06/11/2026");
    expect(outage?.message).toContain("22 ngày làm việc");
  });
});

describe("buildMarketFreshnessDto stall check", () => {
  const snapshot: MarketSessionSnapshot = {
    benchmarkSessionDate: new Date("2026-11-06T00:00:00.000Z"),
    latestEquityBarSessionDate: new Date("2026-11-06T00:00:00.000Z"),
    latestScanRunAt: new Date("2026-11-06T17:30:00.000Z"),
    error: null,
  };

  it("puts the stall flag first when `now` is given", () => {
    const dto = buildMarketFreshnessDto({ snapshot, now: vn("2026-12-08T20:00:00") });
    expect(dto.staleFlags[0]?.code).toBe("data_import_stalled");
    expect(dto.staleFlags[0]?.severity).toBe("error");
  });

  it("skips the check without `now` (pure callers keep their behaviour)", () => {
    const dto = buildMarketFreshnessDto({ snapshot });
    expect(dto.staleFlags.some((f) => f.code === "data_import_stalled")).toBe(false);
  });
});
