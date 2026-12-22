/**
 * Foreign trading per symbol from VNDirect's public finfo API, one call per
 * session:
 *
 *   GET https://api-finfo.vndirect.com.vn/v4/foreigns?q=tradingDate:YYYY-MM-DD&size=N
 *
 * What the numbers are (checked 2026-12-22 on 20 HOSE symbols, 2026-08-01 to
 * 2026-11-06, against the stored VCI series, CafeF and finfo's own
 * matched/put-through volumes):
 *
 * - They INCLUDE negotiated (put-through) trades and odd lots. A symbol's
 *   foreign buy or sell volume can exceed its whole matched volume of the day.
 * - They are the same figures as the stored `vnstock:VCI` price-board series
 *   (`match_foreign_*`, despite the name): buy and sell volumes were identical
 *   on 1,197 of 1,216 symbol-days, and the other 19 were all 2026-08-28, a day
 *   on which this API returned zero for every symbol.
 * - Values are VND, rounded by the API to 10,000.
 *
 * Three things the API does that a caller must not take at face value, each
 * turned into a refusal below:
 *
 * 1. During the session it already serves today's row, with running totals.
 * 2. On some sessions every row is zero (2025-01-24, 2026-08-28, 2026-11-23).
 *    That is missing data, not "no foreign trading".
 * 3. A non-trading day returns no rows at all.
 *
 * Pure: no network, no clock. The fetch lives in scripts/fetch-foreign-finfo.ts.
 */
import { unsettledBarReason } from "@/lib/market/unsettled-bar-guard";

export const FINFO_FOREIGN_SOURCE = "vndirect:finfo" as const;
export const FINFO_FOREIGN_ENDPOINT = "https://api-finfo.vndirect.com.vn/v4/foreigns";
/** A session has about 2,700 rows across all instrument types. */
export const FINFO_FOREIGN_PAGE_SIZE = 5000;

/**
 * Fewer HOSE stocks than this with any foreign trade means the session's data
 * is missing. An ordinary session has more than 200; a hole has exactly 0.
 */
export const FINFO_MIN_ACTIVE_HOSE_STOCKS = 20;

/** Instrument types kept. Indexes, warrants, bonds and futures are dropped. */
const KEPT_TYPES = new Set(["STOCK", "ETF"]);

const SESSION_RE = /^\d{4}-\d{2}-\d{2}$/;

export type FinfoForeignRow = {
  symbol: string;
  floor: string;
  buyVolume: number;
  sellVolume: number;
  netVolume: number;
  buyValueVnd: number;
  sellValueVnd: number;
  netValueVnd: number;
};

export type FinfoRefusal =
  | "session_in_progress"
  | "future_date"
  | "no_rows"
  | "all_zero_session";

export type FinfoSessionVerdict =
  | { ok: true; activeHoseStocks: number }
  | { ok: false; refusal: FinfoRefusal; detail: string };

/** The response is not what this module was written against. Never guessed around. */
export class FinfoFormatError extends Error {
  constructor(message: string) {
    super(`finfo foreigns: ${message}`);
    this.name = "FinfoFormatError";
  }
}

