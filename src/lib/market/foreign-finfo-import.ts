/**
 * Turns a file written by scripts/fetch-foreign-finfo.ts into rows for
 * foreign_trade_daily. No database and no network here; the script does the
 * writes.
 *
 * Two rules:
 * - A session the source has no data for is refused whole. Nothing is written
 *   as zero for it. The file is checked again here, not trusted because the
 *   fetch script wrote it. Known holes in the feed, every instrument zero on a
 *   real trading day: 2025-01-24, 2026-08-28, 2026-11-23.
 * - Only symbols that are asked for AND already exist in the database get a
 *   row. The feed lists about 1,500 instruments; this importer never creates a
 *   symbol.
 */
import type { ForeignCaptureMethod, ForeignDataQuality } from "@/generated/prisma/client";
import { classifyForeignDataQuality } from "@/lib/market/classify-foreign-data-quality";
import {
  FINFO_FOREIGN_SOURCE,
  evaluateFinfoSession,
  type FinfoForeignRow,
  type FinfoRefusal,
} from "@/lib/market/foreign-finfo";
import { FINFO_CAPTURE_METHOD, type FinfoForeignFile } from "@/lib/market/foreign-finfo-fetch";
import { parseSessionDateUtc } from "@/lib/market/session-date";

export const FINFO_DB_CAPTURE_METHOD: ForeignCaptureMethod = "VNDIRECT_FINFO_EOD";

/** The file holds a session that must not be stored. */
export class FinfoImportRefused extends Error {
  constructor(
    readonly refusal: FinfoRefusal,
    detail: string
  ) {
    super(`foreign finfo import refused (${refusal}): ${detail}`);
    this.name = "FinfoImportRefused";
  }
}

export type FinfoImportRow = {
  symbolId: string;
  symbol: string;
  sessionDate: Date;
  buyVolume: number;
  sellVolume: number;
  netVolume: number;
  buyValueVnd: number;
  sellValueVnd: number;
  netValueVnd: number;
  source: typeof FINFO_FOREIGN_SOURCE;
  captureMethod: ForeignCaptureMethod;
  capturedAt: Date;
  dataQuality: ForeignDataQuality;
};

