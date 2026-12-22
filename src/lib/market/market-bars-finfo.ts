/**
 * Whole-market daily bars from VNDirect finfo (v4/stock_prices): what the feed
 * returns, which rows are kept, and whether a session may be stored. No network
 * and no database here.
 *
 * One request returns every instrument of one session. Prices are in thousands
 * of VND; values in VND. `ad*` prices are back-adjusted as of the moment of the
 * request, which is why stored ones have to be reloaded after a corporate
 * action (market-bars-adjustment.ts).
 */
import { unsettledBarReason } from "@/lib/market/unsettled-bar-guard";

export const MARKET_BARS_SOURCE = "vndirect:finfo" as const;
export const MARKET_BARS_BACKFILL_SOURCE = "vndirect:finfo:backfill" as const;
export const MARKET_BARS_ENDPOINT = "https://api-finfo.vndirect.com.vn/v4/stock_prices";
/** A session has about 1,650 rows; a symbol's history since 2024 about 750. */
export const MARKET_BARS_PAGE_SIZE = 3000;
/** More pages than this is not an answer to any request this code makes. */
export const MARKET_BARS_MAX_PAGES = 20;

/** The feed also lists OTC funds and Bloomberg indices, currencies and commodities. */
export const MARKET_BAR_FLOORS = ["HOSE", "HNX", "UPCOM"] as const;
export type MarketBarFloor = (typeof MARKET_BAR_FLOORS)[number];

/**
 * Fewest HOSE instruments with matched volume for a session to count as real.
 * A normal session has about 380 of 437; a day the feed has not filled in, or
 * a holiday, has none.
 */
export const MARKET_BARS_MIN_TRADED_HOSE = 100;

export type MarketBarRow = {
  symbol: string;
  /** YYYY-MM-DD */
  date: string;
  floor: MarketBarFloor;
  type: string;
  open: number;
  high: number;
  low: number;
  close: number;
  basicPrice: number;
  ceilingPrice: number;
  floorPrice: number;
  adOpen: number;
  adHigh: number;
  adLow: number;
  adClose: number;
  nmVolume: number;
  nmValue: number;
  ptVolume: number;
  ptValue: number;
};

export type MarketBarsRefusal = "session_in_progress" | "future_date" | "no_rows" | "too_few_traded";

export type MarketBarsVerdict =
  | { ok: true; tradedHose: number }
  | { ok: false; refusal: MarketBarsRefusal; detail: string };

/** The response is not what this code was written against. Never retried. */
export class MarketBarsFormatError extends Error {
  constructor(message: string) {
    super(`finfo stock_prices: ${message}`);
    this.name = "MarketBarsFormatError";
  }
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const TICKER = /^[A-Z0-9]{3,10}$/;

function assertDay(day: string): void {
  if (!ISO_DAY.test(day)) throw new Error(`Not a YYYY-MM-DD date: ${day}`);
}

/** Every instrument of one session. */
export function marketBarsByDateUrl(day: string): string {
  assertDay(day);
  return `${MARKET_BARS_ENDPOINT}?q=date:${day}&size=${MARKET_BARS_PAGE_SIZE}`;
}

/** One symbol's sessions from `fromDay` on, oldest first. */
export function marketBarsBySymbolUrl(symbol: string, fromDay: string): string {
  assertDay(fromDay);
  const code = symbol.trim().toUpperCase();
  if (!TICKER.test(code)) throw new Error(`Not a ticker: ${symbol}`);
  return `${MARKET_BARS_ENDPOINT}?q=code:${code}~date:gte:${fromDay}&size=${MARKET_BARS_PAGE_SIZE}&sort=date:asc`;
}

/** Page 1 is the url itself; the feed counts pages from 1. */
export function marketBarsPageUrl(url: string, page: number): string {
  return page <= 1 ? url : `${url}&page=${page}`;
}

/**
 * The first page of an answer: its rows, and how many rows and pages the whole
 * answer has. Only the first page carries the totals (later pages have
 * `data`, `currentPage` and `size` only), so they are required here.
 */
export function readMarketBarsFirstPage(raw: unknown): { data: unknown[]; totalElements: number; totalPages: number } {
  if (!isRecord(raw) || !Array.isArray(raw.data)) throw new MarketBarsFormatError("expected { data: [...] }");
  const { totalElements, totalPages } = raw;
  const whole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (!whole(totalElements) || !whole(totalPages)) {
    throw new MarketBarsFormatError("totalElements and totalPages are required on the first page");
  }
  if (totalPages > MARKET_BARS_MAX_PAGES) {
    throw new MarketBarsFormatError(`${totalPages} pages (${totalElements} rows) for one request`);
  }
  return { data: raw.data, totalElements, totalPages };
}

/** The rows of a page after the first. */
export function readMarketBarsLaterPage(raw: unknown, page: number): unknown[] {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    throw new MarketBarsFormatError(`page ${page}: expected { data: [...] }`);
  }
  return raw.data;
}

