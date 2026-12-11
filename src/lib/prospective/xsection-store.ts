/**
 * Append-only NDJSON store for the xsection record. Files live under `<dir>/xsection/`
 * where `<dir>` is the registry worktree root. Only `appendFileSync` ever touches a
 * data file; existing lines are never rewritten. Same lock convention as
 * registry-store.ts (`.registry.lock`, excluded by the branch's .gitignore).
 */
import {
  appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync,
} from "node:fs";
import { join } from "node:path";
import { hashEntry } from "./registry-schema";
import { haMonthReturn } from "../research/xsection-portfolio";
import {
  XSECTION_REGISTRY_SUBDIR,
  verifyRowHash,
  type XSectionDecisionRow,
  type XSectionHypothesis,
} from "./xsection-recorder";
import {
  indexReturn,
  portfolioOutcome,
  type ExitCase,
  type OutcomeBar,
  type SymbolOutcome,
} from "./xsection-outcomes";

export const xsDir = (dir: string) => join(dir, XSECTION_REGISTRY_SUBDIR);
export const xsDecisionsPath = (dir: string) => join(xsDir(dir), "decisions.ndjson");
export const xsOutcomesPath = (dir: string) => join(xsDir(dir), "outcomes.ndjson");

export type XSectionOutcomeRow = {
  /** The decision row this outcome belongs to. */
  decisionEntryHash: string;
  hypothesis: XSectionHypothesis;
  decisionDate: string;
  e: string;
  x: string;
  symbols: SymbolOutcome[];
  exclusions: string[];
  cost: number;
  R: number;
  R_VNI: number;
  R_EW: number;
  excess: number;
  excessEW: number;
  /** Drifted weights, needed to price next month's cost; not a decision-time field. */
  driftWeights: Record<string, number>;
  driftWeightsEW: Record<string, number>;
  /** H-A only: the state held this month (chains the switch cost). null for H-B. */
  hAState: "ON" | "OFF" | null;
  outcomeRecordedAt: string;
  entryHash: string;
};
export type { ExitCase };

export type StoreResult =
  | { ok: true; written: number; skippedDuplicates: number }
  | { ok: false; refusal: string; detail: string };

function readRows<T>(path: string): { rows: T[]; malformed: number[]; unterminated: boolean } {
  if (!existsSync(path)) return { rows: [], malformed: [], unterminated: false };
  const raw = readFileSync(path, "utf-8");
  const rows: T[] = [];
  const malformed: number[] = [];
  raw.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    try { rows.push(JSON.parse(line) as T); } catch { malformed.push(i + 1); }
  });
  return { rows, malformed, unterminated: raw.length > 0 && !raw.endsWith("\n") };
}

export const readXDecisions = (dir: string): XSectionDecisionRow[] =>
  readRows<XSectionDecisionRow>(xsDecisionsPath(dir)).rows;
export const readXOutcomes = (dir: string): XSectionOutcomeRow[] =>
  readRows<XSectionOutcomeRow>(xsOutcomesPath(dir)).rows;

function withLock(dir: string, fn: () => StoreResult): StoreResult {
  const lock = join(xsDir(dir), ".registry.lock");
  let fd: number;
  try {
    mkdirSync(xsDir(dir), { recursive: true });
    fd = openSync(lock, "wx");
  } catch {
    return { ok: false, refusal: "REGISTRY_LOCKED", detail: lock };
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); rmSync(lock, { force: true }); } catch { /* best effort */ }
  }
}

/** Refuse to append onto a damaged or tampered file (append-only means never repair). */
function checkExisting<T extends { entryHash: string }>(
  path: string
): { ok: true; rows: T[] } | { ok: false; refusal: string; detail: string } {
  const f = readRows<T>(path);
  if (f.unterminated) return { ok: false, refusal: "TRAILING_PARTIAL_LINE", detail: path };
  if (f.malformed.length) {
    return { ok: false, refusal: "MALFORMED_EXISTING_ROWS", detail: f.malformed.join(",") };
  }
  const bad = f.rows.findIndex((r) => !verifyRowHash(r as unknown as { entryHash: string } & Record<string, unknown>));
  if (bad >= 0) return { ok: false, refusal: "EXISTING_ROW_HASH_MISMATCH", detail: `row ${bad + 1}` };
  return { ok: true, rows: f.rows };
}

/**
 * Append decision rows. Idempotent: a (hypothesis, decisionDate) already present is
 * skipped, never replaced. All-or-nothing on the integrity checks.
 */
