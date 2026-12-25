import type { PrismaClient } from "@/generated/prisma/client";
import {
  executeValidatedDecision,
  markPositionsAndDetectExits,
  type BlockedExit,
} from "@/lib/paper-lab/engine/paper-trading-engine";
import {
  applyCorporateActions, loadAppliedCorporateActions,
  type AppliedCorporateAction,
  type NotAdjustedPosition,
  type CorporateActionStep,
} from "@/lib/paper-lab/engine/corporate-actions";
import type { SessionBar } from "@/lib/paper-lab/engine/fill-constraints";
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";
import { isDnaEngineEnabled, DNA_ENGINE_ENV } from "@/lib/paper-lab/dna/dna-engine-flag";
import { paperLabMarketGates } from "@/lib/paper-lab/dna/market-gates";
import {
  FREE_UNIVERSE_ENV,
  agentsWithoutCandidateOrder,
  buildAgentSessionView,
  isFreeUniverseEnabled,
  loadFreeUniverseSession,
  marketBarCoverage,
  scannerViewFor,
  type ScannerView,
} from "@/lib/paper-lab/free-universe/free-universe-session";
import { heldAdjustmentLookup, heldAdjustmentReads } from "@/lib/paper-lab/free-universe/held-adjustments";
import { AgentDecisionOutputSchema } from "@/lib/paper-lab/types/agent-decision.schema";
import { computePortfolioState, snapshotAllPortfolios } from "@/lib/paper-lab/portfolio/portfolio-service";
import { loadMarksWithoutClose, loadUnadjustedMarks, type MarkOverrides, type PositionValuation } from "@/lib/paper-lab/portfolio/position-valuation";
import {
  computeAgentPerformance,
  computeAndPersistRankings,
  persistAgentPerformanceDaily,
} from "@/lib/paper-lab/performance/metrics";
import { runMockAgentsForSession, type UnwrittenDecision } from "@/lib/paper-lab/agents/agent-runner";
import {
  buildContextBundlesForUniverse,
  resolvePaperLabUniverse,
} from "@/lib/paper-lab/context/build-market-context-bundle";
import { classifyRegimeForSession, persistRegimeSnapshot } from "@/lib/lab/regime/classify-regime";
import { assertSessionReady } from "@/lib/paper-lab/job-guards";
import { getPaperLabExecutionMode } from "@/lib/paper-lab/llm-config";
import { PAPER_CONTEXT_SCHEMA_VERSION, PAPER_FREE_UNIVERSE_VERSION } from "@/lib/paper-lab/constants";
import { parseSessionDateUtc } from "@/lib/market/session-date";
import { SessionLostError, runPendingSessions, type SessionOutcome } from "@/lib/paper-lab/jobs/session-runner";
import {
  PAPER_LAB_DAILY_JOB_NAME,
  claimSessionOwned,
  completeSession,
  listPendingSessions,
  sessionEquityCoverage,
  sessionHasBegun,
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
  | "no_bundles_built"
  /** Free universe: no stock passed any agent's own rule and nothing was held. */
  | "no_symbol_passed_any_agent_rule";

/** What one processed session did. Stored on its ledger row and in the job log. */
export type PaperLabSessionSummary = {
  sessionDate: string;
  /**
   * "scan": the agents chose from the scanner's candidates. "free": from every
   * stock with a bar on the session (free-universe-session.ts).
   */
  universeMode: "scan" | "free";
  /** Symbols looked at: held first, then candidates. */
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
  /**
   * "<agent slug>: <symbol>" for every decision that was made and could not be
   * stored. Empty on every session that was completed in the ordinary way: a
   * session with such decisions is NOT completed, it is left to be resumed.
   * Non-empty only when the session was completed anyway, on its
   * MAX_DECISION_WRITE_FAILURES-th run that could not store them. `errors` then
   * has a line starting "GAVE UP:".
   */
  decisionsNotWritten: string[];
  /**
   * Runs of this session that ended on a decision that could not be stored.
   * 0 on an ordinary session; 1 or 2 when it took a resumed run to store them
   * all; MAX_DECISION_WRITE_FAILURES when it gave up.
   */
  decisionWriteFailures: number;
  /**
   * Stop or target exits that were due and that the session did not allow (it
   * closed at the floor, or the holding was over a tenth of the matched volume).
   * Each stays on its position and is tried again on the next session.
   */
  blockedExits: BlockedExit[];
  /** Free universe only. */
  freeUniverse?: {
    /** Stocks with a bar on the session: what every agent chose from. */
    screenedSymbols: number;
    marketGates: { gate1BlocksEntries: boolean; trendRegimeGates: boolean };
    /**
     * Per agent: stocks that passed its rule, how many of those the session
     * could have filled its largest order in, candidates it was shown, symbols it held.
     */
    agents: Record<string, { qualifying: number; fillable: number; shown: number; held: number }>;
    /**
     * Held symbols whose price was adjusted since the position's price was last
     * set (ex-rights, split, dividend), and where the factor was read from. One
     * entry per distinct factor: positions opened on different days can differ.
     */
    heldWithAdjustment: { symbol: string; factor: number; source: CorporateActionStep["source"] }[];
    /** Positions rescaled for those adjustments before the session was traded. */
    corporateActionsApplied: AppliedCorporateAction[];
    /**
     * Held positions an adjustment could NOT be put on. They stayed in the old
     * price and the session did not trade them: no decision of the agent on the
     * symbol was executed and no stop or target was checked.
     */
    positionsNotAdjusted: (Pick<NotAdjustedPosition, "agentSlug" | "symbol" | "positionId" | "factor" | "why"> & {
      /**
       * How the position was valued in the session's snapshot and NAV, and at
       * what mark (thousand VND, in the price the position is still in). An
       * estimate: see position-valuation.ts. Absent on a summary from before it.
       */
      valuation?: PositionValuation;
      markKvnd?: number;
    })[];
    /** Active agents the free universe cannot serve (no DNA or no candidate order). */
    agentsWithoutOrder: string[];
  };
};

/** The agents, in order and without repeats, that reported at least one error. */
/**
 * How many runs of a session may end on "a decision could not be stored"
 * before the session is completed without it. The session blocks every later
 * one while it waits, so a write that fails every time must not hold the lab
 * for good. Counted on its own (`decisionWriteFailures`), not with the ledger's
 * `attempts`, which also counts runs that died for any other reason.
 */
export const MAX_DECISION_WRITE_FAILURES = 3;

/** `failures` includes the run that is asking. */
export function unwrittenDecisionsVerdict(failures: number, notWritten: number): "none" | "resume" | "give_up" {
  if (notWritten === 0) return "none";
  return failures < MAX_DECISION_WRITE_FAILURES ? "resume" : "give_up";
}

/**
 * An agent's decisions are executed only when ALL of them are stored.
 *
 * Executing the ones that were stored and failing the session afterwards loses
 * the others without a trace: the run that resumes the session builds the
 * agent's view from a portfolio the fills have already changed, the symbol
 * whose decision was not stored may no longer be in that view, nothing decides
 * on it, and the session completes. So an agent with a decision missing
 * executes nothing; the resumed run sees the portfolio the first run saw,
 * stores what is missing, and executes then.
 *
 * The exception is the run that gives up (`lastTry`): it completes the session,
 * so it executes what there is.
 */
export function mayExecute(run: { decisionsNotWritten: readonly unknown[] }, gate: { lastTry: boolean }): boolean {
  return run.decisionsNotWritten.length === 0 || gate.lastTry;
}

export type DecisionWriteGate = {
  /** Runs of this session that already ended on a decision that could not be stored. */
  failuresBefore: number;
  /** One more such failure and the session is completed without the decision. */
  lastTry: boolean;
  /**
   * "<slug>: <symbol>" of the decisions the session has been given up on, as
   * recorded on its ledger row (by this run, or by a run that died after
   * recording them). Only ever non-empty on the last try.
   */
  givenUp: string[];
  /**
   * The ledger row's `attempts` as this run's own claim wrote it
   * (claimSessionOwned). A run that takes the session over raises it, so a
   * write conditional on it is refused once this run no longer owns the
   * session. null: no claim was passed (nothing is conditional).
   */
  claimAttempts: number | null;
};

/** Kept on the session's ledger row while it is STARTED (its summary column is not used until it completes). */
type WaitingForDecisions = { decisionWriteFailures?: number; gaveUp?: boolean; decisionsNotWritten?: string[] };

/**
 * @param claimAttempts the `attempts` of the claim this run holds. NOT read
 *   from the row here: by the time of this read the row may already be that of
 *   a run that took the session over, and its value would let this run write
 *   as the owner. If the row no longer carries the claim's value, this run has
 *   lost the session and stops.
 */
export async function readDecisionWriteGate(
  prisma: PrismaClient,
  sessionDate: Date,
  claimAttempts: number | null = null
): Promise<DecisionWriteGate> {
  const row = await prisma.paperLabSessionRun.findUnique({
    where: { sessionDate },
    select: { status: true, summaryJson: true, attempts: true },
  });
  if (claimAttempts != null && row != null && row.attempts !== claimAttempts) {
    throw new SessionLostError(
      `the session's ledger row is no longer this run's (claimed at attempt ${claimAttempts}, now at ${row.attempts}): this run stops`
    );
  }
  const kept = row?.status === "STARTED" ? ((row.summaryJson ?? {}) as WaitingForDecisions) : {};
  const failuresBefore =
    typeof kept.decisionWriteFailures === "number" && kept.decisionWriteFailures > 0 ? kept.decisionWriteFailures : 0;
  const givenUp =
    kept.gaveUp === true && Array.isArray(kept.decisionsNotWritten)
      ? kept.decisionsNotWritten.filter((n): n is string => typeof n === "string")
      : [];
  return {
    failuresBefore,
    lastTry: failuresBefore + 1 >= MAX_DECISION_WRITE_FAILURES,
    givenUp,
    claimAttempts,
  };
}

/**
 * Writes what the session is waiting on to its ledger row, but only while this
 * run still owns the session.
 *
 * The whole value is written from this run's memory. A run that was slow enough
 * to be taken over (15 minutes) and then carried on would otherwise overwrite
 * what the run that took over had recorded, and the other way round. So the
 * update also asks for the `attempts` this run read after its claim; the
 * take-over raised it. No row matched means this run has lost the session: it
 * stops here, before it executes or closes out anything more.
 */
async function writeWaitingState(
  prisma: PrismaClient,
  sessionDate: Date,
  gate: DecisionWriteGate,
  value: WaitingForDecisions
): Promise<void> {
  const written = await prisma.paperLabSessionRun.updateMany({
    where: {
      sessionDate,
      status: "STARTED",
      ...(gate.claimAttempts == null ? {} : { attempts: gate.claimAttempts }),
    },
    data: { summaryJson: value },
  });
  if (written.count === 0) {
    throw new SessionLostError(
      `the session's ledger row is no longer this run's (it was taken over by another run, or finished): this run stops without recording or executing anything more`
    );
  }
}

/**
 * On the last try, BEFORE an agent with a decision missing executes: the
 * giving-up is written on the session's ledger row.
 *
 * The order matters. Executed first and recorded afterwards, a run that died in
 * between would leave an agent that "has begun executing": the next run passes
 * it over (hasBegunExecuting), sees no decision fail, and completes the session
 * with neither the GAVE UP line nor the list of what is missing. Recorded
 * first, the next run reads the list back and the summary carries it.
 *
 * An agent that decides again on a later run replaces its own entries: what it
 * stored this time is no longer missing.
 */
export async function recordGivingUp(
  prisma: PrismaClient,
  sessionDate: Date,
  gate: DecisionWriteGate,
  agentSlug: string,
  notWritten: readonly UnwrittenDecision[]
): Promise<void> {
  if (!gate.lastTry) return;
  const others = gate.givenUp.filter((n) => !n.startsWith(`${agentSlug}: `));
  if (notWritten.length === 0 && others.length === gate.givenUp.length) return;
  gate.givenUp = [...others, ...notWritten.map((n) => `${n.agentSlug}: ${n.symbol}`)];
  await writeWaitingState(prisma, sessionDate, gate, {
    decisionWriteFailures: gate.failuresBefore,
    gaveUp: true,
    decisionsNotWritten: gate.givenUp,
  });
}

/**
 * A new run of the session decides nothing more for an agent that has begun to
 * execute: its decisions were complete when execution began (mayExecute), and
 * its portfolio is no longer the one they were made on.
 */
export async function hasBegunExecuting(prisma: PrismaClient, portfolioId: string, sessionDate: Date): Promise<boolean> {
  return (await prisma.paperOrder.count({ where: { portfolioId, sessionDate, decisionId: { not: null } } })) > 0;
}

const NOTHING_DECIDED = { decisionsCreated: 0, errors: [] as string[], decisionsNotWritten: [] as UnwrittenDecision[] };

/**
 * Called after every agent has decided, and BEFORE the session is closed out.
 * A decision that could not be stored fails the session here: its ledger row
 * stays STARTED (with the count of such failures on it), the job answers
 * ok: false, later sessions wait, and the next run (15 minutes or more later)
 * resumes it. The agents concerned have executed nothing (mayExecute); the
 * resumed run stores what is missing, executes, and closes the session out,
 * once.
 *
 * On the MAX_DECISION_WRITE_FAILURES-th such failure the session is completed
 * without those decisions; its summary says so (`decisionsNotWritten`,
 * `decisionWriteFailures`, and a line in `errors`).
 */
export async function stopForUnwrittenDecisions(
  prisma: PrismaClient,
  sessionDate: Date,
  notWritten: UnwrittenDecision[],
  gate: DecisionWriteGate,
  errors: string[]
): Promise<{ decisionsNotWritten: string[]; decisionWriteFailures: number }> {
  // On the last try the list is the one on the ledger row (recordGivingUp): it
  // also holds what a run that died after recording it had given up on, which
  // this run did not see fail.
  const names = gate.lastTry ? gate.givenUp : notWritten.map((n) => `${n.agentSlug}: ${n.symbol}`);
  if (names.length === 0) return { decisionsNotWritten: [], decisionWriteFailures: gate.failuresBefore };
  const failures = gate.failuresBefore + 1;
  if (unwrittenDecisionsVerdict(failures, names.length) === "resume") {
    await writeWaitingState(prisma, sessionDate, gate, { decisionWriteFailures: failures, decisionsNotWritten: names });
    throw new Error(
      `${names.length} decision(s) could not be stored (${names.join(", ")}; first error: ${notWritten[0]?.message ?? "unknown"}). ` +
        `Nothing of those agents was executed; the session is not closed out and stays STARTED ` +
        `(failure ${failures} of ${MAX_DECISION_WRITE_FAILURES}); the next run resumes it`
    );
  }
  errors.push(
    `GAVE UP: ${names.length} decision(s) could not be stored in ${failures} runs of the session (${names.join(", ")}); the session was completed WITHOUT them`
  );
  return { decisionsNotWritten: names, decisionWriteFailures: failures };
}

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

type SessionAgent = { id: string; slug: string; portfolio: { id: string } };

/**
 * Turns one agent's decisions of the session into orders, oldest first.
 *
 * Once each: a decision that already has an order (filled or refused) is passed
 * over, and an order is written in the same transaction as its fill, so a
 * session that is run again executes exactly the decisions that had none.
 *
 * @param free free universe only: tradability is recorded, not applied, and
 *             what the scanner would have said is stored with each buy.
 */
export async function executeAgentDecisions(
  prisma: PrismaClient,
  p: {
    agent: SessionAgent;
    sessionDate: Date;
    bundles: MarketContextBundle[];
    barMarks: Map<string, SessionBar>;
    closeMarks: Map<string, number>;
    free?: { scannerView: (symbol: string) => ScannerView | null };
    /**
     * Symbols this agent holds in the price of before an adjustment that could
     * not be put on the position: nothing is traded on them this session.
     */
    notAdjustedSymbols?: ReadonlySet<string>;
    /** Estimates (position-valuation.ts): the NAV the orders are sized on is the NAV that is written. */
    markOverrides?: MarkOverrides;
  }
): Promise<void> {
  const { agent, sessionDate, bundles, barMarks, closeMarks } = p;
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
    if (p.notAdjustedSymbols?.has(dec.symbol)) continue;

    const raw = dec.output?.payload;
    const parsed = AgentDecisionOutputSchema.safeParse(raw);
    if (!parsed.success) continue;
    if (["HOLD"].includes(parsed.data.action)) continue;

    if (p.free && ["BUY", "ADD"].includes(parsed.data.action) && dec.scannerView == null) {
      const view = p.free.scannerView(dec.symbol);
      if (view) {
        await prisma.agentDecision.update({ where: { id: dec.id }, data: { scannerView: view } });
      }
    }

    const bar = barMarks.get(dec.symbol);
    if (!bar) continue;

    const state = await computePortfolioState(prisma, agent.portfolio.id, closeMarks, p.markOverrides);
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
        tradable: p.free ? true : (bundle?.liquidity.tradable ?? true),
        prevCloseKVnd: bundle?.price.prevCloseKVnd ?? null,
        sessionCloseKVnd: bar.close,
        ceilingKVnd: bar.ceilingKvnd ?? null,
        floorKVnd: bar.floorKvnd ?? null,
      },
    });
  }
}

