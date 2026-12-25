/**
 * Filling a gap in foreign_trade_daily from VNDirect finfo, after the fact.
 * No database and no network here; scripts/backfill-foreign-finfo.ts does both.
 *
 * What a backfill may do:
 * - It only ever adds rows. A session that already has any row is left exactly
 *   as it is, whichever feed wrote it.
 * - It only looks at trading sessions (dates with a VNINDEX bar).
 * - A session the source has no data for is skipped and reported, never stored
 *   as zero (2026-11-23 is one inside the gap this was written for).
 * - Rows it writes say so: source "vndirect:finfo:backfill", and capturedAt is
 *   the time of the load, not of the session. The daily importer writes
 *   "vndirect:finfo" on the evening of the session.
 */
import type { FinfoRefusal } from "@/lib/market/foreign-finfo";
import type { FinfoImportPlan, FinfoImportRow } from "@/lib/market/foreign-finfo-import";
import { unsettledBarReason } from "@/lib/market/unsettled-bar-guard";

export const FINFO_FOREIGN_BACKFILL_SOURCE = "vndirect:finfo:backfill" as const;

export type BackfillSkipReason =
  /** The session already has rows; a backfill never touches it. */
  | "already_has_rows"
  /** Today before 15:30 ICT, a date still to come, or what the source answered. */
  | FinfoRefusal;

export type BackfillSessionPlan =
  | { session: string; action: "fetch" }
  | { session: string; action: "skip"; reason: BackfillSkipReason };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Throws unless `value` is a day of the calendar written YYYY-MM-DD. The shape
 * alone is not enough: Date.UTC turns 2026-02-30 into 2 March without a word,
 * and a range would then be read from a day nobody asked for.
 */
export function assertCalendarDay(label: string, value: string): void {
  if (!ISO_DAY.test(value)) throw new Error(`${label} must be YYYY-MM-DD, got "${value}"`);
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  if (new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) !== value) {
    throw new Error(`${label} ${value} is not a day of the calendar`);
  }
}

/**
 * The sessions of [from, to] and what to do with each, oldest first.
 *
 * @param tradingDays      session keys that have a VNINDEX bar
 * @param sessionsWithRows session keys that already have a foreign row
 */
export function planBackfillSessions(input: {
  from: string;
  to: string;
  tradingDays: readonly string[];
  sessionsWithRows: ReadonlySet<string>;
  now: Date;
}): BackfillSessionPlan[] {
  const { from, to } = input;
  assertCalendarDay("--from", from);
  assertCalendarDay("--to", to);
  if (from > to) throw new Error(`--from ${from} is after --to ${to}`);

  const sessions = [...new Set(input.tradingDays)].filter((d) => d >= from && d <= to).sort();
  return sessions.map((session): BackfillSessionPlan => {
    if (input.sessionsWithRows.has(session)) {
      return { session, action: "skip", reason: "already_has_rows" };
    }
    const unsettled = unsettledBarReason(session, input.now);
    if (unsettled) return { session, action: "skip", reason: unsettled };
    return { session, action: "fetch" };
  });
}

export type FinfoBackfillRow = Omit<FinfoImportRow, "source" | "capturedAt"> & {
  source: typeof FINFO_FOREIGN_BACKFILL_SOURCE;
  capturedAt: Date;
};

/** The importer's rows for one session, marked as loaded after the fact at `loadedAt`. */
export function toBackfillRows(plan: FinfoImportPlan, loadedAt: Date): FinfoBackfillRow[] {
  return plan.rows.map((row) => ({
    ...row,
    source: FINFO_FOREIGN_BACKFILL_SOURCE,
    capturedAt: loadedAt,
  }));
}

export type BackfillSessionReport =
  | { session: string; outcome: "skipped"; reason: BackfillSkipReason | "filled_meanwhile" }
  /** The load ended here. */
  | { session: string; outcome: "failed"; error: string }
  /** Came after the one that failed. */
  | { session: string; outcome: "not_tried" }
  | {
      session: string;
      outcome: "would_write" | "written";
      rows: number;
      ok: number;
      allZero: number;
      missingFromSource: number;
    };

/**
 * Goes through the plan with `load`, which does the fetching and writing of one
 * session. An error ends the load, but not the report: the sessions before it
 * are written and have to be named. The caller must answer with an error then.
 */
export async function runBackfillSessions(
  plan: readonly BackfillSessionPlan[],
  load: (session: string) => Promise<BackfillSessionReport>,
  pause?: () => Promise<void>
): Promise<BackfillSessionReport[]> {
  const reports: BackfillSessionReport[] = [];
  let fetched = 0;
  let failed = false;
  for (const item of plan) {
    if (item.action === "skip") {
      reports.push({ session: item.session, outcome: "skipped", reason: item.reason });
      continue;
    }
    if (failed) {
      reports.push({ session: item.session, outcome: "not_tried" });
      continue;
    }
    if (fetched > 0) await pause?.();
    fetched += 1;
    try {
      reports.push(await load(item.session));
    } catch (error) {
      failed = true;
      const message = error instanceof Error ? error.message : String(error);
      reports.push({ session: item.session, outcome: "failed", error: message.replace(/\s+/g, " ").slice(0, 300) });
    }
  }
  return reports;
}