export function appendXDecisions(rows: readonly XSectionDecisionRow[], dir: string): StoreResult {
  return withLock(dir, () => {
    const path = xsDecisionsPath(dir);
    const ex = checkExisting<XSectionDecisionRow>(path);
    if (!ex.ok) return ex;
    const have = new Set(ex.rows.map((r) => `${r.hypothesis}|${r.decisionDate}`));
    const fresh = rows.filter((r) => !have.has(`${r.hypothesis}|${r.decisionDate}`));
    for (const r of fresh) {
      if (!verifyRowHash(r as unknown as { entryHash: string } & Record<string, unknown>)) {
        return { ok: false, refusal: "ROW_HASH_MISMATCH", detail: `${r.hypothesis} ${r.decisionDate}` };
      }
    }
    if (fresh.length) {
      mkdirSync(xsDir(dir), { recursive: true });
      appendFileSync(path, fresh.map((r) => `${JSON.stringify(r)}\n`).join(""), "utf-8");
    }
    return { ok: true, written: fresh.length, skippedDuplicates: rows.length - fresh.length };
  });
}

export function sealOutcome(body: Omit<XSectionOutcomeRow, "entryHash">): XSectionOutcomeRow {
  return { ...body, entryHash: hashEntry(body as unknown as Record<string, unknown>) };
}

/**
 * Pure: score one decision row against bars. `prevOutcome` is the same hypothesis's
 * outcome whose x equals this e (drift weights carry only across consecutive months).
 * H-A holds VN-Index when ON and cash otherwise; EW is the all-eligible portfolio.
 */
export function buildXOutcomeRow(params: {
  decision: XSectionDecisionRow;
  e: string;
  x: string;
  barsByTicker: Readonly<Record<string, readonly OutcomeBar[]>>;
  indexBars: readonly { date: string; open: number | null; close: number }[];
  prevOutcome: XSectionOutcomeRow | null;
  outcomeRecordedAt: string;
}): XSectionOutcomeRow | null {
  const d = params.decision;
  const rVni = indexReturn(params.indexBars, d.decisionDate, params.e, params.x);
  if (rVni === null) return null;
  const prev = params.prevOutcome && params.prevOutcome.x === params.e ? params.prevOutcome : null;
  const ew = portfolioOutcome({
    tickers: d.ranked.map((r) => r.ticker),
    T: d.decisionDate,
    barsByTicker: params.barsByTicker,
    e: params.e,
    x: params.x,
    prevDrift: prev ? prev.driftWeightsEW : null,
  });
  let R: number;
  let cost = 0;
  let symbols: SymbolOutcome[] = [];
  let drift: Record<string, number> = {};
  if (d.hypothesis === "H-A") {
    R = haMonthReturn(d.state ?? "OFF", prev?.hAState ?? "OFF", rVni);
  } else {
    const p = portfolioOutcome({
      tickers: d.selected.map((s) => s.ticker),
      T: d.decisionDate,
      barsByTicker: params.barsByTicker,
      e: params.e,
      x: params.x,
      prevDrift: prev ? prev.driftWeights : null,
    });
    R = p.R;
    cost = p.cost;
    symbols = p.symbols;
    drift = p.driftWeights;
  }
  return sealOutcome({
    decisionEntryHash: d.entryHash,
    hypothesis: d.hypothesis,
    decisionDate: d.decisionDate,
    e: params.e,
    x: params.x,
    symbols,
    exclusions: symbols.filter((s) => s.exit === "excluded_gap").map((s) => s.ticker),
    cost,
    R,
    R_VNI: rVni,
    R_EW: ew.R,
    excess: R - rVni,
    excessEW: R - ew.R,
    driftWeights: drift,
    driftWeightsEW: ew.driftWeights,
    hAState: d.hypothesis === "H-A" ? (d.state ?? "OFF") : null,
    outcomeRecordedAt: params.outcomeRecordedAt,
  });
}

/** Append outcome rows; each must reference an existing decision and appears once. */
export function appendXOutcomes(rows: readonly XSectionOutcomeRow[], dir: string): StoreResult {
  return withLock(dir, () => {
    const dec = checkExisting<XSectionDecisionRow>(xsDecisionsPath(dir));
    if (!dec.ok) return dec;
    const out = checkExisting<XSectionOutcomeRow>(xsOutcomesPath(dir));
    if (!out.ok) return out;
    const decided = new Set(dec.rows.map((d) => d.entryHash));
    const done = new Set(out.rows.map((o) => o.decisionEntryHash));
    for (const r of rows) {
      if (!decided.has(r.decisionEntryHash)) {
        return { ok: false, refusal: "NO_DECISION_FOR_OUTCOME", detail: r.decisionEntryHash };
      }
    }
    const fresh = rows.filter((r) => !done.has(r.decisionEntryHash));
    if (fresh.length) {
      mkdirSync(xsDir(dir), { recursive: true });
      appendFileSync(xsOutcomesPath(dir), fresh.map((r) => `${JSON.stringify(r)}\n`).join(""), "utf-8");
    }
    return { ok: true, written: fresh.length, skippedDuplicates: rows.length - fresh.length };
  });
}
