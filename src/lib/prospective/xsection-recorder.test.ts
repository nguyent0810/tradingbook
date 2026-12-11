import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { XSectionRankingResult } from "../research/xsection-ranking";
import {
  assignCohorts,
  buildDecisionRows,
  countedByCohort,
  decideAction,
  isCandidateSession,
  isLateForE,
  resolveCandidate,
  verifyRowHash,
} from "./xsection-recorder";
import { deriveExecutionSessions, portfolioOutcome } from "./xsection-outcomes";
import {
  appendXDecisions,
  appendXOutcomes,
  buildXOutcomeRow,
  readXDecisions,
  xsDecisionsPath,
  xsOutcomesPath,
} from "./xsection-store";

const T = "2026-11-30"; // Monday, last weekday of November
const BLOBS = { "a.ts": "aaa", "b.ts": "bbb" };

function ranking(over: Partial<XSectionRankingResult> = {}, date = T): XSectionRankingResult {
  const tickers = Array.from({ length: 35 }, (_, i) => `T${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`);
  const ranked = tickers.map((t, i) => ({ ticker: t, score: 1 - i / 100, rank: i + 1 }));
  return {
    decisionDate: date,
    hA: { state: "ON", close: 1200, sma200: 1100, available: true },
    nElig: 35,
    k: 7,
    counts: true,
    eligible: [...tickers].sort(),
    hB1: { ranked, selected: ranked.slice(0, 7) },
    hB2: { ranked, selected: ranked.slice(0, 7) },
    exclusions: [],
    ...over,
  };
}
const EVENING = "2026-11-30T10:00:00.000Z"; // 17:00 ICT on T

