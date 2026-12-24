/**
 * Read-only: what the Arena needs to say about the state of the daily job.
 *
 *   latest   the newest COMPLETED session, with what its summary says about
 *            decisions that could not be stored and about corporate actions
 *   waiting  the session a run left STARTED (it will be resumed), if any
 *   agents   per agent: money realized without a trade, apart from the total
 *
 * NULL IS NOT ZERO here. A field is null when the session's summary does not
 * carry it: the summary was written before the field existed, or (for the two
 * corporate-action fields) the session ran on the scanner universe, where
 * positions are not adjusted at all. An empty list or 0 means the summary
 * carries the field and it says "none".
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { MAX_DECISION_WRITE_FAILURES } from "@/lib/paper-lab/jobs/run-paper-lab-daily-job";

export type SessionDecisionRef = {
  agentSlug: string;
  /**
   * The agent's display name. Null when no agent has this slug any more (the
   * summary outlived it): show the slug. An agent that was only switched off
   * still has its name.
   */
  agentName: string | null;
  symbol: string;
};

export type SessionNotAdjustedPosition = {
  agentSlug: string;
  /** Null when no agent has this slug any more. */
  agentName: string | null;
  symbol: string;
  positionId: string;
  /** Null when the adjustment itself could not be determined. */
  factor: number | null;
  why: "factor_out_of_range" | "less_than_one_share" | "position_kept_changing" | "adjustment_unknown";
  /**
   * How the position was valued in that session's NAV and snapshot: an ESTIMATE
   * (position-valuation.ts). `pre_adjustment_basis`: the close put back on the
   * position's own price (close / factor). `carried_forward`: the mark of the
   * session before. Null on a summary from before the estimate existed: the
   * position was then valued at the new close times the old quantity, which
   * is wrong by the factor.
   */
  valuation: "pre_adjustment_basis" | "carried_forward" | null;
  /** The mark it was valued at, thousand VND, in the price the position is still in. Null with `valuation`. */
  markKvnd: number | null;
};

export type SessionCorporateAction = {
  agentSlug: string;
  /** Null when no agent has this slug any more. */
  agentName: string | null;
  symbol: string;
  positionId: string;
  factor: number;
  source: "adjusted_prices" | "reference_price";
  quantityBefore: number;
  quantityAfter: number;
  /** Paid for the fraction of a share the new quantity could not hold. */
  cashVnd: number;
  /** The part of `cashVnd` booked as realized on the position. Null on a summary from before the field. */
  fractionRealizedVnd: number | null;
};

export type LatestSessionStatus = {
  /** YYYY-MM-DD */
  sessionDate: string;
  /** ISO instant the session was completed; null if the ledger has none. */
  finishedAt: string | null;
  /** "scan": the scanner's candidates. "free": every stock with a bar. Null on an old summary. */
  universeMode: "scan" | "free" | null;
  /**
   * Decisions that were made and could not be stored. [] on an ordinary
   * session; non-empty only when the session was completed without them
   * (`gaveUp`). Null on an old summary.
   */
  decisionsNotWritten: SessionDecisionRef[] | null;
  /** Runs of the session that ended on such a failure: 0, 1, 2, or 3 when it gave up. Null on an old summary. */
  decisionWriteFailures: number | null;
  /** The session was completed WITHOUT some decisions. Null on an old summary. */
  gaveUp: boolean | null;
  /**
   * Held positions a price adjustment could not be put on: left in the old
   * price and not traded that session. Null in scan mode and on an old summary.
   */
  positionsNotAdjusted: SessionNotAdjustedPosition[] | null;
  /** Positions rescaled for a price adjustment before the session was traded. Null in scan mode and on an old summary. */
  corporateActionsApplied: SessionCorporateAction[] | null;
};

export type WaitingSessionStatus = {
  /** YYYY-MM-DD. Later sessions wait behind this one. */
  sessionDate: string;
  /** ISO instant of the last claim. A run takes the session over 15 minutes after it. */
  startedAt: string;
  /** Times the session was started, for any reason. */
  attempts: number;
  /**
   * Runs so far that ended on a decision that could not be stored. Null when
   * the session is not waiting for that reason (a run died, or is still going),
   * and when the row does not carry the count.
   */
  decisionWriteFailures: number | null;
  /** At this many such failures the session is completed without the decisions. */
  maxDecisionWriteFailures: number;
  /** The decisions it is waiting on. Null with `decisionWriteFailures`. */
  decisionsWaiting: SessionDecisionRef[] | null;
  /**
   * The last allowed run has already recorded that it gives up on
   * `decisionsWaiting` and died before closing the session; the next run
   * completes it without them.
   */
  gaveUp: boolean;
};

