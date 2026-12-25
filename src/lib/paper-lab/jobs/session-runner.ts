/**
 * Which sessions the Paper Lab daily job works on, in what order, and when it
 * must leave one alone. The database and the clock are parameters; the wiring
 * to Prisma is in session-ledger.ts.
 *
 * THE RULE everything else rests on: sessions are processed strictly oldest
 * first, and a session is never processed once a later one has been. While that
 * holds, the "current" state of the simulation (open positions, cash,
 * snapshots, rankings, metrics) is the state at the end of the previous
 * session, so the many queries that read "now" stay correct for the session
 * being processed. Processing an older session afterwards would mark positions
 * that did not exist yet and overwrite a later day's figures.
 *
 * What follows from it:
 * - Pending sessions are the ones after the last finished (COMPLETED or
 *   SKIPPED) session. Gaps before it are gone for good.
 * - A session that cannot be processed cleanly is SKIPPED with a reason and
 *   never retried. It is not processed in part.
 * - The other way round too: a session that HAS been processed in part (a run
 *   stored decisions or orders for it and died) is never skipped, however far
 *   behind it has fallen. Skipping it would leave fills with no close-out and
 *   no snapshot. It is resumed and finished first.
 * - A failure stops the run. Later sessions wait until the failed one is
 *   resumed and finished.
 */

/** Sessions behind the newest one that are still caught up. Older ones are skipped. */
export const CATCH_UP_WINDOW_SESSIONS = 5;

/**
 * A STARTED session this old was abandoned by a run that died. The cron
 * function is cut off at 300 s, so 15 minutes cannot be a live run.
 */
export const STARTED_STALE_MS = 15 * 60 * 1000;

/** No new session is started once the run has used this much of its 300 s. */
export const SESSION_TIME_BUDGET_MS = 150_000;

/**
 * A STARTED row that is not stale does not say which of the two it is: a run
 * at work, or one that failed a moment ago (its row stays STARTED).
 */
const BUSY_DETAIL =
  `this session was started less than ${STARTED_STALE_MS / 60_000} minutes ago and is not finished: ` +
  `either a run is still working on it, or that run failed. It can be resumed ${STARTED_STALE_MS / 60_000} minutes after it was started`;

export type ClaimResult =
  /** Newly claimed by this run. */
  | "claimed"
  /** Was left STARTED by a run that died; this run continues it. */
  | "resumed"
  /** Already COMPLETED or SKIPPED. */
  | "done"
  /** STARTED recently: another run is working on it, or failed on it less than 15 minutes ago. */
  | "busy";

/**
 * A claim with the proof of it: the ledger row's `attempts` as THIS claim wrote
 * it (1 for a new row, the raised value for a take-over; null when nothing was
 * claimed). Every later write of the run to that row is conditional on it, so
 * a run that was itself taken over cannot write as if it still held the session.
 */
export type SessionClaim = { result: ClaimResult; attempts: number | null };

/**
 * What became of an attempt to skip a session:
 * - "skipped": this run recorded the skip;
 * - "done":    the session was already COMPLETED or SKIPPED;
 * - "busy":    another run holds it (STARTED, not stale). It must be left alone,
 *              and nothing after it may be touched: skipping it here and moving
 *              on would process a later session while that run is still inside
 *              this one.
 */
export type SkipResult = "skipped" | "done" | "busy";

/**
 * Thrown by a write that found the session no longer this run's: another run
 * took it over, or it is finished. Nothing is left to resume on its account.
 */
export class SessionLostError extends Error {}

export type SkipReason =
  | "beyond_catch_up_window"
  | "equity_bars_missing"
  | "state_already_past_session";

export type SessionOutcome<S> =
  | { session: string; outcome: "completed"; resumed: boolean; summary: S }
  | { session: string; outcome: "skipped"; reason: SkipReason; detail: string }
  | { session: string; outcome: "deferred"; reason: "equity_bars_incomplete" | "time_budget" | "earlier_session_unfinished"; detail: string }
  | { session: string; outcome: "busy"; detail: string }
  /** `lost`: this run stopped because the session is another run's now (SessionLostError). */
  | { session: string; outcome: "failed"; error: string; lost?: true };

export type SessionDeps<S> = {
  /** Milliseconds; only differences are used. */
  clock: () => number;
  /** Sessions with a VNINDEX bar after the last finished session, oldest first. */
  pendingSessions: () => Promise<string[]>;
  /** Whether the session's equity bars are in (same tolerance as the import gate). */
  coverage: (session: string) => Promise<{ ok: boolean; detail: string }>;
  /** A description of anything already recorded for a later day, or null. */
  stateAhead: (session: string) => Promise<string | null>;
  /**
   * Whether a run that did not finish already stored decisions or orders for
   * the session. Such a session is never skipped (see the rule above).
   */
  begun?: (session: string) => Promise<boolean>;
  /** A bare result is a claim without proof (`attempts` null): nothing is conditional on it. */
  claim: (session: string) => Promise<ClaimResult | SessionClaim>;
  process: (session: string, ctx: { resumed: boolean; claimAttempts: number | null }) => Promise<S>;
  /** Must throw a SessionLostError when the session is no longer this run's: it is then reported as failed and lost, not completed. */
  complete: (session: string, summary: S, ctx: { claimAttempts: number | null }) => Promise<void>;
  skip: (session: string, reason: SkipReason, detail: string) => Promise<SkipResult>;
  timeBudgetMs?: number;
  catchUpWindow?: number;
};