function rows(over: { recordedAt?: string; blobs?: Record<string, string>; date?: string; nElig?: number } = {}) {
  const date = over.date ?? T;
  return buildDecisionRows({
    ranking: ranking(over.nElig === undefined ? {} : { nElig: over.nElig, counts: over.nElig >= 30 }, date),
    recordedAt: over.recordedAt ?? EVENING,
    lastInputBarDate: date,
    inputBarCount: 1234,
    moduleBlobHashes: over.blobs ?? BLOBS,
  });
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "xs-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });


describe("candidate window (no holiday calendar)", () => {
  it("is the last 7 calendar days of the month", () => {
    expect(isCandidateSession("2026-11-23")).toBe(false);
    expect(isCandidateSession("2026-11-24")).toBe(true);
    expect(isCandidateSession("2026-11-30")).toBe(true);
    expect(isCandidateSession("2026-02-21")).toBe(false);
    expect(isCandidateSession("2026-02-22")).toBe(true);
    expect(isCandidateSession("2026-12-15")).toBe(false);
  });
  it("decideAction is a no-op (not a refusal) outside the window", () => {
    expect(decideAction({ session: "2026-12-15", maxBarDateInDb: "2026-12-15", lastInputBarDate: "2026-12-15" }))
      .toEqual({ action: "NOOP", reason: "NOT_CANDIDATE_SESSION" });
  });
});

describe("stale and late input refusal", () => {
  it("refuses when the last index bar is not T", () => {
    const r = decideAction({ session: T, maxBarDateInDb: T, lastInputBarDate: "2026-11-27" });
    expect(r).toMatchObject({ action: "REFUSE", refusal: "STALE_INPUT_BARS" });
  });
  it("refuses when bars after T already exist", () => {
    const r = decideAction({ session: T, maxBarDateInDb: "2026-12-01", lastInputBarDate: T });
    expect(r).toMatchObject({ action: "REFUSE", refusal: "OUTCOME_DATA_ALREADY_EXISTS" });
  });
  it("records when settled and nothing later exists", () => {
    expect(decideAction({ session: T, maxBarDateInDb: T, lastInputBarDate: T })).toEqual({ action: "RECORD" });
  });
});

describe("ex-post resolution of the month's decision", () => {
  const cand = (date: string, hhZ = "10") => rows({ date, recordedAt: `${date}T${hhZ}:00:00.000Z` });
  // Tet-style tail: sessions Jan 26, 27, 28 then closed until Mon Feb 2; no holiday list anywhere.
  const tetIndex = ["2026-01-23", "2026-01-26", "2026-01-27", "2026-01-28", "2026-02-02", "2026-02-03"];

  it("the candidate whose next session is in a new month is final; earlier ones are not", () => {
    const [d26, d27, d28] = ["2026-01-26", "2026-01-27", "2026-01-28"].map((d) => cand(d)[1]!);
    expect(resolveCandidate(d26, tetIndex)).toMatchObject({ status: "NOT_FINAL", e: "2026-01-27" });
    expect(resolveCandidate(d27, tetIndex)).toMatchObject({ status: "NOT_FINAL" });
    expect(resolveCandidate(d28, tetIndex)).toEqual({ status: "FINAL", e: "2026-02-02", late: false });
  });
  it("only final candidates are counted", () => {
    const all = [...cand("2026-01-26"), ...cand("2026-01-27"), ...cand("2026-01-28")];
    const c = countedByCohort(all, tetIndex);
    expect(c.get("0:H-A")).toBe(1);
    expect(c.get("0:H-B1")).toBe(1);
    expect(c.get("0:H-B2")).toBe(1);
  });
  it("is PENDING until the next session exists", () => {
    expect(resolveCandidate(cand("2026-01-28")[0]!, ["2026-01-28"])).toEqual({ status: "PENDING" });
  });
  it("a month whose true last session was never recorded is missed, not backfilled", () => {
    // Recorder ran on Jan 26 and 27 only; the Jan 28 run failed.
    const all = [...cand("2026-01-26"), ...cand("2026-01-27")];
    expect(countedByCohort(all, tetIndex).size).toBe(0);
  });
  it("LATE is judged against the actual e: 09:00 ICT on e is 02:00Z", () => {
    expect(isLateForE("2026-02-02T01:59:59.000Z", "2026-02-02")).toBe(false);
    expect(isLateForE("2026-02-02T02:00:00.000Z", "2026-02-02")).toBe(true);
    // Recorded on the evening of the final candidate, long before e after the holiday: on time.
    expect(resolveCandidate(cand("2026-01-28")[0]!, tetIndex)).toMatchObject({ late: false });
    // Recorded the morning after e opened: late and never counted.
    const lateRows = rows({ date: "2026-01-28", recordedAt: "2026-02-02T03:00:00.000Z" });
    expect(resolveCandidate(lateRows[0]!, tetIndex)).toMatchObject({ status: "FINAL", late: true });
    expect(countedByCohort(lateRows, tetIndex).size).toBe(0);
  });
  it("a month with nElig < 30 is recorded but not counted for H-B", () => {
    const m = countedByCohort(rows({ nElig: 12 }), ["2026-11-30", "2026-12-01"]);
    expect(m.get("0:H-A")).toBe(1);
    expect(m.has("0:H-B1")).toBe(false);
  });
});

describe("entryHash", () => {
  it("is stable for identical inputs and sensitive to every field", () => {
    const a = rows(), b = rows();
    expect(a.map((r) => r.entryHash)).toEqual(b.map((r) => r.entryHash));
    expect(a.every((r) => verifyRowHash(r as never))).toBe(true);
    expect(new Set(a.map((r) => r.entryHash)).size).toBe(3);
    const c = rows({ blobs: { ...BLOBS, "b.ts": "ccc" } });
    expect(c[1]!.entryHash).not.toBe(a[1]!.entryHash);
    expect(verifyRowHash({ ...a[1]!, nElig: 99 } as never)).toBe(false);
  });
  it("carries the spec fields", () => {
    const h = rows()[0]!;
    expect(Object.keys(h)).toEqual(expect.arrayContaining([
      "hypothesis", "decisionDate", "recordedAt", "lastInputBarDate", "inputBarCount", "nElig", "k",
      "eligibleHash", "ranked", "selected", "indexClose", "sma200", "state", "moduleBlobHashes", "entryHash",
    ]));
    expect(h).toMatchObject({ hypothesis: "H-A", state: "ON", indexClose: 1200, sma200: 1100 });
  });
});

describe("store: idempotent and append-only", () => {
  it("never writes the same hypothesis+T twice", () => {
    expect(appendXDecisions(rows(), dir)).toMatchObject({ ok: true, written: 3, skippedDuplicates: 0 });
    const once = readFileSync(xsDecisionsPath(dir), "utf-8");
    expect(appendXDecisions(rows({ recordedAt: "2026-11-30T11:00:00.000Z" }), dir))
      .toMatchObject({ ok: true, written: 0, skippedDuplicates: 3 });
    expect(readFileSync(xsDecisionsPath(dir), "utf-8")).toBe(once);
  });
  it("leaves existing lines byte-for-byte untouched when appending a new month", () => {
    appendXDecisions(rows(), dir);
    const before = readFileSync(xsDecisionsPath(dir), "utf-8");
    appendXDecisions(rows({ date: "2026-12-31", recordedAt: "2026-12-31T10:00:00.000Z" }), dir);
    const after = readFileSync(xsDecisionsPath(dir), "utf-8");
    expect(after.startsWith(before)).toBe(true);
    expect(after.split("\n").filter(Boolean)).toHaveLength(6);
  });
  it("refuses to append onto a tampered or truncated file", () => {
    appendXDecisions(rows(), dir);
    const tampered = readFileSync(xsDecisionsPath(dir), "utf-8").replace('"nElig":35', '"nElig":36');
    writeFileSync(xsDecisionsPath(dir), tampered);
    expect(appendXDecisions(rows({ date: "2026-12-31" }), dir)).toMatchObject({ ok: false, refusal: "EXISTING_ROW_HASH_MISMATCH" });
    writeFileSync(xsDecisionsPath(dir), "");
    appendFileSync(xsDecisionsPath(dir), '{"partial":');
    expect(appendXDecisions(rows(), dir)).toMatchObject({ ok: false, refusal: "TRAILING_PARTIAL_LINE" });
  });
});

describe("module hash change restarts the count", () => {
  it("opens a new cohort and counts from zero there", () => {
    const m1 = rows();
    const m2 = rows({ date: "2026-12-31", recordedAt: "2026-12-31T10:00:00.000Z" });
    const m3 = rows({ date: "2027-01-29", recordedAt: "2027-01-29T10:00:00.000Z", blobs: { ...BLOBS, "a.ts": "zzz" } });
    const all = [...m1, ...m2, ...m3];
    expect(assignCohorts(all)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1]);
    const c = countedByCohort(all, ["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-04", "2027-01-29", "2027-02-01"]);
    expect(c.get("0:H-B1")).toBe(2);
    expect(c.get("1:H-B1")).toBe(1);
  });
  it("is still written (never dropped), so the change is visible", () => {
    appendXDecisions(rows(), dir);
    appendXDecisions(rows({ date: "2026-12-31", blobs: { ...BLOBS, "a.ts": "zzz" } }), dir);
    expect(readXDecisions(dir)).toHaveLength(6);
  });
});

