/**
 * The session loop of scripts/backfill-market-bars.ts. The database and the
 * network are passed in.
 *
 * One session that cannot be read or written is recorded and the load goes on:
 * a single bad row in the feed used to end the whole call, and every later
 * session stayed unloaded for as long as that row was there. The caller must
 * answer with an error when any session failed.
 *
 * Several failures in a row are something else: the source or the database is
 * gone. The load then stops, and the sessions left are listed as not tried.
 */
import {
  MARKET_BARS_BACKFILL_SOURCE,
  evaluateMarketBarSession,
  toMarketBarRecords,
  type MarketBarRecord,
  type ParsedMarketBars,
} from "@/lib/market/market-bars-finfo";
import type { BackfillSessionPlan } from "@/lib/market/market-bars-reconcile";
import type { SessionWriteResult } from "@/lib/market/market-bars-write";

/** This many failures one after another end the load. */
export const MAX_FAILURES_IN_A_ROW = 5;

export type BackfillLine =
  | { session: string; outcome: "skipped"; reason: string }
  | { session: string; outcome: "failed"; error: string }
  | { session: string; outcome: "written" | "would_write"; rows: number; byFloor: Record<string, number> };

export type BackfillDeps = {
  fetchSession: (session: string) => Promise<ParsedMarketBars & { readAt: Date }>;
  /** Leaves a session that has any row untouched and answers null. Undefined in a dry run. */
  writeIfEmpty?: (records: MarketBarRecord[]) => Promise<SessionWriteResult | null>;
  /** Waited between two sessions that are fetched. */
  pause?: () => Promise<void>;
};

export async function loadBackfillSessions(
  plan: readonly BackfillSessionPlan[],
  deps: BackfillDeps
): Promise<BackfillLine[]> {
  const one = async (session: string): Promise<BackfillLine> => {
    const parsed = await deps.fetchSession(session);
    const verdict = evaluateMarketBarSession(parsed.rows, session, parsed.readAt);
    if (!verdict.ok) return { session, outcome: "skipped", reason: verdict.refusal };
    const byFloor: Record<string, number> = {};
    for (const row of parsed.rows) byFloor[row.floor] = (byFloor[row.floor] ?? 0) + 1;
    if (!deps.writeIfEmpty) return { session, outcome: "would_write", rows: parsed.rows.length, byFloor };
    const written = await deps.writeIfEmpty(
      toMarketBarRecords(parsed.rows, { source: MARKET_BARS_BACKFILL_SOURCE, readAt: parsed.readAt })
    );
    return written === null
      ? { session, outcome: "skipped", reason: "filled_meanwhile" }
      : { session, outcome: "written", rows: written.created, byFloor };
  };

  const lines: BackfillLine[] = [];
  let fetched = 0;
  let failuresInARow = 0;
  for (const item of plan) {
    if (item.action === "skip") {
      lines.push({ session: item.session, outcome: "skipped", reason: item.reason });
      continue;
    }
    if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
      lines.push({ session: item.session, outcome: "skipped", reason: `not_tried_after_${MAX_FAILURES_IN_A_ROW}_failures_in_a_row` });
      continue;
    }
    if (fetched > 0) await deps.pause?.();
    fetched += 1;
    try {
      lines.push(await one(item.session));
      failuresInARow = 0;
    } catch (error) {
      failuresInARow += 1;
      lines.push({
        session: item.session,
        outcome: "failed",
        error: (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300),
      });
    }
  }
  return lines;
}
