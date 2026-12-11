import { describe, expect, it } from "vitest";
import { dateLabels, legendItems, linePath, priceTicks } from "./chart-axis";

describe("priceTicks", () => {
  it("gives 4-6 round ticks inside the range", () => {
    const t = priceTicks(96.4, 104.2);
    expect(t.length).toBeGreaterThanOrEqual(4);
    expect(t.length).toBeLessThanOrEqual(6);
    for (const x of t) expect(x.value >= 96.4 && x.value <= 104.2).toBe(true);
  });
  it("uses comma decimals for sub-unit steps", () => {
    const t = priceTicks(10.1, 10.9);
    expect(t.some((x) => x.label.includes(","))).toBe(true);
  });
  it("never drops below 3 ticks when the nice step rounds up to 10×10^n (#44)", () => {
    for (const [lo, hi] of [
      [78.5, 100.5],
      [21.2, 27.4],
      [101, 119],
      [9.95, 10.4],
    ]) {
      const t = priceTicks(lo, hi);
      expect(t.length).toBeGreaterThanOrEqual(3);
      for (const x of t) expect(x.value >= lo && x.value <= hi).toBe(true);
    }
  });
  it("labels a 2,5 step with its decimal instead of rounding it away", () => {
    const labels = priceTicks(95, 105, 5).map((x) => x.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
  it("returns [] for invalid range", () => {
    expect(priceTicks(5, 5)).toEqual([]);
    expect(priceTicks(Number.NaN, 5)).toEqual([]);
  });
});

describe("dateLabels", () => {
  const d = Array.from({ length: 64 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, "0")}`);
  it("is sparse and includes first and last", () => {
    const l = dateLabels(d, 4);
    expect(l).toHaveLength(4);
    expect(l[0].index).toBe(0);
    expect(l[3].index).toBe(63);
    expect(l[0].label).toBe("01/03");
  });
  it("handles tiny inputs", () => {
    expect(dateLabels([])).toEqual([]);
    expect(dateLabels(["2026-01-05", "2026-01-06"])).toHaveLength(2);
  });
});

describe("legendItems", () => {
  it("non-setup symbol lists only the MAs and volume", () => {
    const l = legendItems({ ma20: true, ma50: true, zone: false, stopZone: false, rLines: false, volume: true });
    expect(l.map((x) => x.label)).toEqual(["MA20", "MA50", "Khối lượng"]);
  });
  it("omits MA50 when it is not drawn", () => {
    const l = legendItems({ ma20: true, ma50: false, zone: false, stopZone: false, rLines: false, volume: true });
    expect(l.map((x) => x.key)).toEqual(["ma20", "volume"]);
  });
  it("lists all when drawn", () => {
    expect(
      legendItems({ ma20: true, ma50: true, zone: true, stopZone: true, rLines: true, volume: true })
    ).toHaveLength(6);
  });
});

describe("linePath", () => {
  it("joins consecutive points", () => {
    expect(linePath([{ x: 0, y: 1 }, { x: 2, y: 3 }])).toBe("M0,1 L2,3");
  });
  it("draws only the defined segment and breaks at gaps", () => {
    expect(linePath([null, null, { x: 2, y: 2 }, { x: 3, y: 3 }])).toBe("M2,2 L3,3");
    expect(
      linePath([{ x: 0, y: 0 }, { x: 1, y: 1 }, null, { x: 3, y: 3 }, { x: 4, y: 4 }])
    ).toBe("M0,0 L1,1 M3,3 L4,4");
  });
  it("is empty when no segment has two points", () => {
    expect(linePath([])).toBe("");
    expect(linePath([null, { x: 1, y: 1 }, null])).toBe("");
  });
});