export type AgentRealizedSplit = {
  agentSlug: string;
  agentName: string;
  /**
   * Money realized on the agent's positions without a trade (the part of a
   * fraction's cash that could not come off the cost), over all its positions,
   * open and closed. 0 for nearly every agent.
   */
  fractionRealizedVnd: number;
  /**
   * The agent's realized total as of `performanceSession`: trades PLUS
   * `fractionRealizedVnd` (the figure the Arena already shows). Null when the
   * agent has no performance row yet.
   */
  realizedPnlVnd: number | null;
  /**
   * `realizedPnlVnd` without the fraction money: what the trades alone realized.
   * Null with it, and null while some of the fraction money was booked on a
   * session later than `performanceSession` (that session has not written its
   * performance row yet): the total does not contain it, so the difference is
   * not known. `fractionRealizedVnd` is then ahead of `realizedPnlVnd`.
   */
  realizedFromTradesVnd: number | null;
  /** YYYY-MM-DD of the performance row the two figures come from. */
  performanceSession: string | null;
};

export type PaperLabSessionStatus = {
  latest: LatestSessionStatus | null;
  waiting: WaitingSessionStatus | null;
  agents: AgentRealizedSplit[];
};

type Names = ReadonlyMap<string, string>;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const record = (v: unknown): Record<string, unknown> | null =>
  v != null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const nameOf = (names: Names, slug: string): string | null => names.get(slug) ?? null;

/** "<agent slug>: <symbol>" as the job writes it. Entries of any other shape are dropped. */
export function parseDecisionRefs(value: unknown, names: Names): SessionDecisionRef[] | null {
  if (!Array.isArray(value)) return null;
  const out: SessionDecisionRef[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const at = entry.indexOf(": ");
    if (at <= 0 || at + 2 >= entry.length) continue;
    const agentSlug = entry.slice(0, at);
    out.push({ agentSlug, agentName: nameOf(names, agentSlug), symbol: entry.slice(at + 2) });
  }
  return out;
}

const WHY = new Set(["factor_out_of_range", "less_than_one_share", "position_kept_changing", "adjustment_unknown"]);

function parseNotAdjusted(value: unknown, names: Names): SessionNotAdjustedPosition[] | null {
  if (!Array.isArray(value)) return null;
  const out: SessionNotAdjustedPosition[] = [];
  for (const entry of value) {
    const r = record(entry);
    const agentSlug = str(r?.agentSlug);
    const symbol = str(r?.symbol);
    const positionId = str(r?.positionId);
    const why = str(r?.why);
    if (!r || !agentSlug || !symbol || !positionId || !why || !WHY.has(why)) continue;
    out.push({
      agentSlug,
      agentName: nameOf(names, agentSlug),
      symbol,
      positionId,
      factor: num(r.factor),
      why: why as SessionNotAdjustedPosition["why"],
      valuation: r.valuation === "pre_adjustment_basis" || r.valuation === "carried_forward" ? r.valuation : null,
      markKvnd: r.valuation === "pre_adjustment_basis" || r.valuation === "carried_forward" ? num(r.markKvnd) : null,
    });
  }
  return out;
}

function parseApplied(value: unknown, names: Names): SessionCorporateAction[] | null {
  if (!Array.isArray(value)) return null;
  const out: SessionCorporateAction[] = [];
  for (const entry of value) {
    const r = record(entry);
    const agentSlug = str(r?.agentSlug);
    const symbol = str(r?.symbol);
    const positionId = str(r?.positionId);
    const factor = num(r?.factor);
    const source = str(r?.source);
    const quantityBefore = num(r?.quantityBefore);
    const quantityAfter = num(r?.quantityAfter);
    const cashVnd = num(r?.cashVnd);
    if (!r || !agentSlug || !symbol || !positionId || factor == null || quantityBefore == null || quantityAfter == null || cashVnd == null) continue;
    if (source !== "adjusted_prices" && source !== "reference_price") continue;
    out.push({
      agentSlug,
      agentName: nameOf(names, agentSlug),
      symbol,
      positionId,
      factor,
      source,
      quantityBefore,
      quantityAfter,
      cashVnd,
      fractionRealizedVnd: num(r.fractionRealizedVnd),
    });
  }
  return out;
}

/** A COMPLETED session's ledger row as the Arena reads it. Pure. */
export function latestSessionStatus(
  row: { sessionDate: Date; finishedAt: Date | null; summaryJson: unknown },
  names: Names
): LatestSessionStatus {
  const summary = record(row.summaryJson) ?? {};
  const mode = summary.universeMode;
  const universeMode = mode === "scan" || mode === "free" ? mode : null;
  const free = record(summary.freeUniverse);
  const decisionsNotWritten = parseDecisionRefs(summary.decisionsNotWritten, names);
  return {
    sessionDate: isoDay(row.sessionDate),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    universeMode,
    decisionsNotWritten,
    decisionWriteFailures: num(summary.decisionWriteFailures),
    gaveUp: decisionsNotWritten == null ? null : decisionsNotWritten.length > 0,
    positionsNotAdjusted: free ? parseNotAdjusted(free.positionsNotAdjusted, names) : null,
    corporateActionsApplied: free ? parseApplied(free.corporateActionsApplied, names) : null,
  };
}

