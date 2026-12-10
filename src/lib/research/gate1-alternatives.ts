/**
 * Market filters compared against Gate 1 in the preregistered study
 * docs/trading/replay/GATE1-ALTERNATIVES-PREREGISTRATION.md.
 *
 * Research only: nothing in production imports this. Each function reads index
 * bars through T (index `t`) and nothing after it.
 */

export type IndexBar = { high: number; low: number; close: number };

export type FilterId = "F0" | "F1" | "F2" | "F3" | "F4";

export const FILTER_LABELS: Record<FilterId, string> = {
  F0: "Không lọc",
  F1: "Cổng 1 hiện tại",
  F2: "MA200",
  F3: "Ichimoku — trên mây",
  F4: "Ichimoku — đủ 3 điều kiện",
};

function midpoint(bars: readonly IndexBar[], end: number, length: number): number | null {
  const start = end - length + 1;
  if (start < 0) return null;
  let hh = -Infinity;
  let ll = Infinity;
  for (let i = start; i <= end; i++) {
    if (bars[i]!.high > hh) hh = bars[i]!.high;
    if (bars[i]!.low < ll) ll = bars[i]!.low;
  }
  return (hh + ll) / 2;
}

export type Ichimoku = {
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
};

/** Standard 9/26/52 Ichimoku as plotted at bar t. Null during warm-up. */
export function ichimokuAt(bars: readonly IndexBar[], t: number): Ichimoku | null {
  const tenkan = midpoint(bars, t, 9);
  const kijun = midpoint(bars, t, 26);
  const tenkanLag = midpoint(bars, t - 26, 9);
  const kijunLag = midpoint(bars, t - 26, 26);
  const spanB = midpoint(bars, t - 26, 52);
  if (tenkan == null || kijun == null || tenkanLag == null || kijunLag == null || spanB == null) {
    return null;
  }
  const spanA = (tenkanLag + kijunLag) / 2;
  return {
    tenkan,
    kijun,
    spanA,
    spanB,
    cloudTop: Math.max(spanA, spanB),
    cloudBottom: Math.min(spanA, spanB),
  };
}

export function smaAt(bars: readonly IndexBar[], t: number, length: number): number | null {
  if (t - length + 1 < 0) return null;
  let sum = 0;
  for (let i = t - length + 1; i <= t; i++) sum += bars[i]!.close;
  return sum / length;
}

export type FilterState = {
  ma200On: boolean | null;
  cloudOn: boolean | null;
  fullOn: boolean | null;
  /** Diagnostics, for the report. */
  close: number;
  ma200: number | null;
  ichimoku: Ichimoku | null;
};

/** F2–F4 at bar t. `null` means warm-up: the filter cannot be evaluated yet. */
export function alternativeFiltersAt(bars: readonly IndexBar[], t: number): FilterState {
  const close = bars[t]!.close;
  const ma200 = smaAt(bars, t, 200);
  const ich = ichimokuAt(bars, t);
  const cloudOn = ich ? close > ich.cloudTop : null;
  const fullOn =
    ich && t - 26 >= 0
      ? close > ich.cloudTop && ich.tenkan > ich.kijun && close > bars[t - 26]!.close
      : null;
  return {
    ma200On: ma200 == null ? null : close > ma200,
    cloudOn,
    fullOn,
    close,
    ma200,
    ichimoku: ich,
  };
}

/** Does filter `id` keep a candidate of this tier on this session? */
export function filterKeeps(
  id: FilterId,
  quality: "A" | "B",
  gate1Level: "PASS" | "WARNING" | "FAIL",
  state: Pick<FilterState, "ma200On" | "cloudOn" | "fullOn">
): boolean {
  switch (id) {
    case "F0":
      return true;
    case "F1":
      return gate1Level === "PASS" || (gate1Level === "WARNING" && quality === "A");
    case "F2":
      return state.ma200On === true;
    case "F3":
      return state.cloudOn === true;
    case "F4":
      return state.fullOn === true;
  }
}
