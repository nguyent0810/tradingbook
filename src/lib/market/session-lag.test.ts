import { describe, expect, it } from "vitest";
import { buildSessionLag, expectedLatestSession, tradingDaysBetween } from "./session-lag";

/** An instant given as VN wall-clock time. 2026-12-22 is a Tuesday. */
const vn = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);

describe("expectedLatestSession", () => {
  it("is the previous trading day until the import deadline, then today", () => {
    expect(expectedLatestSession(vn("2026-12-22", "10:00"))).toBe("2026-12-21");
    expect(expectedLatestSession(vn("2026-12-22", "19:29"))).toBe("2026-12-21");
    expect(expectedLatestSession(vn("2026-12-22", "19:30"))).toBe("2026-12-22");
  });

  it("skips weekends", () => {
    expect(expectedLatestSession(vn("2026-12-21", "09:00"))).toBe("2026-12-18"); // Monday morning
    expect(expectedLatestSession(vn("2026-12-20", "22:00"))).toBe("2026-12-18"); // Sunday night
    expect(expectedLatestSession(vn("2026-12-19", "22:00"))).toBe("2026-12-18"); // Saturday night
  });

  it("skips holidays that are passed in", () => {
    const holidays = new Set(["2026-12-21"]);
    expect(expectedLatestSession(vn("2026-12-21", "22:00"), holidays)).toBe("2026-12-18");
  });
});

describe("tradingDaysBetween", () => {
  it("counts Mon–Fri days after `from` up to `to`", () => {
    expect(tradingDaysBetween("2026-12-18", "2026-12-21")).toBe(1);
    expect(tradingDaysBetween("2026-12-14", "2026-12-21")).toBe(5);
    expect(tradingDaysBetween("2026-12-21", "2026-12-21")).toBe(0);
    expect(tradingDaysBetween("2026-12-22", "2026-12-21")).toBe(0);
  });

  it("does not count holidays", () => {
    expect(tradingDaysBetween("2026-12-18", "2026-12-22", new Set(["2026-12-21"]))).toBe(1);
  });
});

describe("buildSessionLag", () => {
  it("is ok on the morning after an on-time import", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-12-21",
      equitySession: "2026-12-21",
      now: vn("2026-12-22", "09:00"),
    });
    expect(r).toMatchObject({ expectedSession: "2026-12-21", lagSessions: 0, level: "ok", message: null });
  });

  it("is ok during the evening before the deadline, although today's bar is missing", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-12-21",
      equitySession: "2026-12-21",
      now: vn("2026-12-22", "17:00"),
    });
    expect(r.level).toBe("ok");
  });

  it("flags a single missed session, which the 3-weekday stall flag does not", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-12-21",
      equitySession: "2026-12-21",
      now: vn("2026-12-22", "20:00"),
    });
    expect(r).toMatchObject({ expectedSession: "2026-12-22", lagSessions: 1, level: "late", behind: "both" });
    expect(r.message).toContain("21/12/2026");
    expect(r.message).toContain("chậm 1 phiên");
  });

  it("names the equity series when only it is behind (index imported, equity fetch failed)", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-12-16",
      equitySession: "2026-12-15",
      now: vn("2026-12-17", "09:00"),
    });
    expect(r).toMatchObject({ benchmarkLagSessions: 0, equityLagSessions: 1, level: "late", behind: "equity" });
    expect(r.message).toContain("Nến cổ phiếu");
  });

  it("is stalled from three sessions — the November 2026 outage", () => {
    const r = buildSessionLag({
      benchmarkSession: "2026-11-16",
      equitySession: "2026-11-16",
      now: vn("2026-12-07", "09:00"),
    });
    expect(r.level).toBe("stalled");
    expect(r.lagSessions).toBe(14);
  });

  it("is unknown without any bars, and reports one missing series as behind", () => {
    expect(
      buildSessionLag({ benchmarkSession: null, equitySession: null, now: vn("2026-12-22", "09:00") }).level
    ).toBe("unknown");
    const r = buildSessionLag({
      benchmarkSession: null,
      equitySession: "2026-12-21",
      now: vn("2026-12-22", "09:00"),
    });
    expect(r).toMatchObject({ level: "late", behind: "benchmark", lagSessions: 0 });
    expect(r.message).toBe("VNINDEX chưa có dữ liệu.");
  });

  it("a data day after the expected session is not negative lag", () => {
    // Evening import finished before the deadline: data is ahead of the expectation.
    const r = buildSessionLag({
      benchmarkSession: "2026-12-22",
      equitySession: "2026-12-22",
      now: vn("2026-12-22", "17:30"),
    });
    expect(r).toMatchObject({ lagSessions: 0, level: "ok" });
  });
});

describe("buildMarketFreshnessDto.sessionLag", () => {
  const snapshot = {
    benchmarkSessionDate: new Date(Date.UTC(2026, 11, 21)),
    latestEquityBarSessionDate: new Date(Date.UTC(2026, 11, 21)),
    latestScanRunAt: null,
    error: null,
  };

  it("is null without a clock or when the snapshot read failed", async () => {
    const { buildMarketFreshnessDto } = await import("./market-freshness-dto");
    expect(buildMarketFreshnessDto({ snapshot }).sessionLag).toBeNull();
    const failed = { ...snapshot, benchmarkSessionDate: null, latestEquityBarSessionDate: null, error: "boom" };
    expect(buildMarketFreshnessDto({ snapshot: failed, now: vn("2026-12-22", "20:00") }).sessionLag).toBeNull();
  });

  it("reports one missed session without adding a stale flag", async () => {
    const { buildMarketFreshnessDto } = await import("./market-freshness-dto");
    const dto = buildMarketFreshnessDto({ snapshot, now: vn("2026-12-22", "20:00") });
    expect(dto.sessionLag).toMatchObject({ lagSessions: 1, level: "late" });
    expect(dto.staleFlags.some((f) => f.code === "data_import_stalled")).toBe(false);
  });
});