/** A STARTED session's ledger row as the Arena reads it. Pure. */
export function waitingSessionStatus(
  row: { sessionDate: Date; startedAt: Date; attempts: number; summaryJson: unknown },
  names: Names
): WaitingSessionStatus {
  // While a session is STARTED its summary column holds only what it waits on
  // (run-paper-lab-daily-job.ts, WaitingForDecisions); it is not a summary.
  const kept = record(row.summaryJson);
  const failures = num(kept?.decisionWriteFailures);
  const gaveUp = kept?.gaveUp === true;
  const waitingOnDecisions = kept != null && (failures != null || gaveUp);
  return {
    sessionDate: isoDay(row.sessionDate),
    startedAt: row.startedAt.toISOString(),
    attempts: row.attempts,
    // Null also when the row says it gave up and carries no count: not 0.
    decisionWriteFailures: waitingOnDecisions ? failures : null,
    maxDecisionWriteFailures: MAX_DECISION_WRITE_FAILURES,
    decisionsWaiting: waitingOnDecisions ? (parseDecisionRefs(kept.decisionsNotWritten, names) ?? []) : null,
    gaveUp,
  };
}

/**
 * Realized total, and the part of it that no trade realized. Pure.
 *
 * The total is as of the agent's newest performance row; the fraction money is
 * read from the positions as they are now. They are of the same moment except
 * when a session put fraction money on a position (at its start) and has not
 * written its performance row yet (it died, and waits to be resumed). The
 * total then does not contain that money, and total minus fraction would be
 * short by it, under the older session's date. So: when any of the fraction
 * money is on a position adjusted on a session AFTER the performance row's,
 * what the trades alone realized is not known, and is null.
 *
 * @param fractionAsOf the latest adjustment session among the positions that
 *   carry fraction money; null when none does
 */
export function realizedSplit(
  realizedPnlVnd: number | null,
  fractionRealizedVnd: number,
  asOf?: { fractionAsOf: Date | null; performanceSession: Date | null }
) {
  const ahead =
    asOf?.fractionAsOf != null &&
    asOf.performanceSession != null &&
    asOf.fractionAsOf.getTime() > asOf.performanceSession.getTime();
  return {
    fractionRealizedVnd,
    realizedPnlVnd,
    realizedFromTradesVnd: realizedPnlVnd == null || ahead ? null : realizedPnlVnd - fractionRealizedVnd,
  };
}

/** Five reads, no write. */
export async function loadPaperLabSessionStatus(prisma: PrismaClient): Promise<PaperLabSessionStatus> {
  const [everyAgent, latestRow, waitingRow, fractions] = await Promise.all([
    // Every agent, for the names: a summary can name one that was switched off since.
    prisma.paperAgent.findMany({
      select: { id: true, slug: true, displayName: true, active: true, portfolio: { select: { id: true } } },
      orderBy: { slug: "asc" },
    }),
    prisma.paperLabSessionRun.findFirst({
      where: { status: "COMPLETED" },
      orderBy: { sessionDate: "desc" },
      select: { sessionDate: true, finishedAt: true, summaryJson: true },
    }),
    prisma.paperLabSessionRun.findFirst({
      where: { status: "STARTED" },
      orderBy: { sessionDate: "asc" },
      select: { sessionDate: true, startedAt: true, attempts: true, summaryJson: true },
    }),
    // Few rows: fraction money is rare. With the session it was booked on.
    prisma.paperPosition.findMany({
      where: { fractionRealizedVnd: { not: 0 } },
      select: { portfolioId: true, fractionRealizedVnd: true, corporateActionSession: true },
    }),
  ]);
  const names = new Map(everyAgent.map((a) => [a.slug, a.displayName]));
  const agents = everyAgent.filter((a) => a.active);
  const fractionByPortfolio = new Map<string, { vnd: number; asOf: Date | null }>();
  for (const f of fractions) {
    const sum = fractionByPortfolio.get(f.portfolioId) ?? { vnd: 0, asOf: null };
    sum.vnd += Number(f.fractionRealizedVnd);
    const on = f.corporateActionSession;
    if (on && (sum.asOf == null || on.getTime() > sum.asOf.getTime())) sum.asOf = on;
    fractionByPortfolio.set(f.portfolioId, sum);
  }

  // Each agent's newest performance row (the Arena's realized figure).
  const newest = await prisma.agentPerformanceDaily.findMany({
    where: { agentId: { in: agents.map((a) => a.id) } },
    orderBy: { sessionDate: "desc" },
    distinct: ["agentId"],
    select: { agentId: true, sessionDate: true, realizedPnlVnd: true },
  });
  const perfByAgent = new Map(newest.map((p) => [p.agentId, p]));

  return {
    latest: latestRow ? latestSessionStatus(latestRow, names) : null,
    waiting: waitingRow ? waitingSessionStatus(waitingRow, names) : null,
    agents: agents.map((a) => {
      const perf = perfByAgent.get(a.id);
      const fraction = (a.portfolio ? fractionByPortfolio.get(a.portfolio.id) : undefined) ?? { vnd: 0, asOf: null };
      return {
        agentSlug: a.slug,
        agentName: a.displayName,
        ...realizedSplit(perf ? Number(perf.realizedPnlVnd) : null, fraction.vnd, {
          fractionAsOf: fraction.asOf,
          performanceSession: perf ? perf.sessionDate : null,
        }),
        performanceSession: perf ? isoDay(perf.sessionDate) : null,
      };
    }),
  };
}
