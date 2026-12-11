import { describe, expect, it } from "vitest";
import { buildXsectionReport, formatXsectionReport } from "./xsection-report";
import type { XSectionDecisionRow, XSectionHypothesis } from "./xsection-recorder";
import type { XSectionOutcomeRow } from "./xsection-store";

const ym = (i: number) => {
  const y = 2027 + Math.floor(i / 12);
  return `${y}-${String((i % 12) + 1).padStart(2, "0")}`;
};
const BLOBS = { a: "h1" };

function dec(h: XSectionHypothesis, i: number, o: Partial<XSectionDecisionRow> = {}): XSectionDecisionRow {
  const T = o.decisionDate ?? `${ym(i)}-28`;
  return {
    hypothesis: h, decisionDate: T, recordedAt: `${T}T10:00:00.000Z`, lastInputBarDate: T,
    inputBarCount: 1, nElig: 40, k: 8, eligibleHash: "x", ranked: [], selected: [],
    indexClose: null, sma200: null, state: null, hAAvailable: null,
    moduleBlobHashes: BLOBS, entryHash: `${h}-${T}-${o.recordedAt ?? ""}-${JSON.stringify(o.moduleBlobHashes ?? "")}`,
    ...o,
  };
}
function out(d: XSectionDecisionRow, excess: number, R_VNI = 0.01): XSectionOutcomeRow {
  return {
    decisionEntryHash: d.entryHash, hypothesis: d.hypothesis, decisionDate: d.decisionDate,
    e: "e", x: "x", symbols: [], exclusions: [], cost: 0, R: R_VNI + excess, R_VNI, R_EW: R_VNI,
    excess, excessEW: excess, driftWeights: {}, driftWeightsEW: {}, hAState: d.hypothesis === "H-A" ? (d.state ?? "OFF") : null, outcomeRecordedAt: "", entryHash: `o-${d.entryHash}`,
  };
}
// Index sessions: the 28th and 1st of every month, so a "-28" row is FINAL and a "-27" row is not.
const indexDates = Array.from({ length: 130 }, (_, i) => [`${ym(i)}-01`, `${ym(i)}-28`]).flat().sort();

/** n months of H-B1 with mean excess m and alternating +-1% noise. */
function series(n: number, m: number, h: XSectionHypothesis = "H-B1") {
  const decisions: XSectionDecisionRow[] = [];
  const outcomes: XSectionOutcomeRow[] = [];
  for (let i = 0; i < n; i++) {
    const d = dec(h, i);
    decisions.push(d);
    outcomes.push(out(d, m + (i % 2 ? 0.01 : -0.01), 0.01));
  }
  return { decisions, outcomes };
}
const run = (s: { decisions: XSectionDecisionRow[]; outcomes: XSectionOutcomeRow[] }, cands: XSectionHypothesis[]) =>
  formatXsectionReport(buildXsectionReport({ ...s, indexDates, candidates: cands }));

