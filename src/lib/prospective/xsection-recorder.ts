/**
 * Monthly xsection recorder - PURE decision logic (XSECTION-PREREGISTRATION.md §10).
 *
 * No database, clock, filesystem or git here: the caller injects every input.
 *
 * Ambiguity decisions
 *  - "Last session of the month" cannot be read from data on the day, and no holiday
 *    calendar is used. Instead a CANDIDATE row is recorded on every session whose date is
 *    within the last 7 calendar days of its month (evening run). Which candidate is THE
 *    month's decision is resolved ex post from the calendar alone: the candidate whose
 *    next VN-Index session falls in a later month (`resolveCandidate`). That needs the
 *    next session's date only, never a return, so there is no outcome look-ahead.
 *    Non-final candidates are never counted and never get outcome rows. A month with no
 *    final candidate (e.g. the recorder failed on the true last session) is missed and
 *    never backfilled.
 *  - LATE is judged against the actual e: recordedAt must precede 09:00 Asia/Ho_Chi_Minh
 *    on e. It is therefore NOT stored on the row (e is unknown when the row is written);
 *    it is derived at resolution time from the immutable `recordedAt`.
 *  - inputBarCount = stock bars + index bars handed to the ranking (all dated <= T).
 *  - Every hypothesis gets its own row. H-A rows carry empty ranked/selected; H-B rows
 *    carry null H-A fields (`hAAvailable` is an added field).
 *  - Cohort: rows are in file order; a row whose moduleBlobHashes differ from the current
 *    cohort's starts a new cohort and the count restarts at zero.
 */
import { createHash } from "node:crypto";
import { guardSession, type GuardResult } from "./recorder";
import { hashEntry } from "./registry-schema";
import {
  XSECTION_MIN_ELIGIBLE,
  type XSectionRankingResult,
  type XSectionRankRow,
} from "../research/xsection-ranking";

export const XSECTION_REGISTRY_SUBDIR = "xsection";
export const XSECTION_MODULE_PATHS = [
  "src/lib/research/xsection-ranking.ts",
  "src/lib/scanner/tradability-constants.ts",
] as const;
export type XSectionHypothesis = "H-A" | "H-B1" | "H-B2";
export const XSECTION_HYPOTHESES: readonly XSectionHypothesis[] = ["H-A", "H-B1", "H-B2"];
/**
 * Hypotheses still recorded prospectively. Preregistration §10: after the historical result,
 * recording continues only for H-A and for H-B hypotheses with a CANDIDATE verdict.
 * XSECTION-RESULTS.md (#26): H-B1 and H-B2 are DATA NO-GO, so only H-A remains.
 */
export const RECORDED_XSECTION_HYPOTHESES: readonly XSectionHypothesis[] = ["H-A"];

/** Candidate window: sessions within the last this-many calendar days of their month. */
export const CANDIDATE_WINDOW_DAYS = 7;

const ICT_OFFSET_MS = 7 * 3_600_000;

/** True iff `date` lies within the last 7 calendar days of its month. */
export function isCandidateSession(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d > daysInMonth - CANDIDATE_WINDOW_DAYS;
}

/** True when recordedAt is at or after 09:00 Asia/Ho_Chi_Minh on e. */
export function isLateForE(recordedAtIso: string, e: string): boolean {
  return Date.parse(recordedAtIso) >= Date.parse(`${e}T09:00:00.000Z`) - ICT_OFFSET_MS;
}

export type CandidateResolution =
  | { status: "PENDING" } // next session not in the index yet
  | { status: "NOT_FINAL"; e: string }
  | { status: "FINAL"; e: string; late: boolean };

/** Ex-post, calendar-only resolution of a candidate row. */
export function resolveCandidate(
  row: Pick<XSectionDecisionRow, "decisionDate" | "recordedAt">,
  indexDates: readonly string[]
): CandidateResolution {
  let e: string | null = null;
  for (const d of indexDates) if (d > row.decisionDate && (e === null || d < e)) e = d;
  if (e === null) return { status: "PENDING" };
  if (e.slice(0, 7) === row.decisionDate.slice(0, 7)) return { status: "NOT_FINAL", e };
  return { status: "FINAL", e, late: isLateForE(row.recordedAt, e) };
}

export type XSectionAction =
  | { action: "RECORD" }
  | { action: "NOOP"; reason: "NOT_CANDIDATE_SESSION" }
  | { action: "REFUSE"; refusal: Extract<GuardResult, { ok: false }>["refusal"]; detail: string };