/**
 * Exits that were due on an earlier session and could not be filled then are
 * tried first, before any agent decides: the position is for sale, and an
 * agent's ADD must not land on it nor its EXIT replace the reason it is leaving
 * for. One that still cannot be filled stays pending (the engine then refuses
 * buys into it and keeps its reason on any sale).
 */
async function settlePendingExits(
  prisma: PrismaClient,
  p: {
    sessionDate: Date;
    barMarks: Map<string, SessionBar>;
    errors: string[];
    skipPositionIds?: ReadonlySet<string>;
  }
): Promise<{ exitsClosed: number; blockedExits: BlockedExit[] }> {
  const blockedExits: BlockedExit[] = [];
  const exitsClosed = await markPositionsAndDetectExits(prisma, p.sessionDate, p.barMarks, p.errors, blockedExits, {
    skipPositionIds: p.skipPositionIds,
    only: "pending",
  });
  return { exitsClosed, blockedExits };
}

/** Stops and targets, snapshots, metrics and rankings: the same for both universes. */
async function closeOutSession(
  prisma: PrismaClient,
  p: {
    sessionDate: Date;
    agents: { id: string; portfolio: { id: string } | null }[];
    barMarks: Map<string, SessionBar>;
    closeMarks: Map<string, number>;
    errors: string[];
    skipPositionIds?: ReadonlySet<string>;
    /** Estimates: positions with no bar on the session, or that an adjustment could not be put on. */
    markOverrides?: MarkOverrides;
    /** What settlePendingExits already did on this session. */
    pendingFirst: { exitsClosed: number; blockedExits: BlockedExit[] };
  }
): Promise<{ exitsClosed: number; blockedExits: BlockedExit[] }> {
  const blockedExits: BlockedExit[] = [...p.pendingFirst.blockedExits];
  // An exit that was due and could not be written is an error of the session.
  const exitsClosed = p.pendingFirst.exitsClosed + await markPositionsAndDetectExits(
    prisma,
    p.sessionDate,
    p.barMarks,
    p.errors,
    blockedExits,
    { skipPositionIds: p.skipPositionIds }
  );
  // The snapshot and the performance row take the NAV from the same valuation.
  await snapshotAllPortfolios(prisma, p.sessionDate, p.closeMarks, p.markOverrides);

  const metricsList = [];
  for (const agent of p.agents) {
    if (!agent.portfolio) continue;
    const state = await computePortfolioState(prisma, agent.portfolio.id, p.closeMarks, p.markOverrides);
    const metrics = await computeAgentPerformance(prisma, agent.id, p.sessionDate, state.navVnd);
    await persistAgentPerformanceDaily(prisma, agent.id, p.sessionDate, metrics);
    metricsList.push(metrics);
  }

  await computeAndPersistRankings(prisma, p.sessionDate, metricsList);
  return { exitsClosed, blockedExits };
}

