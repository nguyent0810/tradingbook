/**
 * Prisma side of the Paper Lab session rule (see session-runner.ts): which
 * sessions are pending, claiming one, and the two checks made before a session
 * is touched.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { evaluateImportState } from "@/lib/market/session-import-state";
import { isoDayUtc, parseSessionDateUtc } from "@/lib/market/session-date";
import { isSmokeProductionSymbol } from "@/lib/scanner/production-smoke-markers";
import { loadEffectiveScanUniverse } from "@/lib/tactical-universe";
import {
  PAPER_BAR_WINDOW_FIXED_VERSION,
  PAPER_CONTEXT_SCHEMA_VERSION,
  PAPER_FREE_UNIVERSE_VERSION,
  contextVersionAtLeast,
} from "@/lib/paper-lab/constants";
import { lastResetAt } from "@/lib/paper-lab/jobs/forget-sessions";
import {
  SessionLostError,
  resolveExistingClaim,
  type ClaimResult,
  type SessionClaim,
  type SkipReason,
  type SkipResult,
} from "@/lib/paper-lab/jobs/session-runner";

export const PAPER_LAB_DAILY_JOB_NAME = "paper-lab-daily";

function isUniqueViolation(error: unknown): boolean {
  return (
    !!error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002"
  );
}

/**
 * The last session the job has finished with (COMPLETED or SKIPPED), or null.
 *
 * Before the ledger has any finished row, the job's own log is the record of
 * what the older code processed: its newest `sessionDate` is used, so the first
 * run with the ledger does not go back over sessions already handled. Log rows
 * from before a reset of the simulation do not count (forget-sessions.ts).
 */
export async function resolveFrontier(prisma: PrismaClient): Promise<string | null> {
  return (await resolveStart(prisma)).frontier;
}

/**
 * Where the pending sessions begin: after `frontier`, or, when `resumeFrom` is
 * set, at that session itself.
 *
 * `resumeFrom` is the oldest STARTED row, whenever there is one. A STARTED row
 * is a session some run took and did not finish; whatever the log or the rest
 * of the ledger says, it is where work resumes. Two cases depend on it:
 * - a new install: Monday is STARTED and its run dies, Tuesday's bar arrives.
 *   With no finished row and no log there is no frontier, and going by "the
 *   newest session only" would process Tuesday and leave Monday STARTED;
 * - the first runs with the ledger: a run dies after a session's log row is
 *   written and before its ledger row is marked COMPLETED. The log says the
 *   session is done while its row is still STARTED.
 *
 * Sessions after it that are already finished are not pending and are left
 * out of the list (listPendingSessions).
 */
