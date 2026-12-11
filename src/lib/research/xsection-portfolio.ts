/**
 * Cross-sectional portfolio accounting, statistics and verdict — H-A, H-B1, H-B2.
 *
 * Implements docs/trading/replay/XSECTION-PREREGISTRATION.md §1, §3, §4, §5, §6, §7
 * (the SPEC, frozen) exactly. PURE: no database, clock or filesystem. The only
 * randomness is the seeded mulberry32 of the bootstrap. Ranking and eligibility come from
 * `xsection-ranking.ts` and are not redefined here.
 *
 * Returns are FRACTIONS internally (0.01 = 1%); the results writer converts to percent.
 *
 * Ambiguity decisions (most conservative reading, spec section in brackets):
 *  - [§1] Holding month = calendar month of e. Month-end sessions are those whose NEXT index
 *    session falls in another month, so the newest, still-open month is never a decision
 *    date. A plan needs x, so a holding month whose next month has not started is dropped.
 *  - [§3] Gap rule: every bar k dated in [e, x] is tested against the symbol's previous
 *    bar, including k = e (overnight move into the entry bar) and k = x. Not-entered
 *    symbols (no usable bar on e) are not tested: they are cash.
 *  - [§3] "Renormalised over the remaining selected symbols": an excluded symbol's weight is
 *    spread as 1/(k - excluded) over every other selected symbol; a not-entered symbol keeps
 *    its slice as cash (it is "remaining" but not held), so weights of entered symbols are
 *    1/(k - excluded), not 1/(entered).
 *  - [§3] A bar on x whose open is missing, non-finite or <= 0 is treated as no bar on x
 *    (last close dated in [e, x)). Same rule as e's `open[e] <= 0`.
 *  - [§3, §4] Drifted weights are fractions of portfolio value: w_s (1 + r_s) / (1 + R_gross),
 *    cash weight excluded. Cost uses the sum over symbols only (cash leg not counted).
 *  - [§3] A stopped-trading symbol keeps its proceeds weight as a drifted position, so the
 *    sale is charged 0.20% at the next rebalance if the symbol is not selected again. This
 *    charges the sell leg (conservative) but under-charges a re-buy of the same name.
 *  - [§3] The 2% flag = excluded symbol-months / selected symbol-months over counted
 *    months, per portfolio; selected symbol-months = sum of k (EW: sum of N_elig).
 *  - [§4] "Max drawdown of the cumulative excess" = additive: peak minus current of the
 *    running sum of monthly excess, in fraction units.
 *  - [§5] Bootstrap draw order: for each resample, for each of Q quarters, one rnd() pick;
 *    quarters are sorted ascending, so equal calendar-quarter sets give equal draws.
 *  - [§7] P4's denominator is the sum of monthly excess; when it is <= 0 the criterion can
 *    still evaluate true arithmetically, but the verdict is NO EDGE through P1/P2/P3.
 *  - [§6] H-A: starts in cash; a first ON month pays 0.20%; 0.20% per switch; state at T,
 *    unavailable index data => OFF (as in the ranking module). Description only.
 *  - [§3] A not-entered or [e, x]-excluded symbol never enters the drifted weights (it was
 *    never bought), so re-selecting it next month pays a full buy and dropping it pays no sell.
 *    The literal "drifts at 0%" reading would differ by at most 0.002/k per event.
 *  - [§7] The poison-test and constants-import integrity checks are test-level; here only
 *    duplicate (symbol, date) bars are counted and force DATA NO-GO.
 */
import {
  computeXSectionRanking,
  XSECTION_MAX_ONE_DAY_MOVE,
  type XSectionBar,
  type XSectionIndexBar,
  type XSectionRankingResult,
} from "./xsection-ranking";
import { ROUND_TRIP_FEE_FRAC } from "../scanner/stop-feasibility";

/** §3: 0.40% round trip, i.e. 0.20% per side — the repo-wide constant, imported not copied. */
export { ROUND_TRIP_FEE_FRAC };
export const FEE_PER_SIDE = ROUND_TRIP_FEE_FRAC / 2;
/** §5 */
export const BOOTSTRAP_RESAMPLES = 20_000;
export const BOOTSTRAP_SEED = 20261211;
/** §5: Bonferroni 0.05 / 2, two-sided percentile CI. */
export const CI_ALPHA = 0.025;
/** §1 */
export const WINDOW_FIRST_MONTH = "2015-01";
export const WINDOW_LAST_MONTH = "2026-11";
export const ERA_A_LAST_MONTH = "2021-12";
/** §7 */
export const MIN_COUNTED_MONTHS_TOTAL = 96;
export const MIN_COUNTED_MONTHS_PER_ERA = 36;
export const P4_MAX_SHARE = 0.1;
/** §3 */
export const EXCLUDED_FLAG_SHARE = 0.02;

