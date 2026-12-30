/**
 * Phase 2 — Manager state snapshot.
 *
 * Reads ONLY existing tables (portfolio snapshots, trades, calibration) to
 * summarize a manager's recent equity-curve state. Deterministic given DB state;
 * the snapshot is hashed into each decision's metadata for replay. No schema
 * change.
 *
 * As the manager stood when the session's decisions are made: nothing dated
 * after it is read, so a session caught up late decides on what it would have
 * decided on that evening.
 */
import type { PrismaClient } from "@/generated/prisma/client";

export interface ManagerStateSnapshot {
  agentId: string;
  navVnd: number;
  currentDdPct: number;
  winRate: number;
  winStreakLen: number;
  lossStreakLen: number;
  brierScore: number;
  tradeCount: number;
  snapshotCount: number;
}

const DEFAULT_BRIER = 0.25;

/** NAV snapshots the drawdown is measured over: the newest ones. */
export const MANAGER_STATE_SNAPSHOT_WINDOW = 120;

/** Neutral snapshot for managers with no history (deterministic). */
export function neutralManagerState(agentId: string, navVnd: number): ManagerStateSnapshot {
  return {
    agentId,
    navVnd,
    currentDdPct: 0,
    winRate: 0.5,
    winStreakLen: 0,
    lossStreakLen: 0,
    brierScore: DEFAULT_BRIER,
    tradeCount: 0,
    snapshotCount: 0,
  };
}

export async function buildManagerStateSnapshot(
  prisma: PrismaClient,
  agentId: string,
  sessionDate: Date,
  fallbackNavVnd: number
): Promise<ManagerStateSnapshot> {
  // Before the session: its own snapshot is written after the decisions.
  // From the newest end: oldest first with a limit stopped moving at snapshot 120.
  const newestFirst = await prisma.portfolioSnapshot.findMany({
    where: { portfolio: { agentId }, sessionDate: { lt: sessionDate } },
    orderBy: { sessionDate: "desc" },
    take: MANAGER_STATE_SNAPSHOT_WINDOW,
    select: { navVnd: true },
  });
  const snaps = newestFirst.reverse();

  let navVnd = fallbackNavVnd;
  let currentDdPct = 0;
  if (snaps.length > 0) {
    let peak = 0;
    for (const s of snaps) {
      const nav = Number(s.navVnd);
      if (nav > peak) peak = nav;
    }
    navVnd = Number(snaps[snaps.length - 1]!.navVnd);
    currentDdPct = peak > 0 ? Math.max(0, ((peak - navVnd) / peak) * 100) : 0;
  }

  // Up to and including the session: an exit that was waiting is sold before the agent decides.
  const trades = await prisma.paperTrade.findMany({
    where: { position: { portfolio: { agentId } }, closedSessionDate: { lte: sessionDate } },
    // The day alone does not order trades closed on one session, and the streak
    // (which sizes orders) is read from the newest one back.
    orderBy: [{ closedSessionDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: 100,
    select: { realizedPnlVnd: true },
  });

  const outcomes = trades.map((t) => Number(t.realizedPnlVnd));
  const wins = outcomes.filter((p) => p > 0).length;
  const winRate = outcomes.length > 0 ? wins / outcomes.length : 0.5;

  // Streaks from the most recent closed trade backward.
  let winStreakLen = 0;
  let lossStreakLen = 0;
  for (const pnl of outcomes) {
    if (pnl > 0) {
      if (lossStreakLen > 0) break;
      winStreakLen += 1;
    } else if (pnl < 0) {
      if (winStreakLen > 0) break;
      lossStreakLen += 1;
    } else {
      break;
    }
  }

  // Before the session: a session's calibration is computed after it.
  const cal = await prisma.agentCalibrationDaily.findFirst({
    where: { agentId, sessionDate: { lt: sessionDate } },
    orderBy: { sessionDate: "desc" },
    select: { brierScore: true },
  });

  return {
    agentId,
    navVnd,
    currentDdPct,
    winRate,
    winStreakLen,
    lossStreakLen,
    brierScore: cal?.brierScore ?? DEFAULT_BRIER,
    tradeCount: outcomes.length,
    snapshotCount: snaps.length,
  };
}
