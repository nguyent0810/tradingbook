import { describe, expect, it } from "vitest";
import { nearestSessionIndex, sessionTooltip, stepSession, tooltipLeft } from "./chart-crosshair";

describe("sessionTooltip", () => {
  const s = {
    date: "2026-08-05",
    open: 25.1,
    high: 25.9,
    low: 24.8,
    close: 25.6,
    volume: 1_234_500,
    changePct: 1.5873,
  };
  it("formats date, OHLC, % change and volume in vi-VN", () => {
    const t = sessionTooltip(s);
    expect(t.title).toBe("05/08/2026");
    const v = Object.fromEntries(t.rows.map((r) => [r.key, r.value]));
    expect(v).toEqual({
      open: "25,10",
      high: "25,90",
      low: "24,80",
      close: "25,60",
      change: "+1,59%",
      volume: "1.234.500",
    });
  });
  it("tones only the change: up green, down red, zero neutral", () => {
    const tone = (changePct: number | null) =>
      sessionTooltip({ ...s, changePct }).rows.find((r) => r.key === "change")?.tone;
    expect(tone(1)).toBe("var(--tm-up)");
    expect(tone(-1)).toBe("var(--tm-down)");
    expect(tone(0)).toBe("var(--tm-text-faint)");
    // Colored as it is shown: a change that reads "0,00%" is no change.
    expect(tone(0.004)).toBe("var(--tm-text-faint)");
    expect(tone(-0.004)).toBe("var(--tm-text-faint)");
    expect(tone(0.006)).toBe("var(--tm-up)");
    expect(sessionTooltip(s).rows.filter((r) => r.tone != null)).toHaveLength(1);
  });
  it("missing previous close is a gap, spelled out in the live summary", () => {
    const t = sessionTooltip({ ...s, changePct: null });
    expect(t.rows.find((r) => r.key === "change")?.value).toBe("—");
    expect(t.summary).toContain("thay đổi không có dữ liệu");
  });
  it("summary is one sentence naming the session", () => {
    const t = sessionTooltip(s);
    expect(t.summary).toBe(
      "Phiên 05/08/2026: mở cửa 25,10, cao nhất 25,90, thấp nhất 24,80, đóng cửa 25,60, thay đổi +1,59%, khối lượng 1.234.500."
    );
  });
});

describe("nearestSessionIndex", () => {
  it("snaps to the nearest evenly spaced candle and clamps", () => {
    expect(nearestSessionIndex(0, 64)).toBe(0);
    expect(nearestSessionIndex(1, 64)).toBe(63);
    expect(nearestSessionIndex(0.5, 5)).toBe(2);
    expect(nearestSessionIndex(0.13, 5)).toBe(1);
    expect(nearestSessionIndex(-0.2, 5)).toBe(0);
    expect(nearestSessionIndex(1.4, 5)).toBe(4);
  });
  it("handles empty and single-candle charts", () => {
    expect(nearestSessionIndex(0.3, 0)).toBeNull();
    expect(nearestSessionIndex(0.3, 1)).toBe(0);
    expect(nearestSessionIndex(Number.NaN, 4)).toBeNull();
  });
});

describe("stepSession", () => {
  it("arrows start at the latest session, then move one step within bounds", () => {
    expect(stepSession(null, "ArrowLeft", 10)).toEqual({ handled: true, next: 9 });
    expect(stepSession(null, "ArrowRight", 10)).toEqual({ handled: true, next: 9 });
    expect(stepSession(5, "ArrowLeft", 10).next).toBe(4);
    expect(stepSession(5, "ArrowRight", 10).next).toBe(6);
    expect(stepSession(0, "ArrowLeft", 10).next).toBe(0);
    expect(stepSession(9, "ArrowRight", 10).next).toBe(9);
  });
  it("Home/End jump; Esc clears", () => {
    expect(stepSession(5, "Home", 10).next).toBe(0);
    expect(stepSession(5, "End", 10).next).toBe(9);
    expect(stepSession(5, "Escape", 10)).toEqual({ handled: true, next: null });
  });
  it("leaves other keys (and Esc with nothing selected) to the browser", () => {
    expect(stepSession(5, "Tab", 10)).toEqual({ handled: false, next: 5 });
    expect(stepSession(null, "Escape", 10).handled).toBe(false);
    expect(stepSession(null, "ArrowLeft", 0).handled).toBe(false);
  });
});

describe("tooltipLeft", () => {
  it("sits right of the anchor when it fits", () => {
    expect(tooltipLeft(100, 160, 700)).toBe(112);
  });
  it("flips left near the right edge", () => {
    expect(tooltipLeft(650, 160, 700)).toBe(650 - 12 - 160);
  });
  it("always stays inside the box", () => {
    for (const x of [0, 50, 150, 200, 300]) {
      const left = tooltipLeft(x, 160, 300);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + 160).toBeLessThanOrEqual(300);
    }
    // Khung hẹp hơn tooltip: dính mép trái.
    expect(tooltipLeft(80, 160, 120)).toBe(0);
  });
});
