import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  PERFORMANCE_SNAPSHOT_WINDOW,
  loadPerformanceSnapshots,
} from "@/lib/paper-lab/performance/metrics";

const DAY = 86_400_000;
const FIRST = Date.UTC(2026, 5, 25);

type Snapshot = { sessionDate: Date; navVnd: bigint };
type Query = {
  where: { sessionDate?: { lte: Date } };
  orderBy: { sessionDate: "asc" | "desc" };
  take: number;
};

/** `count` daily snapshots; NAV rises by 1 each day so position is readable. */
function series(count: number): Snapshot[] {
  return Array.from({ length: count }, (_, i) => ({
    sessionDate: new Date(FIRST + i * DAY),
    navVnd: BigInt(500_000_000 + i),
  }));
}

function fakePrisma(rows: Snapshot[]): PrismaClient {
  return {
    portfolioSnapshot: {
      findMany: async (query: Query) => {
        const limit = query.where.sessionDate?.lte.getTime() ?? Infinity;
        const filtered = rows.filter((r) => r.sessionDate.getTime() <= limit);
        const sign = query.orderBy.sessionDate === "asc" ? 1 : -1;
        return [...filtered]
          .sort((a, b) => sign * (a.sessionDate.getTime() - b.sessionDate.getTime()))
          .slice(0, query.take);
      },
    },
  } as unknown as PrismaClient;
}

describe("loadPerformanceSnapshots", () => {
  it("ends at the session's snapshot once a portfolio has more than the window", async () => {
    const rows = series(94);
    const session = rows[93]!.sessionDate;

    const loaded = await loadPerformanceSnapshots(fakePrisma(rows), "agent-1", session);

    expect(loaded).toHaveLength(PERFORMANCE_SNAPSHOT_WINDOW);
    // It used to stop at snapshot 90 of 94 and never see the newest four.
    expect(loaded.at(-1)!.sessionDate).toEqual(session);
    expect(loaded[0]!.sessionDate).toEqual(rows[4]!.sessionDate);
  });

  it("returns the snapshots oldest first", async () => {
    const rows = series(94);
    const loaded = await loadPerformanceSnapshots(fakePrisma(rows), "agent-1", rows[93]!.sessionDate);
    for (let i = 1; i < loaded.length; i += 1) {
      expect(loaded[i]!.sessionDate.getTime()).toBeGreaterThan(loaded[i - 1]!.sessionDate.getTime());
    }
  });

  it("leaves out snapshots written for later sessions", async () => {
    const rows = series(94);
    const session = rows[50]!.sessionDate;
    const loaded = await loadPerformanceSnapshots(fakePrisma(rows), "agent-1", session);
    expect(loaded).toHaveLength(51);
    expect(loaded.at(-1)!.sessionDate).toEqual(session);
  });
});
