/**
 * "Is the session that should be in the database actually in it?" — decided from
 * the DATA, not from the history of workflow runs.
 *
 * Why: a successful run is not proof of an imported session. A manual run with
 * skip_equity succeeds without equity bars; a run before the feed has published
 * the day's bar succeeds without the session; and a fallback delayed past the
 * next day cannot tell from run history which session it belongs to. All three
 * were review findings on the run-history gate this replaces.
 *
 * S, the settled session: the latest trading day whose 15:30 ICT has passed —
 * the same instant from which the importers accept that day's bar
 * (unsettled-bar-guard.ts). Holidays the caller does not pass count as trading
 * days; then S is a day with no bars and the import run ends "no session at
 * source" (cancelled), never "success".
 *
 * Pure: clock, holidays and database facts are parameters.
 */
import { missingSymbolsAllowance } from "@/lib/market/fetch-failure-threshold";
import { expectedLatestSession } from "@/lib/market/session-lag";
import { SESSION_SETTLED_MINUTES_VN } from "@/lib/market/unsettled-bar-guard";

/** Latest trading day whose 15:30 ICT has passed at `now`. */
export function settledSession(now: Date, holidays: ReadonlySet<string> = new Set()): string {
  return expectedLatestSession(now, holidays, SESSION_SETTLED_MINUTES_VN);
}

export type ImportStateFacts = {
  /** Latest stored VNINDEX bar day, or null. */
  benchmarkSession: string | null;
  /** A VNINDEX bar dated EXACTLY S is stored. */
  benchmarkHasSession: boolean;
  /** Symbols of the import universe (effective universe, no smoke tickers). */
  universeSize: number;
  /** Of those, how many have a bar dated S. */
  universeWithBarOnSession: number;
  /**
   * A real (non-smoke) daily scan run with status COMPLETED exists for S.
   * The scan writes that row in one transaction together with its candidates,
   * at the very end: a scan still running has no row, a failed one has FAILED.
   * It is the same evidence the scan's own idempotency guard reads.
   */
  scanCompletedForSession: boolean;
  /**
   * Rows of market_daily_bars (the whole-market table Paper Lab's free universe
   * reads) dated S. Left out by callers that do not ask about that table.
   */
  marketBarsOnSession?: number;
};

export type ImportState = {
  /** The settled session S the database is measured against. */
  session: string;
  benchmarkSession: string | null;
  /** A VNINDEX bar dated exactly S is stored — a NEWER bar does not count. */
  benchmarkCurrent: boolean;
  /**
   * The latest stored VNINDEX bar is dated after S: a bar for a day that has
   * not settled (stored before the importers refused such bars, or a wrong
   * date). It proves nothing about S and is named in every reason.
   */
  benchmarkAhead: boolean;
  missingSymbols: number;
  missingAllowed: number;
  equityCurrent: boolean;
  /** VNINDEX holds S and the equity coverage of S is within the allowance. */
  complete: boolean;
  /** The daily scan finished for S (see ImportStateFacts). */
  scanCompleted: boolean;
  /**
   * market_daily_bars holds S. A session is written to that table whole, in one
   * transaction, so any row means all of it. null: not asked.
   */
  marketBarsStored: boolean | null;
};

export function evaluateImportState(session: string, facts: ImportStateFacts): ImportState {
  // Exact day, not ">=": a stored bar newer than S would otherwise make every
  // run look redundant and every assertion pass, for good.
  const benchmarkCurrent = facts.benchmarkHasSession;
  const benchmarkAhead = facts.benchmarkSession != null && facts.benchmarkSession > session;
  const missingSymbols = Math.max(0, facts.universeSize - facts.universeWithBarOnSession);
  const missingAllowed = missingSymbolsAllowance(facts.universeSize);
  // An empty universe proves nothing about equity coverage.
  const equityCurrent = facts.universeSize > 0 && missingSymbols <= missingAllowed;
  return {
    session,
    benchmarkSession: facts.benchmarkSession,
    benchmarkCurrent,
    benchmarkAhead,
    missingSymbols,
    missingAllowed,
    equityCurrent,
    complete: benchmarkCurrent && equityCurrent,
    scanCompleted: facts.scanCompletedForSession,
    marketBarsStored: facts.marketBarsOnSession == null ? null : facts.marketBarsOnSession > 0,
  };
}

export type GateDecision = {
  redundant: boolean;
  reason: string;
  /**
   * Everything this run would do is done, EXCEPT the session's whole-market
   * bars. The run then loads those and stops: it does not import again.
   */
  onlyMarketBars: boolean;
};

/** Says so when the newest stored VNINDEX bar is dated after S. */
function aheadNote(state: ImportState): string {
  return state.benchmarkAhead
    ? ` (the newest stored VNINDEX bar, ${state.benchmarkSession}, is dated after ${state.session} and does not count)`
    : "";
}

export type GateOptions = {
  /** Manual input `force`: never redundant. */
  force: boolean;
  /**
   * This run would trigger the daily scan. Then stored bars alone do not make
   * it redundant: an earlier run may have imported the bars and died before
   * the scan (health check, artifact upload, the scan call itself). Cancelling
   * here would leave the session with bars and no scan — and, that earlier run
   * not being "success", no prospective record either. The import is
   * idempotent, so running again costs only time.
   */
  requireScan: boolean;
  /**
   * This run would load the session's whole-market bars (its last step). Then
   * a session that lacks them is not done: the earlier run may have reached
   * that step too late to start it, and cancelling here would leave the session
   * without them until the next day's run, after that evening's Paper Lab run.
   */
  requireMarketBars?: boolean;
};

