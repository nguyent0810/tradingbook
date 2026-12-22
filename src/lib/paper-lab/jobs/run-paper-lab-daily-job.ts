import type { PrismaClient } from "@/generated/prisma/client";
import { executeValidatedDecision, markPositionsAndDetectExits } from "@/lib/paper-lab/engine/paper-trading-engine";
import { AgentDecisionOutputSchema } from "@/lib/paper-lab/types/agent-decision.schema";
import { computePortfolioState, snapshotAllPortfolios } from "@/lib/paper-lab/portfolio/portfolio-service";
import {
  computeAgentPerformance,
  computeAndPersistRankings,
  persistAgentPerformanceDaily,
} from "@/lib/paper-lab/performance/metrics";
import { runMockAgentsForSession } from "@/lib/paper-lab/agents/agent-runner";
import {
  buildContextBundlesForUniverse,
  resolvePaperLabUniverse,
} from "@/lib/paper-lab/context/build-market-context-bundle";
import { classifyRegimeForSession, persistRegimeSnapshot } from "@/lib/lab/regime/classify-regime";
import { assertSessionReady } from "@/lib/paper-lab/job-guards";
import { getPaperLabExecutionMode } from "@/lib/paper-lab/llm-config";
import { PAPER_CONTEXT_SCHEMA_VERSION } from "@/lib/paper-lab/constants";
import { parseSessionDateUtc } from "@/lib/market/session-date";
import { runPendingSessions, type SessionOutcome } from "@/lib/paper-lab/jobs/session-runner";
import {
  PAPER_LAB_DAILY_JOB_NAME,
  claimSession,
  completeSession,
  listPendingSessions,
  sessionEquityCoverage,
  simulationStateAhead,
  skipSession,
} from "@/lib/paper-lab/jobs/session-ledger";

export type PaperLabDailyJobResult =
  | { ok: true; summary: Record<string, unknown> }
  | { ok: false; error: string };

async function loadSessionBars(
  prisma: PrismaClient,
  sessionDate: Date,
  symbols: string[]
): Promise<Map<string, { low: number; high: number; close: number }>> {
  const marks = new Map<string, { low: number; high: number; close: number }>();
  for (const symbol of symbols) {
    const bar = await prisma.stockDailyBar.findFirst({
      where: { symbol: { symbol }, date: sessionDate },
    });
    if (bar) {
      marks.set(symbol, { low: bar.low, high: bar.high, close: bar.close });
    }
  }
  return marks;
}

/** Why a session had nothing for the agents to look at. */
export type EmptySessionReason =
  | "no_scan_run_on_or_before_session"
  | "scan_has_no_candidates_and_no_open_positions"
  | "no_bundles_built";

/** What one processed session did. Stored on its ledger row and in the job log. */
export type PaperLabSessionSummary = {
  sessionDate: string;
  /** Symbols looked at: held first, then scan candidates. */
  symbols: number;
  heldSymbols: number;
  candidateSymbols: number;
  /** Session of the scan the candidates came from; null when there was no scan. */
  universeScanSession: string | null;
  /** True when that scan belongs to an earlier session than this one. */
  universeBorrowed: boolean;
  /** Held symbols with no bar on the session: not checked against stop or target. */
  heldWithoutBar: string[];
  bundlesBuilt: number;
  decisionsCreated: number;
  exitsClosed: number;
  /**
   * No agent was shown anything: no bundle was built and nothing was decided.
   * The session still counts as processed (snapshots and metrics are written).
   */
  empty: boolean;
  emptyReason: EmptySessionReason | null;
  /** This run continued a session an earlier run had left unfinished. */
  resumed: boolean;
  contextSchemaVersion: string;
  regime: unknown;
  executionMode: unknown;
  /** One line per failure, "<agent slug>: <message>". */
  errors: string[];
  errorCount: number;
  /**
   * Agents whose run threw part-way through this session. Such an agent may
   * have decided on some of its symbols and not the rest; the session is still
   * COMPLETED and that agent is not run again for it.
   */
  agentsWithErrors: string[];
};

/** The agents, in order and without repeats, that reported at least one error. */
export function agentsLeftUnfinished(
  runs: readonly { slug: string; errors: readonly string[] }[]
): string[] {
  return [...new Set(runs.filter((r) => r.errors.length > 0).map((r) => r.slug))];
}

export function emptySessionReason(input: {
  hasScan: boolean;
  symbols: number;
  bundlesBuilt: number;
  decisionsCreated: number;
}): EmptySessionReason | null {
  if (input.bundlesBuilt > 0 || input.decisionsCreated > 0) return null;
  if (input.symbols === 0) {
    return input.hasScan
      ? "scan_has_no_candidates_and_no_open_positions"
      : "no_scan_run_on_or_before_session";
  }
  return "no_bundles_built";
}

/**
 * Processes ONE session, start to finish. Only called by the session runner,
 * which guarantees no later session has been processed: every read of "open
 * positions" or "cash" below relies on that.
 */