/** True for the pending sessions that are too far behind the newest to catch up. */
export function beyondCatchUpWindow(
  pendingAsc: readonly string[],
  index: number,
  window = CATCH_UP_WINDOW_SESSIONS
): boolean {
  return pendingAsc.length - index > window;
}

/** How a claim on an existing ledger row resolves. Pure; see ClaimResult. */
export function resolveExistingClaim(
  row: { status: "STARTED" | "COMPLETED" | "SKIPPED"; startedAt: Date },
  now: Date,
  staleMs = STARTED_STALE_MS
): "done" | "busy" | "take_over" {
  if (row.status !== "STARTED") return "done";
  return now.getTime() - row.startedAt.getTime() >= staleMs ? "take_over" : "busy";
}

export async function runPendingSessions<S>(deps: SessionDeps<S>): Promise<SessionOutcome<S>[]> {
  const started = deps.clock();
  const budget = deps.timeBudgetMs ?? SESSION_TIME_BUDGET_MS;
  const pending = await deps.pendingSessions();
  const out: SessionOutcome<S>[] = [];

  const deferRest = (
    from: number,
    reason: "time_budget" | "earlier_session_unfinished",
    detail: string
  ) => {
    for (let j = from; j < pending.length; j += 1) {
      out.push({ session: pending[j]!, outcome: "deferred", reason, detail });
    }
  };

  /** Skips the session; false when another run holds it and this run must stop. */
  const skipOrStop = async (i: number, reason: SkipReason, detail: string): Promise<boolean> => {
    const session = pending[i]!;
    const result = await deps.skip(session, reason, detail);
    if (result === "busy") {
      out.push({ session, outcome: "busy", detail: BUSY_DETAIL });
      deferRest(i + 1, "earlier_session_unfinished", `${session} was started less than ${STARTED_STALE_MS / 60_000} minutes ago and is not finished`);
      return false;
    }
    if (result === "skipped") out.push({ session, outcome: "skipped", reason, detail });
    return true;
  };

  for (let i = 0; i < pending.length; i += 1) {
    const session = pending[i]!;
    const isNewest = i === pending.length - 1;

    // Processed in part by a run that died: it is finished, never skipped.
    const begun = deps.begun ? await deps.begun(session) : false;

    if (!begun && beyondCatchUpWindow(pending, i, deps.catchUpWindow)) {
      const detail = `${pending.length - 1 - i} session(s) behind ${pending[pending.length - 1]}`;
      if (!(await skipOrStop(i, "beyond_catch_up_window", detail))) break;
      continue;
    }

    if (deps.clock() - started > budget) {
      deferRest(i, "time_budget", `the run had used its ${Math.round(budget / 1000)} s before this session`);
      break;
    }

    // Its bars were in when it was begun; the check is not asked again, since
    // neither of its answers (wait, skip) is right for a session with fills.
    const coverage = begun ? { ok: true, detail: "" } : await deps.coverage(session);
    if (!coverage.ok) {
      if (isNewest) {
        // The import may simply not be finished. Nothing is written: the next
        // run looks again.
        out.push({ session, outcome: "deferred", reason: "equity_bars_incomplete", detail: coverage.detail });
        break;
      }
      // A later session already has its bars, so this one will not fill in.
      if (!(await skipOrStop(i, "equity_bars_missing", coverage.detail))) break;
      continue;
    }

    const ahead = await deps.stateAhead(session);
    if (ahead && begun) {
      // Should not happen: the ledger keeps later sessions waiting. It can be
      // neither skipped (it has fills) nor processed (a later day is recorded).
      out.push({
        session,
        outcome: "failed",
        error: `${session} was begun and not finished, and ${ahead}: it can be neither resumed nor skipped, a person has to look`,
      });
      deferRest(i + 1, "earlier_session_unfinished", `${session} was begun and has to be finished first`);
      break;
    }
    if (ahead) {
      if (!(await skipOrStop(i, "state_already_past_session", ahead))) break;
      continue;
    }

    const claimed = await deps.claim(session);
    const claim = typeof claimed === "string" ? claimed : claimed.result;
    const claimAttempts = typeof claimed === "string" ? null : claimed.attempts;
    if (claim === "done") continue;
    if (claim === "busy") {
      out.push({ session, outcome: "busy", detail: BUSY_DETAIL });
      deferRest(i + 1, "earlier_session_unfinished", `${session} was started less than ${STARTED_STALE_MS / 60_000} minutes ago and is not finished`);
      break;
    }

    const resumed = claim === "resumed";
    try {
      const summary = await deps.process(session, { resumed, claimAttempts });
      await deps.complete(session, summary, { claimAttempts });
      out.push({ session, outcome: "completed", resumed, summary });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof SessionLostError) {
        out.push({ session, outcome: "failed", error: message, lost: true });
        deferRest(i + 1, "earlier_session_unfinished", `${session} was taken over by another run, which goes on with it`);
        break;
      }
      // The row stays STARTED, and later sessions must not run ahead of it: the
      // next run looks at this session before any other. What it then does is
      // not promised here. It resumes it as a rule, but the session may by then
      // be another run's, or skipped (nothing stored, too far behind), or need a
      // person (a later day is recorded).
      out.push({ session, outcome: "failed", error: message });
      deferRest(i + 1, "earlier_session_unfinished", `this run failed on ${session}, which comes first; the next run looks at it again first`);
      break;
    }
  }
  return out;
}