export type PortfolioBar = XSectionBar & { open: number };
export type PortfolioSymbol = { ticker: string; bars: readonly PortfolioBar[] };
export type PortfolioIndexBar = { date: string; open: number | null; close: number };

export type MonthPlan = {
  /** YYYY-MM of e. */
  holdingMonth: string;
  /** Decision session (last session of the previous calendar month). */
  T: string;
  /** Execution session (first session after T). */
  e: string;
  /** Exit session (first session of the following month). */
  x: string;
};

export type Era = "A" | "B";

export function eraOf(holdingMonth: string): Era {
  return holdingMonth <= ERA_A_LAST_MONTH ? "A" : "B";
}

export function quarterOf(holdingMonth: string): string {
  return `${holdingMonth.slice(0, 4)}Q${Math.floor((Number(holdingMonth.slice(5, 7)) - 1) / 3) + 1}`;
}

export function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
const usableOpen = (x: number | null | undefined): x is number =>
  x !== null && x !== undefined && Number.isFinite(x) && x > 0;

// ------------------------------------------------------------------ calendar (§1)

export function buildMonthCalendar(
  indexBars: readonly { date: string }[],
  window: { first: string; last: string } = { first: WINDOW_FIRST_MONTH, last: WINDOW_LAST_MONTH }
): MonthPlan[] {
  const dates = [...new Set(indexBars.map((b) => b.date))].sort();
  const monthEnds: number[] = [];
  for (let i = 0; i + 1 < dates.length; i++) {
    if (dates[i]!.slice(0, 7) !== dates[i + 1]!.slice(0, 7)) monthEnds.push(i);
  }
  const plans: MonthPlan[] = [];
  for (let m = 0; m + 1 < monthEnds.length; m++) {
    const i = monthEnds[m]!;
    const j = monthEnds[m + 1]!;
    const holdingMonth = dates[i + 1]!.slice(0, 7);
    if (holdingMonth < window.first || holdingMonth > window.last) continue;
    plans.push({ holdingMonth, T: dates[i]!, e: dates[i + 1]!, x: dates[j + 1]! });
  }
  return plans;
}

/** §4 VN-Index open-to-open per holding month; previous-session close when an open is missing or <= 0. */
export function indexReturns(
  indexBars: readonly PortfolioIndexBar[],
  plans: readonly MonthPlan[]
): Map<string, number> {
  const sorted = [...indexBars].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const pos = new Map(sorted.map((b, i) => [b.date, i]));
  const px = (d: string): number | null => {
    const i = pos.get(d);
    if (i === undefined) return null;
    const b = sorted[i]!;
    if (usableOpen(b.open)) return b.open;
    return i > 0 && usableOpen(sorted[i - 1]!.close) ? sorted[i - 1]!.close : null;
  };
  const out = new Map<string, number>();
  for (const p of plans) {
    const a = px(p.e);
    const b = px(p.x);
    if (a !== null && b !== null) out.set(p.holdingMonth, b / a - 1);
  }
  return out;
}

// ------------------------------------------------------------------ symbol-month (§3)

export type SymbolMonthOutcome =
  | { kind: "not_entered" }
  | { kind: "excluded" }
  | { kind: "full"; r: number }
  | { kind: "stopped"; r: number };

type BarBook = Map<string, { bars: readonly PortfolioBar[]; pos: Map<string, number> }>;

export function buildBarBook(symbols: readonly PortfolioSymbol[]): BarBook {
  const book: BarBook = new Map();
  for (const s of symbols) {
    const bars = [...s.bars].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    book.set(s.ticker, { bars, pos: new Map(bars.map((b, i) => [b.date, i])) });
  }
  return book;
}