export async function processPaperLabSession(
  prisma: PrismaClient,
  sessionDate: Date,
  ctx: { resumed: boolean }
): Promise<PaperLabSessionSummary> {
  const regimeSnapshot = await classifyRegimeForSession(prisma, sessionDate);
  await persistRegimeSnapshot(prisma, regimeSnapshot);

  const universe = await resolvePaperLabUniverse(prisma, sessionDate);
  const symbols = universe.symbols;
  const barMarks = await loadSessionBars(prisma, sessionDate, symbols);
  const heldWithoutBar = universe.heldSymbols.filter((s) => !barMarks.has(s));
  const closeMarks = new Map([...barMarks.entries()].map(([s, b]) => [s, b.close]));

  const agents = await prisma.paperAgent.findMany({
    where: { active: true, slug: { not: "cio" } },
    include: { portfolio: true },
  });

  let decisionsCreated = 0;
  let bundlesBuilt = 0;
  const errors: string[] = [];
  const agentRuns: { slug: string; errors: string[] }[] = [];

  for (const agent of agents) {
    if (!agent.portfolio) continue;
    const bundles = await buildContextBundlesForUniverse(
      prisma,
      sessionDate,
      agent.id,
      universe.bundleSymbols
    );
    bundlesBuilt = Math.max(bundlesBuilt, bundles.length);
    const run = await runMockAgentsForSession(prisma, sessionDate, bundles, [agent.slug]);
    decisionsCreated += run.decisionsCreated;
    errors.push(...run.errors);
    agentRuns.push({ slug: agent.slug, errors: run.errors });

    const decisions = await prisma.agentDecision.findMany({
      where: { agentId: agent.id, sessionDate },
      include: { output: true, order: true },
      // Deterministic insertion order so rotation's laggard REDUCE/EXIT executes
      // before its funding BUY. Insertion order is what the legacy path already
      // relied on implicitly, so this does not change legacy behavior.
      orderBy: { createdAt: "asc" },
    });

    for (const dec of decisions) {
      if (dec.order) continue;

      const raw = dec.output?.payload;
      const parsed = AgentDecisionOutputSchema.safeParse(raw);
      if (!parsed.success) continue;
      if (["HOLD"].includes(parsed.data.action)) continue;

      const bar = barMarks.get(dec.symbol);
      if (!bar) continue;

      const state = await computePortfolioState(prisma, agent.portfolio.id, closeMarks);
      const newToday = await prisma.paperOrder.count({
        where: {
          portfolioId: agent.portfolio.id,
          sessionDate,
          side: "BUY",
          status: "FILLED",
        },
      });
      const hasOpen = await prisma.paperPosition.findFirst({
        where: {
          portfolioId: agent.portfolio.id,
          symbol: dec.symbol,
          status: { in: ["OPEN", "PARTIAL"] },
        },
      });

      const bundle = bundles.find((b) => b.symbol === dec.symbol);

      await executeValidatedDecision(prisma, {
        portfolioId: agent.portfolio.id,
        agentDbId: agent.id,
        decisionDbId: dec.id,
        decision: parsed.data,
        sessionDate,
        bar,
        validationCtx: {
          navVnd: state.navVnd,
          cashVnd: state.cashVnd,
          currentExposureVnd: state.investedVnd,
          openPositionCount: state.openPositionCount,
          newPositionsToday: newToday,
          hasOpenPositionOnSymbol: !!hasOpen,
          tradable: bundle?.liquidity.tradable ?? true,
          prevCloseKVnd: bundle?.price.prevCloseKVnd ?? null,
          sessionCloseKVnd: bar.close,
        },
      });
    }
  }

  // An exit that was due and could not be written is an error of the session.
  const exitsClosed = await markPositionsAndDetectExits(prisma, sessionDate, barMarks, errors);
  await snapshotAllPortfolios(prisma, sessionDate, closeMarks);

  const metricsList = [];
  for (const agent of agents) {
    if (!agent.portfolio) continue;
    const state = await computePortfolioState(prisma, agent.portfolio.id, closeMarks);
    const metrics = await computeAgentPerformance(prisma, agent.id, sessionDate, state.navVnd);
    await persistAgentPerformanceDaily(prisma, agent.id, sessionDate, metrics);
    metricsList.push(metrics);
  }

  await computeAndPersistRankings(prisma, sessionDate, metricsList);

  const emptyReason = emptySessionReason({
    hasScan: universe.scan != null,
    symbols: symbols.length,
    bundlesBuilt,
    decisionsCreated,
  });
  const summary: PaperLabSessionSummary = {
    sessionDate: sessionDate.toISOString().slice(0, 10),
    symbols: symbols.length,
    heldSymbols: universe.heldSymbols.length,
    candidateSymbols: universe.candidateSymbols.length,
    universeScanSession: universe.scan?.session ?? null,
    universeBorrowed: universe.scan?.borrowed ?? false,
    heldWithoutBar,
    bundlesBuilt,
    decisionsCreated,
    exitsClosed,
    empty: emptyReason != null,
    emptyReason,
    resumed: ctx.resumed,
    contextSchemaVersion: PAPER_CONTEXT_SCHEMA_VERSION,
    regime: regimeSnapshot.labels,
    executionMode: getPaperLabExecutionMode(),
    errors,
    errorCount: errors.length,
    agentsWithErrors: agentsLeftUnfinished(agentRuns),
  };

  return summary;
}