const PRICE_FIELDS = [
  ["open", "open"],
  ["high", "high"],
  ["low", "low"],
  ["close", "close"],
  ["basicPrice", "basicPrice"],
  ["ceilingPrice", "ceilingPrice"],
  ["floorPrice", "floorPrice"],
  ["adOpen", "adOpen"],
  ["adHigh", "adHigh"],
  ["adLow", "adLow"],
  ["adClose", "adClose"],
] as const;
/** Prices an instrument with matched volume cannot be without. */
const TRADED_PRICE_FIELDS = ["open", "high", "low", "close", "adOpen", "adHigh", "adLow", "adClose"] as const;
const VOLUME_FIELDS = ["nmVolume", "nmValue", "ptVolume", "ptValue"] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export type ParsedMarketBars = {
  rows: MarketBarRow[];
  /** Rows of other floors (OTC, Bloomberg): not instruments of the three exchanges. */
  otherFloors: number;
  /** Rows of the three exchanges with no price at all (no close): not stored. */
  withoutPrice: number;
};

/**
 * @param raw    `{ data, totalElements }` holding EVERY row of the answer (all
 *               pages: finfoGetAllRows). Fewer rows than totalElements is refused.
 * @param expect what every kept row must be: the session of a by-date request,
 *               or the symbol of a by-symbol one. A row that is neither is a
 *               format error: the query did not mean what this code thinks.
 */
export function parseMarketBarsResponse(
  raw: unknown,
  expect: { date: string } | { symbol: string }
): ParsedMarketBars {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    throw new MarketBarsFormatError("expected { data: [...] }");
  }
  // The feed says how many rows the query has. Fewer received is a truncated
  // answer; without the count nobody can tell. Either way nothing is kept: a
  // partial session, once stored, is never loaded again.
  const total = raw.totalElements;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0) {
    throw new MarketBarsFormatError("totalElements is missing, so a truncated answer could not be told from a whole one");
  }
  if (raw.data.length !== total) {
    throw new MarketBarsFormatError(`received ${raw.data.length} of ${total} rows`);
  }

  const rows: MarketBarRow[] = [];
  let otherFloors = 0;
  let withoutPrice = 0;
  const seen = new Set<string>();

  raw.data.forEach((item, index) => {
    if (!isRecord(item)) throw new MarketBarsFormatError(`row ${index} is not an object`);
    const { code, date, floor, type } = item;
    if (typeof code !== "string" || typeof date !== "string" || typeof floor !== "string") {
      throw new MarketBarsFormatError(`row ${index}: code, date and floor are required`);
    }
    if (!ISO_DAY.test(date)) throw new MarketBarsFormatError(`row ${index} (${code}): date ${date}`);
    if ("date" in expect && date !== expect.date) {
      throw new MarketBarsFormatError(`row ${index} (${code}) is of ${date}, asked for ${expect.date}`);
    }
    const symbol = code.trim().toUpperCase();
    if ("symbol" in expect && symbol !== expect.symbol.trim().toUpperCase()) {
      throw new MarketBarsFormatError(`row ${index} is ${symbol}, asked for ${expect.symbol}`);
    }
    if (!(MARKET_BAR_FLOORS as readonly string[]).includes(floor)) {
      otherFloors += 1;
      return;
    }

    const numbers: Record<string, number> = {};
    for (const [field] of PRICE_FIELDS) {
      const value = item[field];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new MarketBarsFormatError(`row ${index} (${symbol} ${date}): ${field} is not a price`);
      }
      numbers[field] = value;
    }
    for (const field of VOLUME_FIELDS) {
      const value = item[field];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new MarketBarsFormatError(`row ${index} (${symbol} ${date}): ${field} is not a volume`);
      }
      numbers[field] = value;
    }
    // An instrument that traded has every price. A zero among them is a broken
    // row, and the session is refused whole: stored without the row it would
    // have a hole no later run fills. (None in 218,815 traded rows of 226
    // sessions, Jan-Dec 2026.)
    if (numbers.nmVolume! > 0) {
      const zero = TRADED_PRICE_FIELDS.filter((field) => !(numbers[field]! > 0));
      if (zero.length > 0) {
        throw new MarketBarsFormatError(
          `row ${index} (${symbol} ${date}): traded ${numbers.nmVolume} shares with ${zero.join(", ")} = 0`
        );
      }
    }
    if (!(numbers.close! > 0) || !(numbers.adClose! > 0)) {
      withoutPrice += 1;
      return;
    }

    const key = `${symbol}|${date}`;
    if (seen.has(key)) throw new MarketBarsFormatError(`${symbol} ${date} appears twice`);
    seen.add(key);

    rows.push({
      symbol,
      date,
      floor: floor as MarketBarFloor,
      type: typeof type === "string" ? type : "UNKNOWN",
      ...(numbers as Omit<MarketBarRow, "symbol" | "date" | "floor" | "type">),
    });
  });

  return { rows, otherFloors, withoutPrice };
}