export function finfoForeignUrl(sessionDate: string, size = FINFO_FOREIGN_PAGE_SIZE): string {
  if (!SESSION_RE.test(sessionDate)) throw new Error(`Invalid session date: ${sessionDate}`);
  return `${FINFO_FOREIGN_ENDPOINT}?q=tradingDate:${sessionDate}&size=${size}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(row: Record<string, unknown>, key: string, code: string): number {
  const v = row[key];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new FinfoFormatError(`${code}: field ${key} is not a finite number`);
  }
  return v;
}

/**
 * Rows of one session from a raw response body.
 *
 * Throws {@link FinfoFormatError} when the body is not the expected shape, a
 * row belongs to another day, a figure is missing or negative, net does not
 * equal buy minus sell, a symbol repeats, or the response holds fewer rows
 * than the API says exist. A changed format is a hard error: a quietly
 * misread column would be stored as data.
 */
export function parseFinfoForeignResponse(raw: unknown, sessionDate: string): FinfoForeignRow[] {
  if (!SESSION_RE.test(sessionDate)) throw new Error(`Invalid session date: ${sessionDate}`);
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    throw new FinfoFormatError("expected an object with a data array");
  }
  if (typeof raw.totalElements !== "number") {
    throw new FinfoFormatError("totalElements is missing");
  }
  if (raw.totalElements !== raw.data.length) {
    throw new FinfoFormatError(
      `got ${raw.data.length} of ${raw.totalElements} rows; the page size is too small`
    );
  }

  const rows: FinfoForeignRow[] = [];
  const seen = new Set<string>();
  for (const item of raw.data as unknown[]) {
    if (!isRecord(item)) throw new FinfoFormatError("a row is not an object");
    const { code, type, tradingDate, floor } = item;
    if (typeof code !== "string" || !code.trim()) throw new FinfoFormatError("a row has no code");
    if (typeof type !== "string") throw new FinfoFormatError(`${code}: type is missing`);
    if (tradingDate !== sessionDate) {
      throw new FinfoFormatError(`${code}: row is dated ${String(tradingDate)}, not ${sessionDate}`);
    }
    if (!KEPT_TYPES.has(type)) continue;
    if (typeof floor !== "string") throw new FinfoFormatError(`${code}: floor is missing`);

    const symbol = code.trim().toUpperCase();
    if (seen.has(symbol)) throw new FinfoFormatError(`${symbol}: more than one row`);
    seen.add(symbol);

    const buyVolume = num(item, "buyVol", symbol);
    const sellVolume = num(item, "sellVol", symbol);
    const netVolume = num(item, "netVol", symbol);
    const buyValueVnd = num(item, "buyVal", symbol);
    const sellValueVnd = num(item, "sellVal", symbol);
    const netValueVnd = num(item, "netVal", symbol);

    if (buyVolume < 0 || sellVolume < 0 || buyValueVnd < 0 || sellValueVnd < 0) {
      throw new FinfoFormatError(`${symbol}: negative buy or sell figure`);
    }
    if (Math.abs(buyVolume - sellVolume - netVolume) > 0.5) {
      throw new FinfoFormatError(`${symbol}: netVol is not buyVol - sellVol`);
    }
    if (Math.abs(buyValueVnd - sellValueVnd - netValueVnd) > 1) {
      throw new FinfoFormatError(`${symbol}: netVal is not buyVal - sellVal`);
    }

    rows.push({
      symbol,
      floor,
      buyVolume,
      sellVolume,
      netVolume,
      buyValueVnd,
      sellValueVnd,
      netValueVnd,
    });
  }
  return rows;
}

/**
 * Whether the rows of `sessionDate`, read at `now`, may be stored.
 *
 * Refused while the session is still open (before 15:30 ICT, the same rule the
 * bar importers use), for a future date, when the API has no rows for the day,
 * and when it has rows but (almost) no HOSE stock shows any foreign trade.
 */
export function evaluateFinfoSession(
  rows: readonly FinfoForeignRow[],
  sessionDate: string,
  now: Date
): FinfoSessionVerdict {
  const unsettled = unsettledBarReason(sessionDate, now);
  if (unsettled === "future_date") {
    return { ok: false, refusal: "future_date", detail: `${sessionDate} has not happened yet` };
  }
  if (unsettled === "session_in_progress") {
    return {
      ok: false,
      refusal: "session_in_progress",
      detail: `${sessionDate} is today and it is before 15:30 ICT: the figures are still running totals`,
    };
  }
  if (rows.length === 0) {
    return { ok: false, refusal: "no_rows", detail: `no rows for ${sessionDate} (not a trading day?)` };
  }
  const activeHoseStocks = rows.filter(
    (r) => r.floor === "HOSE" && (r.buyVolume > 0 || r.sellVolume > 0)
  ).length;
  if (activeHoseStocks < FINFO_MIN_ACTIVE_HOSE_STOCKS) {
    return {
      ok: false,
      refusal: "all_zero_session",
      detail:
        `only ${activeHoseStocks} HOSE symbol(s) show foreign trading on ${sessionDate} ` +
        `(need ${FINFO_MIN_ACTIVE_HOSE_STOCKS}); the source has no data for this session`,
    };
  }
  return { ok: true, activeHoseStocks };
}