/** Window check first (a no-op is not a failure), then the shared stale/late guard. */
export function decideAction(params: {
  session: string;
  maxBarDateInDb: string | null;
  lastInputBarDate: string | null;
}): XSectionAction {
  if (!isCandidateSession(params.session)) return { action: "NOOP", reason: "NOT_CANDIDATE_SESSION" };
  const g = guardSession({
    session: params.session,
    maxBarDateInDb: params.maxBarDateInDb,
    lastInputBarDate: params.lastInputBarDate,
  });
  return g.ok ? { action: "RECORD" } : { action: "REFUSE", refusal: g.refusal, detail: g.detail };
}


export function eligibleHashOf(tickers: readonly string[]): string {
  const sorted = [...tickers].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

export type ModuleBlobHashes = Readonly<Record<string, string>>;

export type XSectionDecisionRow = {
  hypothesis: XSectionHypothesis;
  decisionDate: string;
  recordedAt: string;
  lastInputBarDate: string;
  inputBarCount: number;
  nElig: number;
  k: number;
  eligibleHash: string;
  ranked: XSectionRankRow[];
  selected: XSectionRankRow[];
  indexClose: number | null;
  sma200: number | null;
  state: "ON" | "OFF" | null;
  /** false when H-A fell back to OFF for lack of index data. null for H-B rows. */
  hAAvailable: boolean | null;
  moduleBlobHashes: ModuleBlobHashes;
  entryHash: string;
};

export function buildDecisionRows(params: {
  ranking: XSectionRankingResult;
  recordedAt: string;
  lastInputBarDate: string;
  inputBarCount: number;
  moduleBlobHashes: ModuleBlobHashes;
}): XSectionDecisionRow[] {
  const r = params.ranking;
  const common = {
    decisionDate: r.decisionDate,
    recordedAt: params.recordedAt,
    lastInputBarDate: params.lastInputBarDate,
    inputBarCount: params.inputBarCount,
    nElig: r.nElig,
    k: r.k,
    eligibleHash: eligibleHashOf(r.eligible),
    moduleBlobHashes: { ...params.moduleBlobHashes },
  };
  const seal = (body: Omit<XSectionDecisionRow, "entryHash">): XSectionDecisionRow => ({
    ...body,
    entryHash: hashEntry(body as unknown as Record<string, unknown>),
  });
  const hb = (hypothesis: "H-B1" | "H-B2", h: XSectionRankingResult["hB1"]) =>
    seal({
      hypothesis,
      ...common,
      ranked: h.ranked,
      selected: h.selected,
      indexClose: null,
      sma200: null,
      state: null,
      hAAvailable: null,
    });
  return [
    seal({
      hypothesis: "H-A",
      ...common,
      ranked: [],
      selected: [],
      indexClose: r.hA.close,
      sma200: r.hA.sma200,
      state: r.hA.state,
      hAAvailable: r.hA.available,
    }),
    hb("H-B1", r.hB1),
    hb("H-B2", r.hB2),
  ];
}

/** Recompute a stored row's hash; false means the line was altered. */
export function verifyRowHash(row: { entryHash: string } & Record<string, unknown>): boolean {
  const { entryHash, ...body } = row;
  return hashEntry(body) === entryHash;
}

const blobKey = (b: ModuleBlobHashes): string =>
  JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));

/**
 * Cohort index per row in file order (0-based). A row whose blob hashes differ from the
 * current cohort's opens a new cohort; the count restarts there.
 */
export function assignCohorts(rows: readonly Pick<XSectionDecisionRow, "moduleBlobHashes">[]): number[] {
  const out: number[] = [];
  let cohort = -1;
  let key: string | null = null;
  for (const r of rows) {
    const k = blobKey(r.moduleBlobHashes);
    if (k !== key) {
      cohort += 1;
      key = k;
    }
    out.push(cohort);
  }
  return out;
}

/**
 * Counted months per (cohort, hypothesis) per §10: the FINAL candidate of its month,
 * recorded before 09:00 ICT on the actual e, with N_elig >= 30 for H-B.
 */
export function countedByCohort(
  rows: readonly XSectionDecisionRow[],
  indexDates: readonly string[]
): Map<string, number> {
  const cohorts = assignCohorts(rows);
  const m = new Map<string, number>();
  rows.forEach((r, i) => {
    const res = resolveCandidate(r, indexDates);
    if (res.status !== "FINAL" || res.late) return;
    if (r.hypothesis !== "H-A" && r.nElig < XSECTION_MIN_ELIGIBLE) return;
    const key = `${cohorts[i]}:${r.hypothesis}`;
    m.set(key, (m.get(key) ?? 0) + 1);
  });
  return m;
}