/**
 * Marks the session COMPLETED in the ledger, THEN writes its row in the job
 * log. In that order a run that dies between the two leaves a finished session
 * with no log row, which costs the ops page one line. The other way round it
 * left a log row saying "completed" for a session whose ledger row was still
 * STARTED.
 *
 * Returns null, or a warning when the ledger row was completed but the log row
 * could not be written.
 *
 * `contextJson.sessionDate` is what the ops page and lab telemetry look for;
 * the message says plainly when nothing was evaluated.
 */
export async function recordSessionCompleted(
  prisma: PrismaClient,
  session: string,
  summary: PaperLabSessionSummary,
  now: Date
): Promise<string | null> {
  await completeSession(prisma, session, summary, now, summary.contextSchemaVersion);
  // From here the session IS completed. A log row that cannot be written must
  // not turn it into a failure: the runner would report "failed, will be
  // resumed" for a session the ledger already holds as COMPLETED.
  try {
    await prisma.systemLog.create({
      data: {
        jobName: PAPER_LAB_DAILY_JOB_NAME,
        level: "info",
        message: summary.empty
          ? `Paper lab daily job completed with nothing to evaluate (${summary.emptyReason})`
          : "Paper lab daily job completed",
        contextJson: summary as unknown as object,
      },
    });
    return null;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `Session ${session} completed, but its job log row could not be written: ${reason}`;
  }
}

/**
 * The daily job: every session with a VNINDEX bar that has not been finished,
 * oldest first (rules in session-runner.ts). Safe to call any number of times
 * and from overlapping invocations.
 */
export async function runPaperLabDailyJob(
  prisma: PrismaClient,
  options?: { now?: () => Date }
): Promise<PaperLabDailyJobResult> {
  const now = options?.now ?? (() => new Date());
  const readiness = await assertSessionReady(prisma);
  if (!readiness.ok) {
    return { ok: false, error: readiness.error };
  }

  const logWarnings: string[] = [];

  const outcomes = await runPendingSessions<PaperLabSessionSummary>({
    clock: () => now().getTime(),
    pendingSessions: () => listPendingSessions(prisma),
    coverage: (session) => sessionEquityCoverage(prisma, session, now()),
    stateAhead: (session) => simulationStateAhead(prisma, session),
    claim: (session) => claimSession(prisma, session, now()),
    process: (session, ctx) => processPaperLabSession(prisma, parseSessionDateUtc(session), ctx),
    complete: async (session, summary) => {
      const warning = await recordSessionCompleted(prisma, session, summary, now());
      if (warning) logWarnings.push(warning);
    },
    skip: (session, reason, detail) => skipSession(prisma, session, reason, detail, now()),
  });

  const failed = outcomes.find((o) => o.outcome === "failed");
  if (failed && failed.outcome === "failed") {
    await prisma.systemLog.create({
      data: {
        jobName: PAPER_LAB_DAILY_JOB_NAME,
        level: "error",
        message: `Paper lab session ${failed.session} failed and will be resumed: ${failed.error}`,
        contextJson: { failedSession: failed.session, error: failed.error },
      },
    });
    return { ok: false, error: `Session ${failed.session} failed: ${failed.error}` };
  }

  return {
    ok: true,
    summary: {
      ...summarizeRun(outcomes, readiness),
      // Sessions that completed but left no row in the job log (the ops page reads that log).
      ...(logWarnings.length > 0 ? { logWarnings } : {}),
    },
  };
}

/**
 * The HTTP/CLI answer. The newest completed session's figures stay at the top
 * level, where callers have always read them; `sessions` lists every session
 * this run touched or left waiting.
 */
export function summarizeRun(
  outcomes: SessionOutcome<PaperLabSessionSummary>[],
  readiness: { sessionDate: Date; staleWarning: string | null }
): Record<string, unknown> {
  const completed = outcomes.filter(
    (o): o is Extract<SessionOutcome<PaperLabSessionSummary>, { outcome: "completed" }> =>
      o.outcome === "completed"
  );
  const newest = completed.at(-1)?.summary ?? null;
  return {
    ...(newest ?? { sessionDate: readiness.sessionDate.toISOString().slice(0, 10) }),
    staleWarning: readiness.staleWarning,
    sessionsCompleted: completed.length,
    /** True when this run processed no session at all (nothing pending, waiting, or busy). */
    nothingProcessed: completed.length === 0,
    sessions: outcomes.map((o) =>
      o.outcome === "completed"
        ? {
            session: o.session,
            outcome: o.outcome,
            resumed: o.resumed,
            empty: o.summary.empty,
            emptyReason: o.summary.emptyReason,
            decisionsCreated: o.summary.decisionsCreated,
            exitsClosed: o.summary.exitsClosed,
            errorCount: o.summary.errorCount,
            agentsWithErrors: o.summary.agentsWithErrors,
          }
        : o
    ),
  };
}