/**
 * Before importing: a run is redundant only when the session is provably
 * done — bars in, and (when this run would scan) the scan completed. `state`
 * null means the database could not be read — then the run proceeds: a broken
 * check must never suppress an import.
 */
export function gateDecision(state: ImportState | null, options: GateOptions): GateDecision {
  const { force, requireScan } = options;
  const onlyMarketBars = false;
  if (force) return { redundant: false, onlyMarketBars, reason: "force=true: running regardless of stored data" };
  if (!state) return { redundant: false, onlyMarketBars, reason: "import state unreadable: running the import" };
  if (state.complete && requireScan && !state.scanCompleted) {
    return {
      redundant: false,
      onlyMarketBars,
      reason:
        `bars for session ${state.session} are stored but no completed daily scan exists for it: ` +
        `running again (the import is idempotent)`,
    };
  }
  // Only a known "no rows" counts: when the table was not asked about, the
  // decision is the one from before this table existed.
  if (state.complete && options.requireMarketBars && state.marketBarsStored === false) {
    return {
      redundant: false,
      onlyMarketBars: true,
      reason:
        `session ${state.session} is imported${requireScan ? " and scanned" : ""}, but market_daily_bars has no row for it: ` +
        `loading the whole-market bars only`,
    };
  }
  if (state.complete) {
    return {
      redundant: true,
      onlyMarketBars,
      reason:
        `session ${state.session} is already imported (VNINDEX bar present, ` +
        `${state.missingSymbols} symbol(s) without its bar, allowed ${state.missingAllowed}` +
        `${requireScan ? ", daily scan completed" : "; scan not required for this run"})` +
        aheadNote(state),
    };
  }
  const why = !state.benchmarkCurrent
    ? `VNINDEX has no bar for session ${state.session} (latest stored: ${state.benchmarkSession ?? "none"})${aheadNote(state)}`
    : `${state.missingSymbols} symbol(s) lack the ${state.session} bar (allowed ${state.missingAllowed})`;
  return { redundant: false, onlyMarketBars, reason: `${why}: running the import` };
}

export type AssertOutcome =
  /** The session is in the database: the run may end "success". */
  | "ok"
  /**
   * The index fetch worked and the feed has no bar for S: an exchange holiday,
   * or the feed has not published yet. The run is cancelled, not successful.
   */
  | "no_session_at_source"
  | "fail";

export type AssertDecision = { outcome: AssertOutcome; reason: string };

/**
 * After importing: may this run end "success"?
 *
 * @param feedLatestSession Latest bar day in the VNINDEX file THIS run fetched;
 *   null when the file is missing, unreadable or empty. A failed fetch never
 *   reaches here (its step fails the run), so a non-null value means the request
 *   succeeded and returned data.
 * @param skipEquity The run was asked not to import equity bars; only VNINDEX is asserted.
 */
export function assertDecision(
  state: ImportState,
  feedLatestSession: string | null,
  skipEquity: boolean
): AssertDecision {
  // A VNINDEX bar dated after S is broken data that needs a person, whether or
  // not the bar of S is there: the daily scan takes ITS session from the latest
  // stored VNINDEX bar (scanner/expected-session.ts), so it would scan that
  // later day or skip, S would stay unscanned, and every later run would repeat
  // the same import. Fail before the scan is triggered.
  if (state.benchmarkAhead) {
    return {
      outcome: "fail",
      reason:
        `a VNINDEX bar dated ${state.benchmarkSession} is stored, after the settled session ${state.session}: ` +
        `the daily scan would evaluate ${state.benchmarkSession} instead of ${state.session}. ` +
        `Remove or correct that bar by hand (runbook: "A stored VNINDEX bar dated after S"), then re-run.`,
    };
  }
  if (!state.benchmarkCurrent) {
    if (feedLatestSession != null && feedLatestSession < state.session) {
      return {
        outcome: "no_session_at_source",
        reason:
          `the feed answered with bars through ${feedLatestSession} and none for ${state.session}: ` +
          `exchange holiday, or the day's bar is not published yet`,
      };
    }
    return {
      outcome: "fail",
      reason:
        `VNINDEX has no bar for session ${state.session} after the import (latest stored: ` +
        `${state.benchmarkSession ?? "none"})${aheadNote(state)}` +
        (feedLatestSession == null ? " (fetched index file unreadable or empty)" : ` (feed had ${feedLatestSession})`),
    };
  }
  if (!skipEquity && !state.equityCurrent) {
    return {
      outcome: "fail",
      reason: `${state.missingSymbols} symbol(s) lack the ${state.session} bar after the import (allowed ${state.missingAllowed})`,
    };
  }
  return {
    outcome: "ok",
    reason: skipEquity
      ? `VNINDEX holds session ${state.session} (equity not asserted: skip_equity)`
      : `session ${state.session} imported (${state.missingSymbols} symbol(s) without its bar, allowed ${state.missingAllowed})`,
  };
}
