import { describe, expect, it } from "vitest";
import { alternativeFiltersAt, filterKeeps, ichimokuAt, smaAt, type IndexBar } from "./gate1-alternatives";

const flat = (n: number, v = 100): IndexBar[] =>
  Array.from({ length: n }, () => ({ high: v + 1, low: v - 1, close: v }));

describe("ichimokuAt", () => {
  it("is null until 52 + 26 bars exist", () => {
    expect(ichimokuAt(flat(77), 76)).toBeNull();
    expect(ichimokuAt(flat(78), 77)).not.toBeNull();
  });

  it("uses textbook midpoints and the 26-bar displacement", () => {
    // Rising line: high = i + 1, low = i - 1, close = i.
    const bars = Array.from({ length: 120 }, (_, i) => ({ high: i + 1, low: i - 1, close: i }));
    const t = 119;
    const ich = ichimokuAt(bars, t)!;
    expect(ich.tenkan).toBe((120 + 110) / 2); // HH9 = 119+1, LL9 = 111-1
    expect(ich.kijun).toBe((120 + 93) / 2); // LL26 = 94-1
    const tl = (94 + 84) / 2; // tenkan at 93
    const kl = (94 + 67) / 2; // kijun at 93
    expect(ich.spanA).toBe((tl + kl) / 2);
    expect(ich.spanB).toBe((94 + 41) / 2); // 52 bars ending 93: lows from 42-1
  });

  it("never reads a bar after t", () => {
    const bars = Array.from({ length: 150 }, (_, i) => ({ high: i + 2, low: i, close: i + 1 }));
    const before = alternativeFiltersAt(bars, 120);
    const poisoned = bars.map((b, i) => (i > 120 ? { high: 1e9, low: -1e9, close: -5 } : b));
    expect(alternativeFiltersAt(poisoned, 120)).toEqual(before);
  });
});

describe("smaAt", () => {
  it("averages the last n closes", () => {
    expect(smaAt(flat(200, 50), 199, 200)).toBe(50);
    expect(smaAt(flat(199), 198, 200)).toBeNull();
  });
});

describe("filterKeeps", () => {
  const on = { ma200On: true, cloudOn: true, fullOn: true };
  const off = { ma200On: false, cloudOn: false, fullOn: null };
  it("F1 reproduces the production surfacing rule", () => {
    expect(filterKeeps("F1", "B", "PASS", off)).toBe(true);
    expect(filterKeeps("F1", "A", "WARNING", off)).toBe(true);
    expect(filterKeeps("F1", "B", "WARNING", off)).toBe(false);
    expect(filterKeeps("F1", "A", "FAIL", on)).toBe(false);
  });
  it("alternatives keep both tiers only when ON, and drop on warm-up", () => {
    expect(filterKeeps("F2", "B", "FAIL", on)).toBe(true);
    expect(filterKeeps("F3", "A", "PASS", off)).toBe(false);
    expect(filterKeeps("F4", "A", "PASS", off)).toBe(false);
  });
});