export function symbolMonth(
  entry: { bars: readonly PortfolioBar[]; pos: Map<string, number> } | undefined,
  e: string,
  x: string
): SymbolMonthOutcome {
  if (!entry) return { kind: "not_entered" };
  const { bars, pos } = entry;
  const pe = pos.get(e);
  if (pe === undefined || !usableOpen(bars[pe]!.open)) return { kind: "not_entered" };
  // Gap rule over bars dated in [e, x].
  for (let k = pe; k < bars.length && bars[k]!.date <= x; k++) {
    if (k >= 1 && Math.abs(bars[k]!.close / bars[k - 1]!.close - 1) > XSECTION_MAX_ONE_DAY_MOVE) {
      return { kind: "excluded" };
    }
  }
  const px = pos.get(x);
  if (px !== undefined && usableOpen(bars[px]!.open)) {
    return { kind: "full", r: bars[px]!.open / bars[pe]!.open - 1 };
  }
  let last = pe;
  while (last + 1 < bars.length && bars[last + 1]!.date < x) last++;
  return { kind: "stopped", r: bars[last]!.close / bars[pe]!.open - 1 };
}

// ------------------------------------------------------------------ simulation (§3, §4)

export type MonthInput = {
  plan: MonthPlan;
  nElig: number;
  /** §2: N_elig >= 30. */
  counts: boolean;
  /** Tickers to hold at 1/length (top-k, or every eligible symbol for the EW benchmark). */
  targets: readonly string[];
};

export type SimulatedMonth = {
  holdingMonth: string;
  T: string;
  e: string;
  x: string;
  nElig: number;
  /** Number of selected symbols (k, or N_elig for EW). */
  nSelected: number;
  R: number;
  Rgross: number;
  cost: number;
  /** Sum of |w_target - w_drift| over symbols. */
  traded: number;
  entered: number;
  notEntered: number;
  stopped: number;
  excluded: number;
};

export type SkippedMonth = { holdingMonth: string; T: string; nElig: number };

export type SimulationResult = {
  months: SimulatedMonth[];
  skipped: SkippedMonth[];
  selectedSymbolMonths: number;
  excludedSymbolMonths: number;
  /** §3 mandatory flag: excluded > 2% of selected symbol-months. */
  excludedFlag: boolean;
  /** Drifted weights after the last simulated month (empty after a skipped month). */
  finalDrift: Map<string, number>;
  /** Raw per-symbol sum over months of w * (r - R_VNI). Only filled when vni is given. */
  contributions: Record<string, number>;
};

export function simulatePortfolio(params: {
  months: readonly MonthInput[];
  book: BarBook;
  /** R_VNI by holding month, for the per-symbol contribution (§7 P4). */
  vni?: ReadonlyMap<string, number>;
  /** Drifted weights carried in from a previous month (prospective chaining); default cash. */
  initialDrift?: ReadonlyMap<string, number>;
}): SimulationResult {
  const months: SimulatedMonth[] = [];
  const skipped: SkippedMonth[] = [];
  const contributions: Record<string, number> = {};
  let selectedSymbolMonths = 0;
  let excludedSymbolMonths = 0;
  let drift = new Map<string, number>(params.initialDrift ?? []);

  for (const m of params.months) {
    if (!m.counts) {
      skipped.push({ holdingMonth: m.plan.holdingMonth, T: m.plan.T, nElig: m.nElig });
      drift = new Map(); // §2: restart from cash
      continue;
    }
    const n = m.targets.length;
    const outcomes = m.targets.map((t) => ({
      ticker: t,
      o: symbolMonth(params.book.get(t), m.plan.e, m.plan.x),
    }));
    const excluded = outcomes.filter((x) => x.o.kind === "excluded").length;
    const denom = n - excluded;
    const w = denom > 0 ? 1 / denom : 0;

    const target = new Map<string, number>();
    let Rgross = 0;
    const rOf = new Map<string, number>();
    let entered = 0;
    let notEntered = 0;
    let stopped = 0;
    for (const { ticker, o } of outcomes) {
      if (o.kind === "not_entered") notEntered++;
      else if (o.kind === "excluded") continue;
      else {
        entered++;
        if (o.kind === "stopped") stopped++;
        target.set(ticker, w);
        rOf.set(ticker, o.r);
        Rgross += w * o.r;
      }
    }

    let traded = 0;
    for (const [s, wt] of target) traded += Math.abs(wt - (drift.get(s) ?? 0));
    for (const [s, wd] of drift) if (!target.has(s)) traded += Math.abs(wd);
    const cost = FEE_PER_SIDE * traded;

    const vni = params.vni?.get(m.plan.holdingMonth);
    const nextDrift = new Map<string, number>();
    for (const [s, wt] of target) {
      nextDrift.set(s, (wt * (1 + rOf.get(s)!)) / (1 + Rgross));
      if (vni !== undefined) contributions[s] = (contributions[s] ?? 0) + wt * (rOf.get(s)! - vni);
    }
    drift = nextDrift;

    selectedSymbolMonths += n;
    excludedSymbolMonths += excluded;
    months.push({
      holdingMonth: m.plan.holdingMonth,
      T: m.plan.T,
      e: m.plan.e,
      x: m.plan.x,
      nElig: m.nElig,
      nSelected: n,
      R: Rgross - cost,
      Rgross,
      cost,
      traded,
      entered,
      notEntered,
      stopped,
      excluded,
    });
  }
  return {
    months,
    skipped,
    selectedSymbolMonths,
    excludedSymbolMonths,
    excludedFlag:
      selectedSymbolMonths > 0 && excludedSymbolMonths / selectedSymbolMonths > EXCLUDED_FLAG_SHARE,
    contributions,
    finalDrift: drift,
  };
}