export type FinfoImportPlan = {
  sessionDate: string;
  rows: FinfoImportRow[];
  /** Asked for, in the database, but the feed has no row: nothing is written for them. */
  missingFromSource: string[];
  /** Asked for but not a symbol in the database: skipped, never created. */
  unknownSymbols: string[];
  qualityCounts: Record<ForeignDataQuality, number>;
  activeHoseInstruments: number;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const NUMERIC_FIELDS = [
  "buyVolume",
  "sellVolume",
  "netVolume",
  "buyValueVnd",
  "sellValueVnd",
  "netValueVnd",
] as const;

export function parseFinfoForeignFile(raw: unknown): FinfoForeignFile {
  if (!isRecord(raw) || !isRecord(raw.meta) || !Array.isArray(raw.rows)) {
    throw new Error("Invalid foreign finfo file: expected { meta, rows }");
  }
  const meta = raw.meta;
  if (meta.source !== FINFO_FOREIGN_SOURCE) {
    throw new Error(`Invalid meta.source: expected ${FINFO_FOREIGN_SOURCE}`);
  }
  if (meta.captureMethod !== FINFO_CAPTURE_METHOD) {
    throw new Error(`Invalid meta.captureMethod: expected ${FINFO_CAPTURE_METHOD}`);
  }
  if (typeof meta.sessionDate !== "string") throw new Error("Invalid meta.sessionDate");
  parseSessionDateUtc(meta.sessionDate);
  if (typeof meta.fetchedAt !== "string" || Number.isNaN(Date.parse(meta.fetchedAt))) {
    throw new Error("Invalid meta.fetchedAt");
  }
  raw.rows.forEach((row, index) => {
    if (!isRecord(row) || typeof row.symbol !== "string" || typeof row.floor !== "string") {
      throw new Error(`Invalid row ${index}: symbol and floor are required`);
    }
    for (const field of NUMERIC_FIELDS) {
      if (typeof row[field] !== "number" || !Number.isFinite(row[field])) {
        throw new Error(`Invalid row ${index} (${row.symbol}): ${field} is not a number`);
      }
    }
  });
  return raw as unknown as FinfoForeignFile;
}

/** Symbols out of the import universe file ({ symbols: [...] }, strings or { symbol }). */
export function parseSymbolsFile(raw: unknown): string[] {
  const list = isRecord(raw) ? raw.symbols : raw;
  if (!Array.isArray(list)) throw new Error("Invalid symbols file: expected { symbols: [...] }");
  const out = new Set<string>();
  for (const entry of list) {
    const value = typeof entry === "string" ? entry : isRecord(entry) ? entry.symbol : null;
    if (typeof value !== "string" || value.trim() === "") {
      throw new Error("Invalid symbols file: every entry needs a symbol");
    }
    out.add(value.trim().toUpperCase());
  }
  return [...out];
}

/**
 * @param wanted   symbols to store (the import universe)
 * @param symbolIds database id per existing symbol, upper case
 * @param now      the importer's clock: a session still open is refused
 */
export function planFinfoImport(input: {
  file: FinfoForeignFile;
  wanted: readonly string[];
  symbolIds: ReadonlyMap<string, string>;
  now: Date;
  expectSession?: string;
}): FinfoImportPlan {
  const { file, now } = input;
  const session = file.meta.sessionDate;
  if (input.expectSession && input.expectSession !== session) {
    throw new Error(`Session mismatch: file holds ${session}, expected ${input.expectSession}`);
  }

  // The clock that matters is the one the figures were read at. A file fetched
  // while its session was open holds running totals, however late it is imported.
  const fetchedAt = new Date(file.meta.fetchedAt);
  const atFetch = evaluateFinfoSession(file.rows, session, fetchedAt);
  if (!atFetch.ok && (atFetch.refusal === "session_in_progress" || atFetch.refusal === "future_date")) {
    throw new FinfoImportRefused(
      atFetch.refusal,
      `the file was fetched at ${file.meta.fetchedAt}, before ${session} had settled (15:30 ICT)`
    );
  }

  const verdict = evaluateFinfoSession(file.rows, session, now);
  if (!verdict.ok) throw new FinfoImportRefused(verdict.refusal, verdict.detail);

  const bySymbol = new Map<string, FinfoForeignRow>();
  for (const row of file.rows) bySymbol.set(row.symbol.trim().toUpperCase(), row);

  const sessionDate = parseSessionDateUtc(session);
  const capturedAt = new Date(file.meta.fetchedAt);
  const rows: FinfoImportRow[] = [];
  const missingFromSource: string[] = [];
  const unknownSymbols: string[] = [];
  const qualityCounts: Record<ForeignDataQuality, number> = { OK: 0, ALL_ZERO: 0, PARTIAL: 0, ERROR: 0 };

  for (const symbol of [...new Set(input.wanted.map((s) => s.trim().toUpperCase()))].sort()) {
    const symbolId = input.symbolIds.get(symbol);
    if (!symbolId) {
      unknownSymbols.push(symbol);
      continue;
    }
    const source = bySymbol.get(symbol);
    if (!source) {
      missingFromSource.push(symbol);
      continue;
    }
    const figures = {
      buyVolume: source.buyVolume,
      sellVolume: source.sellVolume,
      netVolume: source.netVolume,
      buyValueVnd: source.buyValueVnd,
      sellValueVnd: source.sellValueVnd,
      netValueVnd: source.netValueVnd,
    };
    // A zero row inside a session that has data is a real "no foreign trade in
    // this symbol today" (ALL_ZERO), as it was with the price-board feed.
    const dataQuality = classifyForeignDataQuality(figures);
    qualityCounts[dataQuality] += 1;
    rows.push({
      symbolId,
      symbol,
      sessionDate,
      ...figures,
      source: FINFO_FOREIGN_SOURCE,
      captureMethod: FINFO_DB_CAPTURE_METHOD,
      capturedAt,
      dataQuality,
    });
  }

  return {
    sessionDate: session,
    rows,
    missingFromSource,
    unknownSymbols,
    qualityCounts,
    activeHoseInstruments: verdict.activeHoseStocks,
  };
}
