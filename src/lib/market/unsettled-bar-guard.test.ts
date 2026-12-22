import { describe, expect, it } from "vitest";
import {
  SESSION_SETTLED_MINUTES_VN,
  unsettledBarReason,
  vnDayAndMinutes,
} from "./unsettled-bar-guard";

/** An instant given as VN wall-clock time. */
const vn = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);

describe("vnDayAndMinutes", () => {
  it("uses the VN calendar day, not the UTC one", () => {
    // 2026-12-22 02:00 ICT is still 2026-12-21 in UTC.
    expect(vnDayAndMinutes(vn("2026-12-22", "02:00"))).toEqual({ day: "2026-12-22", minutes: 120 });
    expect(vnDayAndMinutes(new Date("2026-12-21T19:00:00Z")).day).toBe("2026-12-22");
  });
});

describe("unsettledBarReason", () => {
  it("rejects today's bar while the session is open", () => {
    expect(unsettledBarReason("2026-12-22", vn("2026-12-22", "09:20"))).toBe("session_in_progress");
    expect(unsettledBarReason("2026-12-22", vn("2026-12-22", "13:35"))).toBe("session_in_progress");
    expect(unsettledBarReason("2026-12-22", vn("2026-12-22", "15:29"))).toBe("session_in_progress");
  });

  it("accepts today's bar from 15:30 ICT, so an on-time 16:00 import keeps the session", () => {
    expect(SESSION_SETTLED_MINUTES_VN).toBeLessThan(16 * 60);
    expect(unsettledBarReason("2026-12-22", vn("2026-12-22", "15:30"))).toBeNull();
    expect(unsettledBarReason("2026-12-22", vn("2026-12-22", "16:17"))).toBeNull();
    expect(unsettledBarReason("2026-12-22", vn("2026-12-22", "23:59"))).toBeNull();
  });

  it("accepts earlier days at any time, including a late run the next morning", () => {
    expect(unsettledBarReason("2026-12-21", vn("2026-12-22", "11:00"))).toBeNull();
    expect(unsettledBarReason("2026-12-18", vn("2026-12-22", "09:01"))).toBeNull();
  });

  it("rejects a bar dated after the VN today", () => {
    expect(unsettledBarReason("2026-12-23", vn("2026-12-22", "18:00"))).toBe("future_date");
  });

  it("a run just after VN midnight does not treat yesterday's bar as today's", () => {
    // 00:30 ICT on the 23rd = 17:30 UTC on the 22nd.
    expect(unsettledBarReason("2026-12-22", vn("2026-12-23", "00:30"))).toBeNull();
  });
});