// ------------------------------------------------------------------ statistics (§5, §7)

export type MonthValue = { month: string; value: number };

/** §5: quarter-cluster bootstrap of the pooled mean; two-sided percentile CI. */
export function quarterClusterBootstrap(
  series: readonly MonthValue[],
  opts: { resamples?: number; seed?: number; alpha?: number } = {}
): { lower: number; upper: number; mean: number; quarters: number } | null {
  const B = opts.resamples ?? BOOTSTRAP_RESAMPLES;
  const alpha = opts.alpha ?? CI_ALPHA;
  if (series.length === 0) return null;
  const byQ = new Map<string, number[]>();
  for (const s of series) {
    const q = quarterOf(s.month);
    (byQ.get(q) ?? byQ.set(q, []).get(q)!).push(s.value);
  }
  const quarters = [...byQ.keys()].sort();
  const rnd = mulberry32(opts.seed ?? BOOTSTRAP_SEED);
  const boots: number[] = [];
  for (let b = 0; b < B; b++) {
    let sum = 0;
    let cnt = 0;
    for (let k = 0; k < quarters.length; k++) {
      for (const v of byQ.get(quarters[Math.floor(rnd() * quarters.length)]!)!) {
        sum += v;
        cnt++;
      }
    }
    boots.push(sum / cnt);
  }
  boots.sort((a, b) => a - b);
  return {
    lower: boots[Math.floor((alpha / 2) * B)]!,
    upper: boots[Math.floor((1 - alpha / 2) * B)]!,
    mean: mean(series.map((s) => s.value)),
    quarters: quarters.length,
  };
}

/** §7 P3: the year whose removal lowers the full-sample mean the most (ties: earlier). */
export function dropBestYear(
  series: readonly MonthValue[]
): { year: string; meanWithout: number | null } | null {
  const years = [...new Set(series.map((s) => s.month.slice(0, 4)))].sort();
  if (years.length === 0) return null;
  let best: { year: string; meanWithout: number | null } | null = null;
  const key = (x: number | null) => (x === null ? -Infinity : x);
  for (const y of years) {
    const rest = series.filter((s) => s.month.slice(0, 4) !== y).map((s) => s.value);
    const m = rest.length ? mean(rest) : null;
    // Lowest remaining mean = largest drop; an empty remainder counts as lowest.
    // Strict comparison keeps the earlier year on ties.
    if (best === null || key(m) < key(best.meanWithout)) best = { year: y, meanWithout: m };
  }
  return best;
}

export function maxDrawdownAdditive(values: readonly number[]): number {
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const v of values) {
    cum += v;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  return dd;
}

export type DataSufficiency = {
  counted: number;
  eraA: number;
  eraB: number;
  duplicateBars: number;
  ok: boolean;
};

export function checkDataSufficiency(
  countedMonths: readonly string[],
  duplicateBars = 0
): DataSufficiency {
  const eraA = countedMonths.filter((m) => eraOf(m) === "A").length;
  const eraB = countedMonths.length - eraA;
  return {
    counted: countedMonths.length,
    eraA,
    eraB,
    duplicateBars,
    ok:
      countedMonths.length >= MIN_COUNTED_MONTHS_TOTAL &&
      eraA >= MIN_COUNTED_MONTHS_PER_ERA &&
      eraB >= MIN_COUNTED_MONTHS_PER_ERA &&
      duplicateBars === 0,
  };
}

