/**
 * Monthly xsection recorder - PURE decision logic (XSECTION-PREREGISTRATION.md §10).
 *
 * No database, clock, filesystem or git here: the caller injects every input.
 *
 * Ambiguity decisions
 *  - "Last session of the month" cannot be read from data on the day: the next session is
 *    not known. Rule used: T qualifies iff every later WEEKDAY of T's calendar month is a
 *    known non-session day (`KNOWN_FIXED_HOLIDAYS`, plus caller-supplied dates). The
 *    recorder runs the evening of T (after the import, before the next 09:00 ICT open,
 *    enforced by the workflow's wall-clock step), so no later-morning recording is
 *    needed. Costs: a month whose tail is closed for a holiday this list does not know
 *    (Tet, bridging days) is MISSED, never backfilled. The reverse error (a listed day
 *    that actually traded) records a T that is not a month end; the outcome step checks
 *    month(e) != month(T) and never scores such a row.
 *  - e is unknown at recording time, so the 09:00 ICT deadline is taken against the
 *    earliest day e could be: the first weekday after T that is not a known non-session
 *    day. Recording on the evening of T always precedes it.
 *  - inputBarCount = stock bars + index bars handed to the ranking (all dated <= T).
 *  - Every hypothesis gets its own row. H-A rows carry empty ranked/selected; H-B rows
 *    carry `hA: null`-style nulls for the H-A fields (indexClose/sma200/state = null).
 *  - `late` is an added boolean (the spec says a late row is marked LATE).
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

/** Fixed-date national holidays (MM-DD). Lunar holidays are NOT listed: see header. */
export const KNOWN_FIXED_HOLIDAYS: readonly string[] = ["01-01", "04-30", "05-01", "09-02"];

const DAY_MS = 86_400_000;
const ICT_OFFSET_MS = 7 * 3_600_000;

const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
const isWeekday = (iso: string): boolean => {
  const d = new Date(`${iso}T00:00:00.000Z`).getUTCDay();
  return d >= 1 && d <= 5;
};

function isNonSession(iso: string, extra: ReadonlySet<string>): boolean {
  return !isWeekday(iso) || KNOWN_FIXED_HOLIDAYS.includes(iso.slice(5)) || extra.has(iso);
}

/** Month-end decision session, by the rule in the header. */
export function isMonthEndDecisionSession(
  T: string,
  nonSessionDates: readonly string[] = []
): boolean {
  const extra = new Set(nonSessionDates);
  if (isNonSession(T, extra)) return false;
  for (let d = addDays(T, 1); d.slice(0, 7) === T.slice(0, 7); d = addDays(d, 1)) {
    if (!isNonSession(d, extra)) return false;
  }
  return true;
}

/** Earliest day e could be: first possible session after T. */
export function earliestExecutionDay(T: string, nonSessionDates: readonly string[] = []): string {
  const extra = new Set(nonSessionDates);
  let d = addDays(T, 1);
  while (isNonSession(d, extra)) d = addDays(d, 1);
  return d;
}

/** True when recordedAt is at or after 09:00 Asia/Ho_Chi_Minh on the earliest possible e. */
export function isLate(
  recordedAtIso: string,
  T: string,
  nonSessionDates: readonly string[] = []
): boolean {
  const open = Date.parse(`${earliestExecutionDay(T, nonSessionDates)}T09:00:00.000Z`) - ICT_OFFSET_MS;
  return Date.parse(recordedAtIso) >= open;
}

export type XSectionAction =
  | { action: "RECORD" }
  | { action: "NOOP"; reason: "NOT_MONTH_END_SESSION" }
  | { action: "REFUSE"; refusal: Extract<GuardResult, { ok: false }>["refusal"]; detail: string };

/** Month-end check first (a no-op is not a failure), then the shared stale/late guard. */
export function decideAction(params: {
  session: string;
  maxBarDateInDb: string | null;
  lastInputBarDate: string | null;
  nonSessionDates?: readonly string[];
}): XSectionAction {
  if (!isMonthEndDecisionSession(params.session, params.nonSessionDates)) {
    return { action: "NOOP", reason: "NOT_MONTH_END_SESSION" };
  }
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
  late: boolean;
  entryHash: string;
};

export function buildDecisionRows(params: {
  ranking: XSectionRankingResult;
  recordedAt: string;
  lastInputBarDate: string;
  inputBarCount: number;
  moduleBlobHashes: ModuleBlobHashes;
  nonSessionDates?: readonly string[];
}): XSectionDecisionRow[] {
  const r = params.ranking;
  const late = isLate(params.recordedAt, r.decisionDate, params.nonSessionDates);
  const common = {
    decisionDate: r.decisionDate,
    recordedAt: params.recordedAt,
    lastInputBarDate: params.lastInputBarDate,
    inputBarCount: params.inputBarCount,
    nElig: r.nElig,
    k: r.k,
    eligibleHash: eligibleHashOf(r.eligible),
    moduleBlobHashes: { ...params.moduleBlobHashes },
    late,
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

/** Counted months per (cohort, hypothesis) per §10: not LATE, and N_elig >= 30 for H-B. */
export function countedByCohort(
  rows: readonly XSectionDecisionRow[]
): Map<string, number> {
  const cohorts = assignCohorts(rows);
  const m = new Map<string, number>();
  rows.forEach((r, i) => {
    if (r.late) return;
    if (r.hypothesis !== "H-A" && r.nElig < XSECTION_MIN_ELIGIBLE) return;
    const key = `${cohorts[i]}:${r.hypothesis}`;
    m.set(key, (m.get(key) ?? 0) + 1);
  });
  return m;
}
