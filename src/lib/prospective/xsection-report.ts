/**
 * Monthly forward report for the xsection cohort - PURE (XSECTION-PREREGISTRATION.md §10).
 *
 * Between looks only descriptive numbers exist: counted months, progress toward the next
 * look, cumulative excess. No mean, SD, SE, interval, p-value or verdict is computed
 * unless N is exactly a pre-specified look (12 or 24) for a CANDIDATE H-B hypothesis, and
 * then only the futility rule is evaluated (it can stop for failure, never for success).
 *
 * Interpretation choices
 *  - A "counted month" is a FINAL, non-LATE decision (N_elig >= 30 for H-B) that has a
 *    settled outcome row; counted-but-unsettled decisions are shown as `pending`, since
 *    no excess exists for them yet.
 *  - Cumulative excess is compounded: prod(1+R) - prod(1+benchmark R) over counted months.
 *  - H-A at 120 months: drawdown on the compounded monthly equity curve; annualised return
 *    is geometric. Both §10 thresholds met -> CONSISTENT WITH PRIOR, else NOT CONSISTENT.
 *  - At 120 H-B months the P1-P4 final analysis is not computed here; only "due" is flagged.
 */
import {
  assignCohorts,
  resolveCandidate,
  XSECTION_HYPOTHESES,
  type XSectionDecisionRow,
  type XSectionHypothesis,
} from "./xsection-recorder";
import type { XSectionOutcomeRow } from "./xsection-store";
import { XSECTION_MIN_ELIGIBLE } from "../research/xsection-ranking";

export const XSECTION_LOOKS = [12, 24] as const;
export const XSECTION_FINAL_MONTHS = 120;
export const FUTILITY_SE_FACTOR = 1.2;
export const FUTILITY_Z = 1.645;
export const HA_MAX_DD_RATIO = 0.75;
export const HA_MAX_SHORTFALL = 0.02;

export type FutilityLook = {
  look: number;
  n: number;
  mean: number;
  sd: number;
  se: number;
  upperBound: number;
  decision: "STOP" | "CONTINUE";
};
export type HAFinal = {
  maxDdRatio: number;
  shortfall: number;
  verdict: "CONSISTENT WITH PRIOR" | "NOT CONSISTENT";
};
export type HypothesisReport = {
  hypothesis: XSectionHypothesis;
  counted: number;
  pending: number;
  nextTarget: number;
  cumExcessVni: number | null;
  cumExcessEw: number | null;
  /** Only present when counted is exactly a look and the hypothesis is a CANDIDATE. */
  futility: FutilityLook | null;
  /** H-A only, only at >= 120 counted months. */
  haFinal: HAFinal | null;
  finalAnalysisDue: boolean;
  /** H-B hypothesis that is not a CANDIDATE: recorded for description, no looks. */
  noLooks: boolean;
};
export type CohortReport = { cohort: number; hypotheses: HypothesisReport[] };

const compound = (xs: readonly number[]) => xs.reduce((a, r) => a * (1 + r), 1);

function maxDrawdown(rs: readonly number[]): number {
  let eq = 1, peak = 1, dd = 0;
  for (const r of rs) {
    eq *= 1 + r;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, 1 - eq / peak);
  }
  return dd;
}

export function futilityLook(excess: readonly number[], look: number): FutilityLook {
  const n = excess.length;
  const mean = excess.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(excess.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1));
  const se = sd * Math.sqrt(FUTILITY_SE_FACTOR / n);
  const upperBound = mean + FUTILITY_Z * se;
  return { look, n, mean, sd, se, upperBound, decision: upperBound < 0 ? "STOP" : "CONTINUE" };
}

function haFinal(rows: readonly XSectionOutcomeRow[]): HAFinal {
  const ha = rows.map((r) => r.R);
  const bh = rows.map((r) => r.R_VNI);
  const ann = (rs: readonly number[]) => compound(rs) ** (12 / rs.length) - 1;
  const bhDd = maxDrawdown(bh);
  const haDd = maxDrawdown(ha);
  const maxDdRatio = bhDd === 0 ? (haDd === 0 ? 0 : Infinity) : haDd / bhDd;
  const shortfall = ann(bh) - ann(ha);
  const ok = maxDdRatio <= HA_MAX_DD_RATIO && shortfall <= HA_MAX_SHORTFALL;
  return { maxDdRatio, shortfall, verdict: ok ? "CONSISTENT WITH PRIOR" : "NOT CONSISTENT" };
}

