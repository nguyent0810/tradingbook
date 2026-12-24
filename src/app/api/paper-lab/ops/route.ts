import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  resolveBarWindowFixedFromSession,
  resolveFreeUniverseFromSession,
} from "@/lib/paper-lab/jobs/session-ledger";

export async function GET() {
  try {
    const lastLog = await prisma.systemLog.findFirst({
      where: { jobName: "paper-lab-daily" },
      orderBy: { createdAt: "desc" },
    });
    const agentCount = await prisma.paperAgent.count();
    const openPositions = await prisma.paperPosition.count({
      where: { status: { in: ["OPEN", "PARTIAL"] } },
    });
    const errors = await prisma.agentError.count({
      where: {
        createdAt: { gte: new Date(Date.now() - 86400000) },
      },
    });

    // First session decided on bundles built from the latest bars; null until
    // one has completed. Results before it are not comparable with later ones.
    const barWindowFixedFromSession = await resolveBarWindowFixedFromSession(prisma);
    // First session the agents chose from the whole market (docs/paper-lab/FREE_UNIVERSE.md);
    // null while that has never run.
    const freeUniverseFromSession = await resolveFreeUniverseFromSession(prisma);

    return NextResponse.json({
      ok: true,
      barWindowFixedFromSession,
      freeUniverseFromSession,
      agentCount,
      openPositions,
      errorsLast24h: errors,
      lastRun: lastLog
        ? { at: lastLog.createdAt.toISOString(), context: lastLog.contextJson }
        : null,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 503 }
    );
  }
}