describe("xsection forward report", () => {
  it("prints no inferential number before a look", () => {
    const s = series(11, -0.05);
    const text = run(s, ["H-B1"]);
    expect(text).toContain("11/12 counted months");
    expect(text).toContain("cumulative excess vs VN-Index");
    expect(text).not.toMatch(/SE|FUTILITY|STOP|CONTINUE|mean|CI|p-value|s \d/);
    const rep = buildXsectionReport({ ...s, indexDates, candidates: ["H-B1"] });
    expect(rep[0]!.hypotheses.every((h) => h.futility === null && h.haFinal === null)).toBe(true);
  });

  it("applies the futility rule on both sides of the boundary at 12 months", () => {
    // sd (n-1) of +-1% noise over 12 points ~ 1.044%; bound = m + 1.645*sd*sqrt(0.1) ~ m + 0.543%
    const stop = run(series(12, -0.0056), ["H-B1"]);
    expect(stop).toContain("FUTILITY LOOK 12");
    expect(stop).toMatch(/\n\s+STOP/);
    const keep = run(series(12, -0.0050), ["H-B1"]);
    expect(keep).toMatch(/\n\s+CONTINUE/);
    expect(keep).not.toMatch(/\n\s+STOP/);
  });

  it("does not run a look for non-candidates, nor for N between looks", () => {
    expect(run(series(12, -0.05), [])).not.toContain("FUTILITY");
    expect(run(series(13, -0.05), ["H-B1"])).not.toContain("FUTILITY");
    expect(run(series(24, -0.05), ["H-B1"])).toContain("FUTILITY LOOK 24");
  });

  it("does not count non-final or late candidates", () => {
    const s = series(11, -0.05);
    const nonFinal = dec("H-B1", 20, { decisionDate: `${ym(20)}-27` });
    const late = dec("H-B1", 21, { recordedAt: `${ym(21)}-28T20:00:00.000Z`, decisionDate: `${ym(21)}-28` });
    // late: recorded after 09:00 ICT on e? e is next month 01, so make it truly late
    const reallyLate = dec("H-B1", 22, { recordedAt: `${ym(23)}-01T05:00:00.000Z` });
    const smallUniverse = dec("H-B1", 23, { nElig: 29 });
    const decisions = [...s.decisions, nonFinal, late, reallyLate, smallUniverse];
    const outcomes = [...s.outcomes, out(nonFinal, 0.5), out(late, 0.01), out(reallyLate, 0.5), out(smallUniverse, 0.5)];
    const rep = buildXsectionReport({ decisions, outcomes, indexDates, candidates: ["H-B1"] });
    const b1 = rep[0]!.hypotheses.find((h) => h.hypothesis === "H-B1")!;
    // `late` (recorded 20:00Z on the 28th, before e) is legitimately counted: 11 + 1
    expect(b1.counted).toBe(12);
    expect(b1.futility).not.toBeNull();
  });

  it("reports cohorts separately and restarts the count", () => {
    const a = series(12, -0.05);
    const bDecisions = Array.from({ length: 3 }, (_, i) => dec("H-B1", 12 + i, { moduleBlobHashes: { a: "h2" } }));
    const bOut = bDecisions.map((d) => out(d, 0.01));
    const rep = buildXsectionReport({
      decisions: [...a.decisions, ...bDecisions], outcomes: [...a.outcomes, ...bOut], indexDates, candidates: ["H-B1"],
    });
    expect(rep).toHaveLength(2);
    expect(rep[0]!.hypotheses.find((h) => h.hypothesis === "H-B1")!.counted).toBe(12);
    expect(rep[1]!.hypotheses.find((h) => h.hypothesis === "H-B1")!.counted).toBe(3);
    const text = formatXsectionReport(rep);
    expect(text).toContain("Cohort 0");
    expect(text).toContain("Cohort 1");
    expect(text.match(/FUTILITY LOOK/g)).toHaveLength(1);
  });

  it("H-A is descriptive only, with the two thresholds at 120 months", () => {
    const decisions: XSectionDecisionRow[] = [];
    const outcomes: XSectionOutcomeRow[] = [];
    for (let i = 0; i < 120; i++) {
      const d = dec("H-A", i);
      decisions.push(d);
      const vni = i % 10 === 5 ? -0.08 : 0.01;
      const o = out(d, 0, vni);
      o.R = i % 10 === 5 ? 0 : vni; // dodges every drawdown month
      o.excess = o.R - vni;
      outcomes.push(o);
    }
    const early = run({ decisions: decisions.slice(0, 24), outcomes: outcomes.slice(0, 24) }, ["H-B1"]);
    expect(early).not.toContain("FUTILITY");
    expect(early).toContain("/120 counted months");
    const text = run({ decisions, outcomes }, []);
    expect(text).toMatch(/CONSISTENT WITH PRIOR|NOT CONSISTENT/);
    expect(text).toContain("CONSISTENT WITH PRIOR");
    expect(text).not.toContain("FUTILITY");
  });
});