/**
 * Whether the rows of `day`, read at `now`, may be stored: not before 15:30 ICT
 * of the day itself (the rule the bar importers use), and only if the session
 * visibly traded.
 */
export function evaluateMarketBarSession(
  rows: readonly MarketBarRow[],
  day: string,
  now: Date
): MarketBarsVerdict {
  const unsettled = unsettledBarReason(day, now);
  if (unsettled === "future_date") {
    return { ok: false, refusal: "future_date", detail: `${day} has not happened yet` };
  }
  if (unsettled === "session_in_progress") {
    return {
      ok: false,
      refusal: "session_in_progress",
      detail: `${day} is today and it is before 15:30 ICT: the bars are still forming`,
    };
  }
  if (rows.length === 0) {
    return { ok: false, refusal: "no_rows", detail: `no rows for ${day} (not a trading day?)` };
  }
  const tradedHose = rows.filter((r) => r.floor === "HOSE" && r.nmVolume > 0).length;
  if (tradedHose < MARKET_BARS_MIN_TRADED_HOSE) {
    return {
      ok: false,
      refusal: "too_few_traded",
      detail:
        `only ${tradedHose} HOSE instrument(s) traded on ${day} ` +
        `(need ${MARKET_BARS_MIN_TRADED_HOSE}); the source has no session here`,
    };
  }
  return { ok: true, tradedHose };
}

export type MarketBarRecord = Omit<MarketBarRow, "date"> & {
  date: Date;
  adjustedAsOf: Date;
  source: typeof MARKET_BARS_SOURCE | typeof MARKET_BARS_BACKFILL_SOURCE;
  capturedAt: Date;
};

const dayUtc = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** The VN calendar day (as a UTC-midnight date) of an instant. */
export function vnCalendarDay(now: Date): Date {
  return dayUtc(new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10));
}

/** Rows as they are stored: adjusted prices are as of the day they were read. */
export function toMarketBarRecords(
  rows: readonly MarketBarRow[],
  meta: { source: MarketBarRecord["source"]; readAt: Date }
): MarketBarRecord[] {
  const adjustedAsOf = vnCalendarDay(meta.readAt);
  return rows.map((row) => ({
    ...row,
    date: dayUtc(row.date),
    adjustedAsOf,
    source: meta.source,
    capturedAt: meta.readAt,
  }));
}