export type Verdict =
  | "CANDIDATE — prospective only"
  | "NOT DEMONSTRATED"
  | "NO EDGE"
  | "DATA NO-GO";

export type VerdictInput = {
  sufficiency: DataSufficiency;
  ciLower: number | null;
  meanAll: number | null;
  meanEraA: number | null;
  meanEraB: number | null;
  meanWithoutBestYear: number | null;
  maxSymbolContribution: number | null;
  totalExcess: number;
};

export type VerdictResult = {
  verdict: Verdict;
  p1: boolean;
  p2: boolean;
  p3: boolean;
  p4: boolean;
};

/** §7. */
export function evaluateVerdict(v: VerdictInput): VerdictResult {
  const gt0 = (x: number | null) => x !== null && x > 0;
  const p1 = gt0(v.ciLower);
  const p2 = gt0(v.meanEraA) && gt0(v.meanEraB);
  const p3 = gt0(v.meanWithoutBestYear);
  const p4 = v.maxSymbolContribution !== null && v.maxSymbolContribution <= P4_MAX_SHARE * v.totalExcess;
  if (!v.sufficiency.ok) return { verdict: "DATA NO-GO", p1, p2, p3, p4 };
  if (p1 && p2 && p3 && p4) return { verdict: "CANDIDATE — prospective only", p1, p2, p3, p4 };
  if (p2 && p3 && p4 && gt0(v.meanAll) && !p1) return { verdict: "NOT DEMONSTRATED", p1, p2, p3, p4 };
  return { verdict: "NO EDGE", p1, p2, p3, p4 };
}

// ------------------------------------------------------------------ per-hypothesis analysis

export type HypothesisAnalysis = {
  countedMonths: number;
  sufficiency: DataSufficiency;
  meanExcessVsVni: number | null;
  meanExcessVsEw: number | null;
  ciVsVni: { lower: number; upper: number } | null;
  ciVsEw: { lower: number; upper: number } | null;
  eraMeans: { A: number | null; B: number | null };
  dropBestYear: { year: string; meanWithout: number | null } | null;
  perYearMeanExcess: Record<string, number>;
  maxSymbolContribution: { ticker: string; value: number; shareOfTotalExcess: number | null } | null;
  contributionShares: Array<{ ticker: string; contribution: number; share: number | null }>;
  totalExcess: number;
  maxDrawdownOfCumulativeExcess: number;
  turnover: { meanTraded: number; meanCost: number };
  excludedSymbolMonths: number;
  selectedSymbolMonths: number;
  excludedShare: number | null;
  excludedFlag: boolean;
  notEnteredSymbolMonths: number;
  stoppedSymbolMonths: number;
  verdict: VerdictResult;
};

