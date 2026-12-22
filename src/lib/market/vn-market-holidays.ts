/**
 * Weekdays on which the Vietnamese exchanges do not trade, read from
 * `data/trading-holidays.json` — a data file the owner maintains, so a newly
 * announced closure is a data edit, not a code change.
 *
 * Only CONFIRMED closures are applied: an official HOSE/HNX notice, or a past
 * day on which both bar feeds hold no VNINDEX session. Expected-but-unannounced
 * dates sit under `candidates` in that file and are never read here, because a
 * wrong entry is not harmless: the import gate would treat a real trading day
 * as closed and skip its import.
 *
 * Outside `from`..`to` nothing is known. Callers then count Monday–Friday only
 * and must say so (`SessionLagDto.holidaysKnown === false`); the import gate
 * needs no calendar there, because a closed day ends as "no session at source".
 */
import raw from "../../../data/trading-holidays.json";

export type TradingHolidays = {
  holidays: ReadonlySet<string>;
  /** First and last day the list is complete for (`YYYY-MM-DD`). */
  from: string;
  to: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isWeekday(day: string): boolean {
  const d = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) return false;
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6;
}

/**
 * Validates the file's shape. A malformed file yields an EMPTY calendar with an
 * empty range — "nothing known" — rather than a partial one that looks complete.
 * Entries that are not real weekdays are dropped.
 */
export function parseTradingHolidays(doc: unknown): TradingHolidays {
  const nothing: TradingHolidays = { holidays: new Set(), from: "9999-12-31", to: "0000-01-01" };
  if (doc === null || typeof doc !== "object") return nothing;
  const o = doc as Record<string, unknown>;
  const from = o.coveredFrom;
  const to = o.coveredTo;
  if (typeof from !== "string" || typeof to !== "string" || !DAY.test(from) || !DAY.test(to) || from > to) {
    return nothing;
  }
  if (!Array.isArray(o.holidays)) return nothing;
  const holidays = new Set<string>();
  for (const h of o.holidays) {
    const day = (h as { day?: unknown } | null)?.day;
    if (typeof day === "string" && DAY.test(day) && isWeekday(day) && day >= from && day <= to) {
      holidays.add(day);
    }
  }
  return { holidays, from, to };
}

const LOADED = parseTradingHolidays(raw);

/** The confirmed holiday set with the range it is complete for. */
export function loadTradingHolidays(): TradingHolidays {
  return LOADED;
}