/**
 * Processes ONE session, start to finish. Only called by the session runner,
 * which guarantees no later session has been processed: every read of "open
 * positions" or "cash" below relies on that.
 */
export async function processPaperLabSession(
  prisma: PrismaClient,
  sessionDate: Date,
  ctx: { resumed: boolean; claimAttempts?: number | null }
): Promise<PaperLabSessionSummary> {
  const regimeSnapshot = await classifyRegimeForSession(prisma, sessionDate);
  await persistRegimeSnapshot(prisma, regimeSnapshot);

  if (isFreeUniverseEnabled()) {
    return processFreeUniverseSession(prisma, sessionDate, ctx, regimeSnapshot.labels);
  }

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
  const notWritten: UnwrittenDecision[] = [];
  const writeGate = await readDecisionWriteGate(prisma, sessionDate, ctx.claimAttempts ?? null);

  // Held positions with no bar keep the mark of the session before.
  const markOverrides = await loadMarksWithoutClose(prisma, sessionDate, closeMarks);

  const pendingFirst = await settlePendingExits(prisma, { sessionDate, barMarks, errors });

  for (const agent of agents) {
    if (!agent.portfolio) continue;
    const bundles = await buildContextBundlesForUniverse(
      prisma,
      sessionDate,
      agent.id,
      universe.bundleSymbols,
      closeMarks,
      markOverrides
    );
    bundlesBuilt = Math.max(bundlesBuilt, bundles.length);
    const run = (await hasBegunExecuting(prisma, agent.portfolio.id, sessionDate))
      ? NOTHING_DECIDED
      : await runMockAgentsForSession(prisma, sessionDate, bundles, [agent.slug]);
    decisionsCreated += run.decisionsCreated;
    errors.push(...run.errors);
    agentRuns.push({ slug: agent.slug, errors: run.errors });
    notWritten.push(...run.decisionsNotWritten);
    // All of the agent's decisions, or none of them (see mayExecute).
    if (!mayExecute(run, writeGate)) continue;
    // Giving up is written down before anything of the agent is executed.
    if (run !== NOTHING_DECIDED) await recordGivingUp(prisma, sessionDate, writeGate, agent.slug, run.decisionsNotWritten);

    await executeAgentDecisions(prisma, {
      agent: { id: agent.id, slug: agent.slug, portfolio: agent.portfolio },
      sessionDate,
      bundles,
      barMarks,
      closeMarks,
      markOverrides,
    });
  }

  const { decisionsNotWritten, decisionWriteFailures } = await stopForUnwrittenDecisions(prisma, sessionDate, notWritten, writeGate, errors);

  const { exitsClosed, blockedExits } = await closeOutSession(prisma, {
    sessionDate,
    agents,
    barMarks,
    closeMarks,
    errors,
    markOverrides,
    pendingFirst,
  });

  const emptyReason = emptySessionReason({
    hasScan: universe.scan != null,
    symbols: symbols.length,
    bundlesBuilt,
    decisionsCreated,
  });
  const summary: PaperLabSessionSummary = {
    sessionDate: sessionDate.toISOString().slice(0, 10),
    universeMode: "scan",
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
    decisionsNotWritten,
    decisionWriteFailures,
    blockedExits,
  };

  return summary;
}