export function analyseHypothesis(params: {
  sim: SimulationResult;
  ew: SimulationResult;
  vni: ReadonlyMap<string, number>;
  duplicateBars?: number;
}): HypothesisAnalysis {
  const ewByMonth = new Map(params.ew.months.map((m) => [m.holdingMonth, m]));
  const excess: MonthValue[] = [];
  const excessEw: MonthValue[] = [];
  for (const m of params.sim.months) {
    const v = params.vni.get(m.holdingMonth);
    if (v === undefined) continue;
    excess.push({ month: m.holdingMonth, value: m.R - v });
    const ew = ewByMonth.get(m.holdingMonth);
    if (ew) excessEw.push({ month: m.holdingMonth, value: m.R - ew.R });
  }
  const sufficiency = checkDataSufficiency(
    excess.map((e) => e.month),
    params.duplicateBars ?? 0
  );
  const meanOf = (xs: MonthValue[]) => (xs.length ? mean(xs.map((x) => x.value)) : null);
  const era = (e: Era) => meanOf(excess.filter((x) => eraOf(x.month) === e));
  const ci = (s: MonthValue[]) => {
    const r = quarterClusterBootstrap(s);
    return r ? { lower: r.lower, upper: r.upper } : null;
  };
  const ciVsVni = ci(excess);
  const best = dropBestYear(excess);
  const years = [...new Set(excess.map((e) => e.month.slice(0, 4)))].sort();
  const perYearMeanExcess: Record<string, number> = {};
  for (const y of years) perYearMeanExcess[y] = mean(excess.filter((e) => e.month.startsWith(y)).map((e) => e.value));

  const totalExcess = excess.reduce((a, e) => a + e.value, 0);
  const contrib = Object.entries(params.sim.contributions)
    .map(([ticker, contribution]) => ({
      ticker,
      contribution,
      share: totalExcess !== 0 ? contribution / totalExcess : null,
    }))
    .sort((a, b) => b.contribution - a.contribution || (a.ticker < b.ticker ? -1 : 1));
  const top = contrib[0] ?? null;

  const meanAll = meanOf(excess);
  const verdict = evaluateVerdict({
    sufficiency,
    ciLower: ciVsVni?.lower ?? null,
    meanAll,
    meanEraA: era("A"),
    meanEraB: era("B"),
    meanWithoutBestYear: best?.meanWithout ?? null,
    maxSymbolContribution: top?.contribution ?? null,
    totalExcess,
  });
  const ms = params.sim.months;
  return {
    countedMonths: excess.length,
    sufficiency,
    meanExcessVsVni: meanAll,
    meanExcessVsEw: meanOf(excessEw),
    ciVsVni,
    ciVsEw: ci(excessEw),
    eraMeans: { A: era("A"), B: era("B") },
    dropBestYear: best,
    perYearMeanExcess,
    maxSymbolContribution: top ? { ticker: top.ticker, value: top.contribution, shareOfTotalExcess: top.share } : null,
    contributionShares: contrib.slice(0, 20),
    totalExcess,
    maxDrawdownOfCumulativeExcess: maxDrawdownAdditive(excess.map((e) => e.value)),
    turnover: {
      meanTraded: ms.length ? mean(ms.map((m) => m.traded)) : 0,
      meanCost: ms.length ? mean(ms.map((m) => m.cost)) : 0,
    },
    excludedSymbolMonths: params.sim.excludedSymbolMonths,
    selectedSymbolMonths: params.sim.selectedSymbolMonths,
    excludedShare: params.sim.selectedSymbolMonths
      ? params.sim.excludedSymbolMonths / params.sim.selectedSymbolMonths
      : null,
    excludedFlag: params.sim.excludedFlag,
    notEnteredSymbolMonths: ms.reduce((a, m) => a + m.notEntered, 0),
    stoppedSymbolMonths: ms.reduce((a, m) => a + m.stopped, 0),
    verdict,
  };
}

// ------------------------------------------------------------------ H-A description (§6)

export type HADescription = {
  label: string;
  months: Array<{ holdingMonth: string; state: "ON" | "OFF"; available: boolean; R: number; rVni: number }>;
  switches: number;
  onMonths: number;
  cumulativeReturn: number;
  cumulativeReturnBuyAndHold: number;
  maxDrawdown: number;
  maxDrawdownBuyAndHold: number;
};

function geoMaxDd(rs: readonly number[]): { cum: number; dd: number } {
  let v = 1;
  let peak = 1;
  let dd = 0;
  for (const r of rs) {
    v *= 1 + r;
    peak = Math.max(peak, v);
    dd = Math.max(dd, 1 - v / peak);
  }
  return { cum: v - 1, dd };
}

/** §6: one H-A month - index return when ON, cash when OFF, 0.20% per state switch. */
export function haMonthReturn(
  state: "ON" | "OFF",
  prevState: "ON" | "OFF",
  rVni: number
): number {
  return (state === "ON" ? rVni : 0) - (state !== prevState ? FEE_PER_SIDE : 0);
}

export function describeHA(
  rows: ReadonlyArray<{ plan: MonthPlan; state: "ON" | "OFF"; available: boolean }>,
  vni: ReadonlyMap<string, number>
): HADescription {
  const months: HADescription["months"] = [];
  let prev: "ON" | "OFF" = "OFF"; // starts in cash
  let switches = 0;
  for (const r of rows) {
    const rVni = vni.get(r.plan.holdingMonth);
    if (rVni === undefined) continue;
    const switched = r.state !== prev;
    if (switched) switches++;
    months.push({
      holdingMonth: r.plan.holdingMonth,
      state: r.state,
      available: r.available,
      R: haMonthReturn(r.state, prev, rVni),
      rVni,
    });
    prev = r.state;
  }
  const a = geoMaxDd(months.map((m) => m.R));
  const b = geoMaxDd(months.map((m) => m.rVni));
  return {
    label: "DESCRIPTION ONLY — no historical test of H-A exists (§6)",
    months,
    switches,
    onMonths: months.filter((m) => m.state === "ON").length,
    cumulativeReturn: a.cum,
    cumulativeReturnBuyAndHold: b.cum,
    maxDrawdown: a.dd,
    maxDrawdownBuyAndHold: b.dd,
  };
}

