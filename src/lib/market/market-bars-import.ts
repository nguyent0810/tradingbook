/**
 * What one run of the daily import stores: the session it was started for, and
 * every recent trading session the table still lacks.
 *
 * The daily step used to store the session of its own run and nothing else. A
 * session it missed (the feed down, a refused answer, the fallback run
 * cancelled as redundant before reaching the step) was never loaded by a later
 * run, and Paper Lab's free universe waits for a session whose bars are not in
 * the table. So every run looks back over the last trading sessions and loads
 * the ones with no row. A run that fails changes nothing, and the next run finds
 * the same gap, for as long as the session is within the look-back: after that
 * only scripts/backfill-market-bars.ts loads it, and the warning says so.
 *
 * Order: the session of the run FIRST, then the missed ones, oldest first. A
 * missed session that fails slowly (every network retry used up) would otherwise
 * spend the run's time before today's session is reached, every day, and each
 * such day would add one more missed session.
 *
 * The database and the network are passed in.
 */
import {
  MARKET_BARS_BACKFILL_SOURCE,
  MARKET_BARS_SOURCE,
  evaluateMarketBarSession,
  toMarketBarRecords,
  vnCalendarDay,
  type MarketBarRecord,
  type MarketBarsRefusal,
  type ParsedMarketBars,
} from "@/lib/market/market-bars-finfo";
import type { SessionWriteResult } from "@/lib/market/market-bars-write";

/** Trading sessions before the run's own that are checked for a gap. */
export const CATCH_UP_SESSIONS = 10;

export type MarketBarImportDeps = {
  /** The newest `count` trading sessions (VNINDEX bars) on or before `upTo`, any order. */
  recentTradingDays: (upTo: string, count: number) => Promise<string[]>;
  /** Which of these sessions have at least one row in the table. */
  sessionsWithRows: (sessions: readonly string[]) => Promise<ReadonlySet<string>>;
  fetchSession: (session: string) => Promise<ParsedMarketBars & { readAt: Date }>;
  /** `onlyIfEmpty`: leave a session that has any row untouched and answer null. */
  write: (records: MarketBarRecord[], options: { onlyIfEmpty: boolean }) => Promise<SessionWriteResult | null>;
  /** True once the run should start nothing new. */
  outOfTime?: () => boolean;
};

export type SessionImport =
  | { session: string; outcome: "stored"; rows: number; alreadyStored: number; tradedHose: number; source: string }
  | { session: string; outcome: "refused"; refusal: MarketBarsRefusal; detail: string }
  | { session: string; outcome: "filled_meanwhile" }
  | { session: string; outcome: "failed"; error: string }
  | { session: string; outcome: "out_of_time" };

export type MarketBarImportResult = {
  /** The session the run was started for. */
  target: SessionImport;
  /** Earlier sessions that had no row, oldest first, attempted after `target`. Empty on an ordinary day. */
  caughtUp: SessionImport[];
  /**
   * The oldest session looked at, when the look-back is full: the next trading
   * session's run no longer reaches it. Null when nothing is about to drop out.
   */
  lastChance: string | null;
};

/**
 * @param session the session of the run. It is always attempted: rows already
 *                stored for it are left as they are and missing ones are added.
 *                Earlier sessions are attempted only when they have no row.
 */
export async function importRecentMarketBarSessions(
  deps: MarketBarImportDeps,
  options: { session: string; lookback?: number }
): Promise<MarketBarImportResult> {
  const { session } = options;
  const lookback = options.lookback ?? CATCH_UP_SESSIONS;
  const earlier = [...new Set(await deps.recentTradingDays(session, lookback + 1))]
    .filter((day) => day < session)
    .sort()
    .slice(-lookback);
  const have = earlier.length > 0 ? await deps.sessionsWithRows(earlier) : new Set<string>();
  const missing = earlier.filter((day) => !have.has(day));

  const one = async (day: string, isTarget: boolean): Promise<SessionImport> => {
    if (deps.outOfTime?.()) return { session: day, outcome: "out_of_time" };
    try {
      const parsed = await deps.fetchSession(day);
      const verdict = evaluateMarketBarSession(parsed.rows, day, parsed.readAt);
      if (!verdict.ok) return { session: day, outcome: "refused", refusal: verdict.refusal, detail: verdict.detail };
      // A session read on its own evening is the daily capture; read on a later
      // day, its adjusted prices are of that later day and it says so.
      const sameDay = vnCalendarDay(parsed.readAt).toISOString().slice(0, 10) === day;
      const source = sameDay ? MARKET_BARS_SOURCE : MARKET_BARS_BACKFILL_SOURCE;
      const written = await deps.write(toMarketBarRecords(parsed.rows, { source, readAt: parsed.readAt }), {
        onlyIfEmpty: !isTarget,
      });
      if (written === null) return { session: day, outcome: "filled_meanwhile" };
      return {
        session: day,
        outcome: "stored",
        rows: written.created,
        alreadyStored: written.alreadyStored,
        tradedHose: verdict.tradedHose,
        source,
      };
    } catch (error) {
      // One session that cannot be loaded must not stop the others.
      return { session: day, outcome: "failed", error: error instanceof Error ? error.message : String(error) };
    }
  };

  const target = await one(session, true);
  const caughtUp: SessionImport[] = [];
  for (const day of missing) caughtUp.push(await one(day, false));
  return { target, caughtUp, lastChance: earlier.length === lookback ? (earlier[0] ?? null) : null };
}

/** Sessions the run was meant to store and did not, for a reason that is not "nothing to store there". */
export function sessionsLeftMissing(result: MarketBarImportResult): SessionImport[] {
  return [...result.caughtUp, result.target].filter(
    (s) =>
      s.outcome === "failed" ||
      s.outcome === "out_of_time" ||
      // A refused EARLIER session is a gap that stays; a refused target is the
      // ordinary "not settled yet / not a trading day" answer.
      (s.outcome === "refused" && s.session !== result.target.session)
  );
}

/** GitHub annotations for what the import left missing. Empty for a clean run. */
export function importWarnings(result: MarketBarImportResult): string[] {
  const left = sessionsLeftMissing(result);
  if (left.length === 0) return [];
  const say = (s: SessionImport) =>
    s.outcome === "failed"
      ? `${s.session} (${s.error})`
      : s.outcome === "refused"
        ? `${s.session} (${s.refusal})`
        : `${s.session} (run out of time)`;
  const lines = [
    `::warning title=market_daily_bars sessions::${left.length} session(s) still have no bars after this run ` +
      `(Paper Lab's free universe waits for them; a later run tries again while they are within its look-back): ${left.map(say).join("; ").replace(/\s+/g, " ").slice(0, 600)}`,
  ];
  const dropping = result.lastChance;
  if (dropping && left.some((s) => s.session === dropping)) {
    lines.push(
      `::warning title=market_daily_bars session about to be missed::${dropping} is the oldest session the import looks back to: ` +
        `from the next trading session on no run tries it again. Load it by hand: npx tsx scripts/backfill-market-bars.ts --from ${dropping} --to ${dropping} --apply`
    );
  }
  return lines;
}