describe("outcomes", () => {
  const bar = (date: string, open: number, close = open) => ({ date, open, close });
  it("derives e and x from index dates; unsettled until next month's first session", () => {
    expect(deriveExecutionSessions(["2026-11-30", "2026-12-01", "2026-12-15"], T)).toBeNull();
    expect(deriveExecutionSessions(["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-04"], T))
      .toEqual({ e: "2026-12-01", x: "2027-01-04" });
  });
  it("charges full entry cost, handles stopped, excluded and not-entered", () => {
    const p = portfolioOutcome({
      tickers: ["AAA", "BBB", "CCC", "DDD"],
      barsByTicker: {
        AAA: [bar("2026-11-30", 10), bar("2026-12-01", 10), bar("2027-01-04", 11)],
        BBB: [bar("2026-11-30", 10), bar("2026-12-01", 10), bar("2026-12-10", 10.5)], // no bar on x
        CCC: [bar("2026-11-30", 10), bar("2026-12-01", 10, 10), bar("2026-12-02", 10, 12)], // +20% -> excluded
        DDD: [bar("2026-11-30", 10)], // no bar on e
      },
      T: "2026-11-30", e: "2026-12-01", x: "2027-01-04", prevDrift: null,
    });
    expect(p.symbols.map((s) => s.exit)).toEqual(["held", "stopped_trading", "excluded_gap", "not_entered"]);
    // E = AAA, BBB, DDD -> 1/3 each; gross = (0.1 + 0.05 + 0) / 3
    expect(p.gross).toBeCloseTo(0.15 / 3, 12);
    expect(p.cost).toBeCloseTo(0.002 * (1 / 3 + 1 / 3), 12); // DDD not entered: no cost
  });
  it("writes an outcome referencing the decision, once, without touching decisions", () => {
    appendXDecisions(rows(), dir);
    const before = readFileSync(xsDecisionsPath(dir), "utf-8");
    const d = readXDecisions(dir).find((r) => r.hypothesis === "H-B1")!;
    const barsByTicker = Object.fromEntries(
      d.ranked.map((r) => [r.ticker, [bar("2026-11-30", 10), bar("2026-12-01", 10), bar("2027-01-04", 10.5)]])
    );
    const out = buildXOutcomeRow({
      decision: d, e: "2026-12-01", x: "2027-01-04", barsByTicker,
      indexBars: [bar("2026-12-01", 1000), bar("2027-01-04", 1020)],
      prevOutcome: null, outcomeRecordedAt: "2027-01-05T00:00:00.000Z",
    })!;
    expect(out.R_VNI).toBeCloseTo(0.02, 12);
    expect(out.excess).toBeCloseTo(out.R - 0.02, 12);
    expect(appendXOutcomes([out], dir)).toMatchObject({ ok: true, written: 1 });
    expect(appendXOutcomes([out], dir)).toMatchObject({ ok: true, written: 0, skippedDuplicates: 1 });
    expect(appendXOutcomes([{ ...out, decisionEntryHash: "nope" }], dir)).toMatchObject({ ok: false, refusal: "NO_DECISION_FOR_OUTCOME" });
    expect(readFileSync(xsDecisionsPath(dir), "utf-8")).toBe(before);
    expect(readFileSync(xsOutcomesPath(dir), "utf-8").split("\n").filter(Boolean)).toHaveLength(1);
  });
});

describe("recorded hypotheses after #26", () => {
  it("records only H-A: H-B1 and H-B2 closed as DATA NO-GO (XSECTION-RESULTS.md)", async () => {
    const { RECORDED_XSECTION_HYPOTHESES } = await import("./xsection-recorder");
    expect([...RECORDED_XSECTION_HYPOTHESES]).toEqual(["H-A"]);
  });
});
