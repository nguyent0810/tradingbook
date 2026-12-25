import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getExpectedLatestSessionFromIndexBars } from "@/lib/scanner/expected-session";
import { isoDayUtc } from "@/lib/market/session-date";
import { manualMarkBlocker } from "@/lib/paper-lab/jobs/session-ledger";
import {
  computeAgentPerformance,
  computeAndPersistRankings,
  persistAgentPerformanceDaily,
} from "@/lib/paper-lab/performance/metrics";

/**
 * Computes the latest session's performance rows and rankings again.
 *
 * The NAV is the one the session's own snapshot holds. It is not valued again
 * here: the session's prices, and the estimates for positions that had none,
 * were decided when the snapshot was written, in either universe. This route
 * used to pass an empty set of prices, which put every open position at its
 * entry price.
 */
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sessionDate = await getExpectedLatestSessionFromIndexBars(prisma);
  if (!sessionDate) return NextResponse.json({ error: "No session" }, { status: 503 });
  const day = isoDayUtc(sessionDate);

  const blocked = await manualMarkBlocker(prisma, day);
  if (blocked) {
    return NextResponse.json(
      { error: blocked, code: "paper_lab_sessions_pending", sessionDate: day },
      { status: 409 }
    );
  }

  const agents = await prisma.paperAgent.findMany({
    where: { slug: { not: "cio" } },
    include: { portfolio: true },
  });
  const snapshots = await prisma.portfolioSnapshot.findMany({
    where: { sessionDate },
    select: { portfolioId: true, navVnd: true },
  });
  const navByPortfolio = new Map(snapshots.map((s) => [s.portfolioId, Number(s.navVnd)]));
  if (navByPortfolio.size === 0) {
    return NextResponse.json(
      {
        error: `${day} has no portfolio snapshot yet: run the daily job for it first.`,
        code: "paper_lab_session_not_valued",
        sessionDate: day,
      },
      { status: 409 }
    );
  }

  const metricsList = [];
  /** Agents whose portfolio has no snapshot on the session: nothing is written for them. */
  const skipped: string[] = [];
  for (const agent of agents) {
    if (!agent.portfolio) continue;
    const navVnd = navByPortfolio.get(agent.portfolio.id);
    if (navVnd == null) {
      skipped.push(agent.slug);
      continue;
    }
    const metrics = await computeAgentPerformance(prisma, agent.id, sessionDate, navVnd);
    await persistAgentPerformanceDaily(prisma, agent.id, sessionDate, metrics);
    metricsList.push(metrics);
  }

  await computeAndPersistRankings(prisma, sessionDate, metricsList);
  return NextResponse.json({ updated: metricsList.length, skipped });
}