async function resolveStart(
  prisma: PrismaClient
): Promise<{ frontier: string | null; resumeFrom: string | null }> {
  const oldestStarted = await prisma.paperLabSessionRun.findFirst({
    where: { status: "STARTED" },
    orderBy: { sessionDate: "asc" },
    select: { sessionDate: true },
  });
  const resumeFrom = oldestStarted ? isoDayUtc(oldestStarted.sessionDate) : null;

  const last = await prisma.paperLabSessionRun.findFirst({
    where: { status: { in: ["COMPLETED", "SKIPPED"] } },
    orderBy: { sessionDate: "desc" },
    select: { sessionDate: true },
  });
  if (last) return { frontier: isoDayUtc(last.sessionDate), resumeFrom };

  const resetAt = await lastResetAt(prisma);
  const logs = await prisma.systemLog.findMany({
    where: {
      jobName: PAPER_LAB_DAILY_JOB_NAME,
      level: "info",
      ...(resetAt ? { createdAt: { gt: resetAt } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { contextJson: true },
  });
  let newest: string | null = null;
  for (const row of logs) {
    const day = (row.contextJson as { sessionDate?: unknown } | null)?.sessionDate;
    if (typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && (newest == null || day > newest)) {
      newest = day;
    }
  }
  return { frontier: newest, resumeFrom };
}

/**
 * Sessions with a VNINDEX bar from the oldest STARTED session on, or after the
 * frontier when nothing is STARTED; oldest first; without those the ledger
 * already has as COMPLETED or SKIPPED. With neither a STARTED row nor a
 * frontier (a fresh install) only the newest session is pending: there is no
 * earlier state to catch up from.
 *
 * Finished sessions are left out because the runner counts this list to decide
 * what is too far behind to catch up. Counted in, five finished sessions after
 * an abandoned STARTED one put that one "beyond the window", and it was closed
 * as skipped instead of resumed.
 */
export async function listPendingSessions(prisma: PrismaClient): Promise<string[]> {
  const { frontier, resumeFrom } = await resolveStart(prisma);
  // A STARTED row behind the frontier cannot normally exist (sessions are taken
  // in order); the earlier of the two is where the list begins either way.
  const from =
    resumeFrom != null && (frontier == null || resumeFrom <= frontier) ? resumeFrom : null;
  if (from == null && frontier == null) {
    const newest = await prisma.indexDailyBar.findFirst({
      where: { symbol: "VNINDEX" },
      orderBy: { date: "desc" },
      select: { date: true },
    });
    return newest ? [isoDayUtc(newest.date)] : [];
  }
  const bars = await prisma.indexDailyBar.findMany({
    where: {
      symbol: "VNINDEX",
      date: from ? { gte: parseSessionDateUtc(from) } : { gt: parseSessionDateUtc(frontier!) },
    },
    orderBy: { date: "asc" },
    select: { date: true },
  });
  const sessions = [...new Set(bars.map((b) => isoDayUtc(b.date)))];
  // After the frontier nothing is finished by definition; only a list that
  // begins at a STARTED row can have finished sessions inside it.
  if (!from) return sessions;
  const finished = await prisma.paperLabSessionRun.findMany({
    where: { status: { in: ["COMPLETED", "SKIPPED"] }, sessionDate: { gte: parseSessionDateUtc(from) } },
    select: { sessionDate: true },
  });
  const done = new Set(finished.map((r) => isoDayUtc(r.sessionDate)));
  return sessions.filter((session) => !done.has(session));
}

/**
 * Why positions may not be marked by hand for `session` right now, or null when
 * they may.
 *
 * The manual mark-to-market action works outside the ledger. Marking a session
 * while an earlier one is still unprocessed would put position checks and NAV
 * snapshots out of order, and the earlier session would then be skipped as
 * "state already past". Marking a session the daily job has started and not
 * finished would run alongside it.
 */
export async function manualMarkBlocker(
  prisma: PrismaClient,
  session: string
): Promise<string | null> {
  const pending = await listPendingSessions(prisma);
  const earlier = pending.filter((s) => s < session);
  if (earlier.length > 0) {
    return (
      `The daily job has not processed ${earlier.join(", ")} yet. ` +
      `Marking ${session} now would put those sessions out of order; run the daily job first.`
    );
  }
  const row = await prisma.paperLabSessionRun.findUnique({
    where: { sessionDate: parseSessionDateUtc(session) },
    select: { status: true },
  });
  if (row?.status === "STARTED") {
    return `The daily job has started ${session} and not finished it. Let it finish (or resume) first.`;
  }
  return null;
}

/**
 * Claims the session by inserting its row. The primary key decides between two
 * runs that arrive together: exactly one insert succeeds.
 */
export async function claimSession(prisma: PrismaClient, session: string, now: Date): Promise<ClaimResult> {
  return (await claimSessionOwned(prisma, session, now)).result;
}

/**
 * claimSession, with the `attempts` this claim itself put on the row.
 *
 * The value comes from the claim's own write, not from a read after it: a read
 * after it could already see the row of a run that took the session over from
 * this one, and this run would then hold that run's proof of ownership.
 */
export async function claimSessionOwned(prisma: PrismaClient, session: string, now: Date): Promise<SessionClaim> {
  const sessionDate = parseSessionDateUtc(session);
  try {
    const created = await prisma.paperLabSessionRun.create({
      data: { sessionDate, status: "STARTED", startedAt: now, attempts: 1 },
    });
    return { result: "claimed", attempts: created?.attempts ?? 1 };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }

  const row = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate } });
  if (!row) return { result: "busy", attempts: null };
  const verdict = resolveExistingClaim(row, now);
  if (verdict !== "take_over") return { result: verdict, attempts: null };
  // Taken now, before the update: the value this claim will leave is this plus one.
  const attemptsBefore = row.attempts;

  // Conditional on the startedAt just read: of two runs that both find the row
  // stale, one update matches and the other sees count 0.
  const taken = await prisma.paperLabSessionRun.updateMany({
    where: { sessionDate, status: "STARTED", startedAt: row.startedAt },
    data: { startedAt: now, attempts: { increment: 1 } },
  });
  // The update matched the row just read (same startedAt), so the value it
  // left is that row's attempts plus one.
  return taken.count === 1 ? { result: "resumed", attempts: attemptsBefore + 1 } : { result: "busy", attempts: null };
}

