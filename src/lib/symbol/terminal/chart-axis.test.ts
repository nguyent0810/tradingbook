import { describe, expect, it } from "vitest";
import { dateLabels, legendItems, priceTicks } from "./chart-axis";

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
  it("non-setup symbol lists only MA20 and volume", () => {
    const l = legendItems({ ma20: true, zone: false, stopZone: false, rLines: false, volume: true });
    expect(l.map((x) => x.label)).toEqual(["MA20", "Khối lượng"]);
  });
  it("lists all when drawn", () => {
    expect(legendItems({ ma20: true, zone: true, stopZone: true, rLines: true, volume: true })).toHaveLength(5);
  });
});