/**
 * One session of the free universe: every agent chooses from all stocks with a
 * bar on the session, in its own order (free-universe-session.ts). Same ledger,
 * same engine, same close-out as the scan universe.
 */
async function processFreeUniverseSession(
  prisma: PrismaClient,
  sessionDate: Date,
  ctx: { resumed: boolean; claimAttempts?: number | null },
  regimeLabels: unknown
): Promise<PaperLabSessionSummary> {
  const session = await loadFreeUniverseSession(prisma, sessionDate);

  // Read before any agent acts: what was held INTO the session.
  const heldSymbols = [
    ...new Set(
      (
        await prisma.paperPosition.findMany({
          where: { status: { in: ["OPEN", "PARTIAL"] }, openedAt: { lt: sessionDate } },
          select: { symbol: true },
        })
      ).map((p) => p.symbol)
    ),
  ].sort();

  const agents = await prisma.paperAgent.findMany({
    where: { active: true, slug: { not: "cio" } },
    include: { portfolio: true },
  });

  let decisionsCreated = 0;
  let bundlesBuilt = 0;
  const errors: string[] = [];

  // Before anyone decides and before stops are checked: positions held over a
  // split or dividend are brought onto the session's price.
  // Per position: from the session whose price it is in to this one (held-adjustments.ts).
  // Two agents that opened the same symbol on different days can have different factors.
  const heldSteps = new Map<string, { symbol: string; factor: number; source: CorporateActionStep["source"] }>();
  const lookup = heldAdjustmentLookup({
    ...heldAdjustmentReads(prisma, sessionDate),
    sessionRow: (symbol) => session.rows.get(symbol) ?? null,
    previousSession: session.previousSession,
  });
  // Rescaled by a run of this session that did not finish: passed over below, and still this session's.
  const appliedBefore = ctx.resumed ? await loadAppliedCorporateActions(prisma, sessionDate) : [];
  const corporate = await applyCorporateActions(
    prisma,
    sessionDate,
    async (position) => {
      const found = await lookup(position);
      if (found && !("issue" in found)) {
        heldSteps.set(`${position.symbol}|${found.factor.toFixed(6)}|${found.source}`, {
          symbol: position.symbol,
          factor: found.factor,
          source: found.source,
        });
      }
      return found;
    },
    errors
  );
  const corporateActionsApplied = [...appliedBefore, ...corporate.applied];
  for (const { symbol, factor, source } of appliedBefore) {
    heldSteps.set(`${symbol}|${factor.toFixed(6)}|${source}`, { symbol, factor, source });
  }
  // A position the adjustment could not be put on is not traded this session.
  const notAdjustedIds = new Set(corporate.notAdjusted.map((n) => n.positionId));
  const notAdjustedSymbols = (portfolioId: string) =>
    new Set(corporate.notAdjusted.filter((n) => n.portfolioId === portfolioId).map((n) => n.symbol));
  // What those positions, and the ones with no bar on the session, are worth:
  // an estimate, named, made ONCE here. The NAV an agent is shown, the NAV its
  // orders are sized on and the NAV the close-out writes are the same figure.
  const markOverrides = await loadMarksWithoutClose(
    prisma,
    sessionDate,
    session.closeMarks,
    await loadUnadjustedMarks(prisma, sessionDate, corporate.notAdjusted, session.closeMarks)
  );

  const pendingFirst = await settlePendingExits(prisma, {
    sessionDate,
    barMarks: session.bars,
    errors,
    skipPositionIds: notAdjustedIds,
  });

  const agentRuns: { slug: string; errors: string[] }[] = [];
  const notWritten: UnwrittenDecision[] = [];
  const writeGate = await readDecisionWriteGate(prisma, sessionDate, ctx.claimAttempts ?? null);
  const perAgent: Record<string, { qualifying: number; fillable: number; shown: number; held: number }> = {};
  const shown = new Set<string>();
  const candidates = new Set<string>();

  for (const agent of agents) {
    if (!agent.portfolio) continue;
    const view = await buildAgentSessionView(
      prisma,
      session,
      { id: agent.id, slug: agent.slug, portfolioId: agent.portfolio.id },
      markOverrides
    );
    const held = view.bundles.filter((b) => b.existingPosition != null).length;
    perAgent[agent.slug] = {
      qualifying: view.qualifying,
      fillable: view.fillable,
      shown: view.bundles.length - held,
      held,
    };
    for (const b of view.bundles) {
      shown.add(b.symbol);
      if (b.existingPosition == null) candidates.add(b.symbol);
    }
    bundlesBuilt = Math.max(bundlesBuilt, view.bundles.length);

    const run = (await hasBegunExecuting(prisma, agent.portfolio.id, sessionDate))
      ? NOTHING_DECIDED
      : await runMockAgentsForSession(prisma, sessionDate, view.bundles, [agent.slug]);
    decisionsCreated += run.decisionsCreated;
    errors.push(...run.errors);
    agentRuns.push({ slug: agent.slug, errors: run.errors });
    notWritten.push(...run.decisionsNotWritten);
    // All of the agent's decisions, or none of them (see mayExecute).
    if (!mayExecute(run, writeGate)) continue;
    // Giving up is written down before anything of the agent is executed.
    if (run !== NOTHING_DECIDED) await recordGivingUp(prisma, sessionDate, writeGate, agent.slug, run.decisionsNotWritten);

    await executeAgentDecisions(prisma, {
      agent: { id: agent.id, slug: agent.slug, portfolio: agent.portfolio },
      sessionDate,
      bundles: view.bundles,
      barMarks: session.bars,
      closeMarks: session.closeMarks,
      free: { scannerView: (symbol) => scannerViewFor(session, symbol, view.ranked.get(symbol)) },
      notAdjustedSymbols: notAdjustedSymbols(agent.portfolio.id),
      markOverrides,
    });
  }

  const { decisionsNotWritten, decisionWriteFailures } = await stopForUnwrittenDecisions(prisma, sessionDate, notWritten, writeGate, errors);

  const { exitsClosed, blockedExits } = await closeOutSession(prisma, {
    sessionDate,
    agents,
    barMarks: session.bars,
    closeMarks: session.closeMarks,
    errors,
    skipPositionIds: notAdjustedIds,
    markOverrides,
    pendingFirst,
  });

  const emptyReason: EmptySessionReason | null =
    bundlesBuilt > 0 || decisionsCreated > 0 ? null : "no_symbol_passed_any_agent_rule";

  return {
    sessionDate: sessionDate.toISOString().slice(0, 10),
    universeMode: "free",
    symbols: shown.size,
    heldSymbols: heldSymbols.length,
    candidateSymbols: candidates.size,
    universeScanSession: null,
    universeBorrowed: false,
    heldWithoutBar: heldSymbols.filter((s) => !session.bars.has(s)),
    bundlesBuilt,
    decisionsCreated,
    exitsClosed,
    empty: emptyReason != null,
    emptyReason,
    resumed: ctx.resumed,
    contextSchemaVersion: PAPER_FREE_UNIVERSE_VERSION,
    regime: regimeLabels,
    executionMode: getPaperLabExecutionMode(),
    errors,
    errorCount: errors.length,
    agentsWithErrors: agentsLeftUnfinished(agentRuns),
    decisionsNotWritten,
    decisionWriteFailures,
    blockedExits,
    freeUniverse: {
      screenedSymbols: session.screens.size,
      marketGates: paperLabMarketGates(),
      agents: perAgent,
      heldWithAdjustment: [...heldSteps.values()],
      corporateActionsApplied,
      positionsNotAdjusted: corporate.notAdjusted.map(({ agentSlug, symbol, positionId, factor, why }) => {
        const estimate = markOverrides.get(positionId);
        return {
          agentSlug,
          symbol,
          positionId,
          factor,
          why,
          ...(estimate ? { valuation: estimate.valuation, markKvnd: estimate.markKvnd } : {}),
        };
      }),
      agentsWithoutOrder: agentsWithoutCandidateOrder(agents.map((a) => a.slug)),
    },
  };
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
  now: Date,
  claimAttempts: number | null = null
): Promise<string | null> {
  // Throws when the session is no longer this run's: nothing below is done.
  await completeSession(prisma, session, summary, now, summary.contextSchemaVersion, claimAttempts);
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

/** The job log's line for a session this run did not finish. */
export function failedSessionMessage(failed: { session: string; error: string; lost?: true }): string {
  return failed.lost
    ? `Paper lab session ${failed.session} was taken over by another run, or is already finished; this run stopped: ${failed.error}`
    : `Paper lab session ${failed.session} failed in this run; the next run goes on with it if it is not finished by then: ${failed.error}`;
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
  const freeUniverse = isFreeUniverseEnabled();
  if (freeUniverse && !isDnaEngineEnabled()) {
    // The order an agent is shown its candidates in exists for the DNA managers only.
    return { ok: false, error: `${FREE_UNIVERSE_ENV}=true needs ${DNA_ENGINE_ENV}=true` };
  }
  const readiness = await assertSessionReady(prisma);
  if (!readiness.ok) {
    return { ok: false, error: readiness.error };
  }

  const logWarnings: string[] = [];

  const outcomes = await runPendingSessions<PaperLabSessionSummary>({
    clock: () => now().getTime(),
    pendingSessions: () => listPendingSessions(prisma),
    // The session's bars must be in, in the table this universe reads.
    coverage: (session) =>
      freeUniverse
        ? marketBarCoverage(prisma, parseSessionDateUtc(session))
        : sessionEquityCoverage(prisma, session, now()),
    stateAhead: (session) => simulationStateAhead(prisma, session),
    begun: (session) => sessionHasBegun(prisma, session),
    claim: (session) => claimSessionOwned(prisma, session, now()),
    process: (session, ctx) => processPaperLabSession(prisma, parseSessionDateUtc(session), ctx),
    complete: async (session, summary, ctx) => {
      const warning = await recordSessionCompleted(prisma, session, summary, now(), ctx.claimAttempts);
      if (warning) logWarnings.push(warning);
    },
    skip: (session, reason, detail) => skipSession(prisma, session, reason, detail, now()),
  });

  const failed = outcomes.find((o) => o.outcome === "failed");
  if (failed && failed.outcome === "failed") {
    await prisma.systemLog.create({
      data: {
        jobName: PAPER_LAB_DAILY_JOB_NAME,
        level: failed.lost ? "warn" : "error",
        message: failedSessionMessage(failed),
        contextJson: { failedSession: failed.session, error: failed.error, ...(failed.lost ? { lost: true } : {}) },
      },
    });
    return { ok: false, error: `Session ${failed.session} ${failed.lost ? "was taken over" : "failed"}: ${failed.error}` };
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
            universeMode: o.summary.universeMode,
            blockedExits: o.summary.blockedExits.length,
          }
        : o
    ),
  };
}
