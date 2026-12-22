/**
 * Maps a measured {@link BreadthContext} to the append-only `market_breadth_daily`
 * row, and back. Pure: no clock, no database.
 */
import type { BreadthContext, RelativeWindow } from "@/lib/market/breadth-context";
import type { Regime } from "@/lib/research/market-regime";

/**
 * Bump when `computeBreadthContext` changes what a stored figure means, so rows
 * written by different rules can be told apart. Rows are never rewritten.
 */
export const BREADTH_ENGINE_VERSION = "breadth-v1";

export type BreadthRecord = {
  sessionDate: Date;
  tradedN: number;
  suppliedN: number;
  regime: string | null;
  indexClose: number;
  indexMa50: number | null;
  indexMa200: number | null;
  aboveMa50Pct: number | null;
  aboveMa50N: number | null;
  aboveMa200Pct: number | null;
  aboveMa200N: number | null;
  yearHighs: number | null;
  yearLows: number | null;
  yearExtremesN: number | null;
  limitDownCount: number;
  limitDownRun2: number;
  limitDownN: number;
  limitDownUnknownBand: number;
  relative: RelativeWindow[];
  engineVersion: string;
};

export function breadthRecordFromContext(ctx: BreadthContext): BreadthRecord {
  return {
    sessionDate: new Date(`${ctx.sessionDate}T00:00:00.000Z`),
    tradedN: ctx.tradedN,
    suppliedN: ctx.suppliedN,
    regime: ctx.regime,
    indexClose: ctx.index.close,
    indexMa50: ctx.index.ma50,
    indexMa200: ctx.index.ma200,
    aboveMa50Pct: ctx.aboveMa50?.pct ?? null,
    aboveMa50N: ctx.aboveMa50?.n ?? null,
    aboveMa200Pct: ctx.aboveMa200?.pct ?? null,
    aboveMa200N: ctx.aboveMa200?.n ?? null,
    yearHighs: ctx.yearExtremes?.highs ?? null,
    yearLows: ctx.yearExtremes?.lows ?? null,
    yearExtremesN: ctx.yearExtremes?.n ?? null,
    limitDownCount: ctx.limitDown.count,
    limitDownRun2: ctx.limitDown.runOfTwoOrMore,
    limitDownN: ctx.limitDown.n,
    limitDownUnknownBand: ctx.limitDown.unknownBand,
    relative: ctx.relative.map((w) => ({ ...w })),
    engineVersion: BREADTH_ENGINE_VERSION,
  };
}

function isRelativeWindow(v: unknown): v is RelativeWindow {
  if (v === null || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (["sessions", "equalWeightPct", "indexPct", "n"] as const).every(
    (k) => typeof o[k] === "number" && Number.isFinite(o[k])
  );
}

/** A stored row as read back (`relative` is untyped JSON in the database). */
export type StoredBreadthRow = Omit<BreadthRecord, "relative" | "engineVersion"> & { relative: unknown };

/** Rebuilds the context a row was written from. Malformed `relative` entries are dropped. */
export function breadthContextFromRecord(row: StoredBreadthRow): BreadthContext {
  const pair = (pct: number | null, n: number | null) => (pct != null && n != null ? { pct, n } : null);
  return {
    sessionDate: row.sessionDate.toISOString().slice(0, 10),
    tradedN: row.tradedN,
    suppliedN: row.suppliedN,
    regime: row.regime as Regime | null,
    index: { close: row.indexClose, ma50: row.indexMa50, ma200: row.indexMa200 },
    aboveMa50: pair(row.aboveMa50Pct, row.aboveMa50N),
    aboveMa200: pair(row.aboveMa200Pct, row.aboveMa200N),
    yearExtremes:
      row.yearHighs != null && row.yearLows != null && row.yearExtremesN != null
        ? { highs: row.yearHighs, lows: row.yearLows, n: row.yearExtremesN }
        : null,
    relative: Array.isArray(row.relative) ? row.relative.filter(isRelativeWindow) : [],
    limitDown: {
      count: row.limitDownCount,
      runOfTwoOrMore: row.limitDownRun2,
      n: row.limitDownN,
      unknownBand: row.limitDownUnknownBand,
    },
  };
}
