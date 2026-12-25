import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getExpectedLatestSessionFromIndexBars } from "@/lib/scanner/expected-session";
import { markPositionsAndDetectExits } from "@/lib/paper-lab/engine/paper-trading-engine";
import { snapshotAllPortfolios } from "@/lib/paper-lab/portfolio/portfolio-service";
import { manualMarkBlocker } from "@/lib/paper-lab/jobs/session-ledger";
import { loadMarksWithoutClose } from "@/lib/paper-lab/portfolio/position-valuation";
import { sessionUniverseMode } from "@/lib/paper-lab/portfolio/session-prices";
import { isoDayUtc } from "@/lib/market/session-date";

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sessionDate = await getExpectedLatestSessionFromIndexBars(prisma);
  if (!sessionDate) return NextResponse.json({ error: "No session" }, { status: 503 });

  // Sessions are processed strictly in order by the daily job; this action must
  // not get ahead of it (docs/paper-lab/PRODUCTION_RUNBOOK.md).
  const blocked = await manualMarkBlocker(prisma, isoDayUtc(sessionDate));
  if (blocked) {
    return NextResponse.json(
      { error: blocked, code: "paper_lab_sessions_pending", sessionDate: isoDayUtc(sessionDate) },
      { status: 409 }
    );
  }

  // The bars below are the scanner's symbols only. A session of the free universe
  // holds stocks that are not among them, and may hold estimates this route
  // cannot make again: it would write a wrong NAV over the right one.
  if ((await sessionUniverseMode(prisma, sessionDate)) === "free") {
    return NextResponse.json(
      {
        error:
          `${isoDayUtc(sessionDate)} is a session of the free universe: only the daily job can value it. ` +
          `Nothing was changed.`,
        code: "paper_lab_free_universe_session",
        sessionDate: isoDayUtc(sessionDate),
      },
      { status: 409 }
    );
  }

  const symbols = await prisma.paperPosition.findMany({
    where: { status: { in: ["OPEN", "PARTIAL"] } },
    select: { symbol: true },
  });
  const marks = new Map<string, { low: number; high: number; close: number }>();
  const closeMarks = new Map<string, number>();

  for (const { symbol } of symbols) {
    const bar = await prisma.stockDailyBar.findFirst({
      where: { symbol: { symbol }, date: sessionDate },
    });
    if (bar) {
      marks.set(symbol, { low: bar.low, high: bar.high, close: bar.close });
      closeMarks.set(symbol, bar.close);
    }
  }

  const closed = await markPositionsAndDetectExits(prisma, sessionDate, marks);
  const carried = await loadMarksWithoutClose(prisma, sessionDate, closeMarks);
  await snapshotAllPortfolios(prisma, sessionDate, closeMarks, carried);

  return NextResponse.json({ sessionDate: sessionDate.toISOString().slice(0, 10), closed });
}