export function buildXsectionReport(params: {
  decisions: readonly XSectionDecisionRow[];
  outcomes: readonly XSectionOutcomeRow[];
  indexDates: readonly string[];
  /** H-B hypotheses with a CANDIDATE verdict in XSECTION-RESULTS.md. */
  candidates: readonly XSectionHypothesis[];
}): CohortReport[] {
  const { decisions, outcomes, indexDates } = params;
  const cohorts = assignCohorts(decisions);
  const outByDecision = new Map(outcomes.map((o) => [o.decisionEntryHash, o]));
  type Acc = { settled: XSectionOutcomeRow[]; pending: number };
  const acc = new Map<string, Acc>();
  decisions.forEach((r, i) => {
    const res = resolveCandidate(r, indexDates);
    if (res.status !== "FINAL" || res.late) return;
    if (r.hypothesis !== "H-A" && r.nElig < XSECTION_MIN_ELIGIBLE) return;
    const key = `${cohorts[i]}:${r.hypothesis}`;
    const a = acc.get(key) ?? { settled: [], pending: 0 };
    const o = outByDecision.get(r.entryHash);
    if (o) a.settled.push(o);
    else a.pending += 1;
    acc.set(key, a);
  });
  const nCohorts = cohorts.length ? Math.max(...cohorts) + 1 : 0;
  const out: CohortReport[] = [];
  for (let c = 0; c < nCohorts; c++) {
    const hypotheses = XSECTION_HYPOTHESES.map((h): HypothesisReport => {
      const a = acc.get(`${c}:${h}`) ?? { settled: [], pending: 0 };
      const rows = [...a.settled].sort((x, y) => (x.e < y.e ? -1 : 1));
      const n = rows.length;
      const isCand = h !== "H-A" && params.candidates.includes(h);
      const look = isCand && (XSECTION_LOOKS as readonly number[]).includes(n) ? n : null;
      const nextTarget = (h === "H-A" || !isCand
        ? undefined
        : XSECTION_LOOKS.find((t) => t > n)) ?? XSECTION_FINAL_MONTHS;
      return {
        hypothesis: h,
        counted: n,
        pending: a.pending,
        nextTarget,
        cumExcessVni: n ? compound(rows.map((r) => r.R)) - compound(rows.map((r) => r.R_VNI)) : null,
        cumExcessEw: n ? compound(rows.map((r) => r.R)) - compound(rows.map((r) => r.R_EW)) : null,
        futility: look ? futilityLook(rows.map((r) => r.excess), look) : null,
        haFinal: h === "H-A" && n >= XSECTION_FINAL_MONTHS ? haFinal(rows) : null,
        finalAnalysisDue: h !== "H-A" && isCand && n >= XSECTION_FINAL_MONTHS,
        noLooks: h !== "H-A" && !isCand,
      };
    });
    out.push({ cohort: c, hypotheses });
  }
  return out;
}

const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

export function formatXsectionReport(report: readonly CohortReport[]): string {
  if (!report.length) return "No xsection decision rows recorded.\n";
  const L: string[] = [];
  for (const c of report) {
    L.push(`Cohort ${c.cohort}`);
    for (const h of c.hypotheses) {
      const prog = `${h.counted}/${h.nextTarget} counted months` + (h.pending ? ` (+${h.pending} awaiting outcome)` : "");
      L.push(`  ${h.hypothesis}: ${prog}`);
      if (h.counted) {
        L.push(`    cumulative excess vs VN-Index: ${pct(h.cumExcessVni!)}; vs equal-weight: ${pct(h.cumExcessEw!)} (descriptive)`);
      }
      if (h.noLooks) L.push("    no CANDIDATE verdict: recorded for description, no futility looks");
      if (h.futility) {
        const f = h.futility;
        L.push(`    FUTILITY LOOK ${f.look} (N=${f.n}): mean ${pct(f.mean)}, s ${pct(f.sd)}, SE ${pct(f.se)}, mean + 1.645*SE = ${pct(f.upperBound)}`);
        L.push(`    ${f.decision}${f.decision === "STOP" ? " (forward excess significantly negative)" : " (boundary not crossed; this is not evidence of an edge)"}`);
      }
      if (h.haFinal) {
        L.push(`    120-month descriptive check: max drawdown ratio ${h.haFinal.maxDdRatio.toFixed(2)} (<= ${HA_MAX_DD_RATIO}), return shortfall ${pct(h.haFinal.shortfall)} (<= ${pct(HA_MAX_SHORTFALL)}): ${h.haFinal.verdict}`);
      }
      if (h.finalAnalysisDue) L.push("    120 counted months reached: final analysis (P1-P4, quarter bootstrap) is due");
    }
  }
  return L.join("\n") + "\n";
}