export async function completeSession(
  prisma: PrismaClient,
  session: string,
  summary: object,
  now: Date,
  contextSchemaVersion: string = PAPER_CONTEXT_SCHEMA_VERSION,
  /**
   * The `attempts` of the claim this run holds (claimSessionOwned). With it,
   * the session is completed only while the row is still that claim's: a run
   * slow enough to have been taken over throws here instead of closing, with
   * its own summary, a session another run is working on. Left out (null), the
   * update is conditional on the status alone, as it was.
   */
  claimAttempts: number | null = null
): Promise<void> {
  const done = await prisma.paperLabSessionRun.updateMany({
    where: {
      sessionDate: parseSessionDateUtc(session),
      status: "STARTED",
      ...(claimAttempts == null ? {} : { attempts: claimAttempts }),
    },
    data: { status: "COMPLETED", finishedAt: now, summaryJson: summary, contextSchemaVersion },
  });
  if (claimAttempts != null && done.count === 0) {
    throw new SessionLostError(
      `session ${session} is no longer this run's (it was taken over by another run, or finished): it is not completed by this run`
    );
  }
}

/**
 * The first session whose bundles were built from the latest bars (context
 * version 2.1.0 or later), or null when no such session has completed yet.
 * A session that built no bundle (nothing to evaluate) is not that session:
 * it completed on the new version without producing a single figure.
 * Paper Lab decisions and results before this session were made on stale
 * figures and should not be compared with later ones.
 */
function bundlesBuiltIn(summaryJson: unknown): number {
  const built = (summaryJson as { bundlesBuilt?: unknown } | null)?.bundlesBuilt;
  return typeof built === "number" ? built : 0;
}

export async function resolveBarWindowFixedFromSession(prisma: PrismaClient): Promise<string | null> {
  return firstSessionOnVersion(prisma, PAPER_BAR_WINDOW_FIXED_VERSION);
}

/**
 * The first session processed in the free universe (context version 2.2.0 or
 * later) that built a bundle, or null. From it on the agents chose from the
 * whole market under other rules; results on either side of it are not
 * comparable. The switch can be turned off again, so a LATER session is not
 * necessarily a free-universe one: each ledger row's own version says.
 */
export async function resolveFreeUniverseFromSession(prisma: PrismaClient): Promise<string | null> {
  return firstSessionOnVersion(prisma, PAPER_FREE_UNIVERSE_VERSION);
}

async function firstSessionOnVersion(prisma: PrismaClient, minimum: string): Promise<string | null> {
  const rows = await prisma.paperLabSessionRun.findMany({
    where: { status: "COMPLETED", contextSchemaVersion: { not: null } },
    orderBy: { sessionDate: "asc" },
    select: { sessionDate: true, contextSchemaVersion: true, summaryJson: true },
  });
  const first = rows.find(
    (r) => contextVersionAtLeast(r.contextSchemaVersion, minimum) && bundlesBuiltIn(r.summaryJson) > 0
  );
  return first ? isoDayUtc(first.sessionDate) : null;
}

/**
 * Records that the session will not be processed.
 *
 * A session another run is working on (STARTED, not yet stale) is NOT skipped:
 * the answer is "busy" and the caller stops. Only a row abandoned by a dead run
 * (STARTED for 15 minutes or more) is closed as SKIPPED, by an update that is
 * conditional on the startedAt just read, so a run that took the session over
 * in the meantime keeps it. What the dead run wrote stays, and `reason` says
 * the session was abandoned part-way.
 */