// ------------------------------------------------------------------ orchestration

export type XSectionStudyResult = {
  calendar: MonthPlan[];
  rankingsByMonth: Array<{
    holdingMonth: string;
    T: string;
    nElig: number;
    k: number;
    counts: boolean;
    overlapShare: number | null;
  }>;
  skippedMonths: SkippedMonth[];
  duplicateBars: number;
  vniByMonth: Record<string, number>;
  hB1: HypothesisAnalysis & { monthly: SimulatedMonth[] };
  hB2: HypothesisAnalysis & { monthly: SimulatedMonth[] };
  ew: { monthly: SimulatedMonth[]; excludedFlag: boolean };
  hA: HADescription;
};

export function runXSectionStudy(params: {
  symbols: readonly PortfolioSymbol[];
  indexBars: readonly PortfolioIndexBar[];
  window?: { first: string; last: string };
  onProgress?: (done: number, total: number) => void;
}): XSectionStudyResult {
  const calendar = buildMonthCalendar(params.indexBars, params.window);
  const vni = indexReturns(params.indexBars, calendar);
  const book = buildBarBook(params.symbols);
  let duplicateBars = 0;
  for (const s of params.symbols) {
    const seen = new Set<string>();
    for (const b of s.bars) {
      if (seen.has(b.date)) duplicateBars++;
      seen.add(b.date);
    }
  }
  const idx: XSectionIndexBar[] = params.indexBars.map((b) => ({ date: b.date, close: b.close }));
  const symbolInputs = params.symbols.map((s) => ({ ticker: s.ticker, bars: s.bars }));

  const inputsB1: MonthInput[] = [];
  const inputsB2: MonthInput[] = [];
  const inputsEw: MonthInput[] = [];
  const haRows: Array<{ plan: MonthPlan; state: "ON" | "OFF"; available: boolean }> = [];
  const rankingsByMonth: XSectionStudyResult["rankingsByMonth"] = [];
  calendar.forEach((plan, i) => {
    const r: XSectionRankingResult = computeXSectionRanking({
      decisionDate: plan.T,
      symbols: symbolInputs,
      indexBars: idx,
    });
    const t1 = r.hB1.selected.map((x) => x.ticker);
    const t2 = r.hB2.selected.map((x) => x.ticker);
    const base = { plan, nElig: r.nElig, counts: r.counts };
    inputsB1.push({ ...base, targets: t1 });
    inputsB2.push({ ...base, targets: t2 });
    inputsEw.push({ ...base, targets: r.counts ? r.eligible : [] });
    haRows.push({ plan, state: r.hA.state, available: r.hA.available });
    const common = t1.filter((t) => t2.includes(t)).length;
    rankingsByMonth.push({
      holdingMonth: plan.holdingMonth,
      T: plan.T,
      nElig: r.nElig,
      k: r.k,
      counts: r.counts,
      overlapShare: r.counts && r.k > 0 ? common / r.k : null,
    });
    params.onProgress?.(i + 1, calendar.length);
  });

  const simB1 = simulatePortfolio({ months: inputsB1, book, vni });
  const simB2 = simulatePortfolio({ months: inputsB2, book, vni });
  const simEw = simulatePortfolio({ months: inputsEw, book });
  return {
    calendar,
    rankingsByMonth,
    skippedMonths: simB1.skipped,
    duplicateBars,
    vniByMonth: Object.fromEntries(vni),
    hB1: { ...analyseHypothesis({ sim: simB1, ew: simEw, vni, duplicateBars }), monthly: simB1.months },
    hB2: { ...analyseHypothesis({ sim: simB2, ew: simEw, vni, duplicateBars }), monthly: simB2.months },
    ew: { monthly: simEw.months, excludedFlag: simEw.excludedFlag },
    hA: describeHA(haRows, vni),
  };
}
