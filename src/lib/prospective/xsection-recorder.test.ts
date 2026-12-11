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
  isLate,
  isMonthEndDecisionSession,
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

describe("month-end decision session", () => {
  it("accepts the last weekday, and a day before a known holiday tail", () => {
    expect(isMonthEndDecisionSession("2026-11-30")).toBe(true);
    expect(isMonthEndDecisionSession("2026-12-31")).toBe(true);
    expect(isMonthEndDecisionSession("2026-04-29")).toBe(true); // 30 Apr is a fixed holiday
    expect(isMonthEndDecisionSession("2026-05-29")).toBe(true); // Fri; weekend follows
  });
  it("rejects mid-month and non-session days", () => {
    expect(isMonthEndDecisionSession("2026-11-27")).toBe(false); // Mon 30th still ahead
    expect(isMonthEndDecisionSession("2026-12-15")).toBe(false);
    expect(isMonthEndDecisionSession("2026-12-26")).toBe(false); // Saturday
  });
  it("decideAction is a no-op (not a refusal) off month end", () => {
    expect(decideAction({ session: "2026-12-15", maxBarDateInDb: "2026-12-15", lastInputBarDate: "2026-12-15" }))
      .toEqual({ action: "NOOP", reason: "NOT_MONTH_END_SESSION" });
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

describe("LATE marking against 09:00 Asia/Ho_Chi_Minh", () => {
  it("evening of T is on time", () => expect(isLate(EVENING, T)).toBe(false));
  it("08:59 ICT next morning (01:59Z) is on time, 09:00 ICT (02:00Z) is late", () => {
    expect(isLate("2026-12-01T01:59:59.000Z", T)).toBe(false);
    expect(isLate("2026-12-01T02:00:00.000Z", T)).toBe(true);
  });
  it("a late row is marked late and never counted", () => {
    const late = rows({ recordedAt: "2026-12-01T03:00:00.000Z" });
    expect(late.every((r) => r.late)).toBe(true);
    expect(countedByCohort(late).size).toBe(0);
    expect(rows().every((r) => !r.late)).toBe(true);
  });
  it("a month with nElig < 30 is recorded but not counted for H-B", () => {
    const m = countedByCohort(rows({ nElig: 12 }));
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
    const c = countedByCohort(all);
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
      e: "2026-12-01", x: "2027-01-04", prevDrift: null,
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