export async function skipSession(
  prisma: PrismaClient,
  session: string,
  reason: SkipReason,
  detail: string,
  now: Date
): Promise<SkipResult> {
  const sessionDate = parseSessionDateUtc(session);
  const text = `${reason}: ${detail}`;
  let created = true;
  try {
    await prisma.paperLabSessionRun.create({
      data: { sessionDate, status: "SKIPPED", reason: text, startedAt: now, finishedAt: now },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    created = false;
  }

  if (!created) {
    const row = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate } });
    if (!row) return "busy";
    const verdict = resolveExistingClaim(row, now);
    if (verdict !== "take_over") return verdict;
    const closed = await prisma.paperLabSessionRun.updateMany({
      where: { sessionDate, status: "STARTED", startedAt: row.startedAt },
      data: {
        status: "SKIPPED",
        reason: `${text} (a run had started this session and did not finish it)`,
        finishedAt: now,
      },
    });
    if (closed.count === 0) return "busy";
  }

  await prisma.systemLog.create({
    data: {
      jobName: PAPER_LAB_DAILY_JOB_NAME,
      level: "warn",
      message: `Paper lab session ${session} skipped: ${reason}`,
      contextJson: { skippedSession: session, reason, detail },
    },
  });
  return "skipped";
}

/**
 * Whether the session's equity bars are in, by the import gate's own rule
 * (missing symbols <= 3 + 5% of the universe).
 */
export async function sessionEquityCoverage(
  prisma: PrismaClient,
  session: string,
  now: Date
): Promise<{ ok: boolean; detail: string }> {
  const sessionDate = parseSessionDateUtc(session);
  const effective = await loadEffectiveScanUniverse(prisma, now);
  const ids = [
    ...new Set(
      effective.symbols.filter((s) => !isSmokeProductionSymbol(s.symbol)).map((s) => s.symbolId)
    ),
  ];
  const withBar =
    ids.length === 0
      ? 0
      : await prisma.stockDailyBar.count({ where: { date: sessionDate, symbolId: { in: ids } } });
  const state = evaluateImportState(session, {
    benchmarkSession: session,
    benchmarkHasSession: true,
    universeSize: ids.length,
    universeWithBarOnSession: withBar,
    scanCompletedForSession: false,
  });
  return {
    ok: state.equityCurrent,
    detail: `${withBar} of ${ids.length} universe symbols have a bar on ${session} (${state.missingSymbols} missing, ${state.missingAllowed} allowed)`,
  };
}

/**
 * True when the session is STARTED and a run already stored decisions or orders
 * for it. The runner never skips such a session: it has to be resumed and
 * closed out, or its fills stay without a close-out and a snapshot.
 */
export async function sessionHasBegun(prisma: PrismaClient, session: string): Promise<boolean> {
  const sessionDate = parseSessionDateUtc(session);
  const row = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate }, select: { status: true } });
  if (row?.status !== "STARTED") return false;
  const [decisions, orders] = await Promise.all([
    prisma.agentDecision.count({ where: { sessionDate } }),
    prisma.paperOrder.count({ where: { sessionDate } }),
  ]);
  return decisions > 0 || orders > 0;
}

/**
 * Anything the simulation has already recorded for a day after the session.
 * Normally nothing: the ledger keeps the order. This is the net under it, for a
 * ledger that is wrong or was edited.
 */
export async function simulationStateAhead(
  prisma: PrismaClient,
  session: string
): Promise<string | null> {
  const after = { gt: parseSessionDateUtc(session) };
  const [orders, opened, closed, marked] = await Promise.all([
    prisma.paperOrder.count({ where: { sessionDate: after } }),
    prisma.paperPosition.count({ where: { openedAt: after } }),
    prisma.paperPosition.count({ where: { closedAt: after } }),
    prisma.paperPosition.count({ where: { lastMarkedSession: after } }),
  ]);
  const parts = [
    orders > 0 ? `${orders} paper order(s)` : null,
    opened > 0 ? `${opened} position(s) opened` : null,
    closed > 0 ? `${closed} position(s) closed` : null,
    marked > 0 ? `${marked} position(s) marked` : null,
  ].filter((p): p is string => p != null);
  return parts.length > 0 ? `${parts.join(", ")} dated after ${session}` : null;
}
