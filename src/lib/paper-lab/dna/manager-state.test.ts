import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { buildManagerStateSnapshot } from "./manager-state";

const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000);
type Range = { lt?: Date; lte?: Date };
const within = (d: Date, r?: Range) => (!r?.lt || d < r.lt) && (!r?.lte || d <= r.lte);

function fakeDb(db: { navs: [number, number][]; trades?: [number, number][]; brier?: [number, number][] }) {
  const pick = <K extends string>(rows: [number, number][], key: K, value: string, q: { where: Record<string, unknown>; orderBy: Record<string, string>; take?: number }) =>
    rows
      .map(([day, v]) => ({ [key]: at(day), [value]: v }) as Record<string, unknown>)
      .filter((r) => within(r[key] as Date, q.where[key] as Range))
      .sort((a, b) => (q.orderBy[key] === "asc" ? 1 : -1) * ((a[key] as Date).getTime() - (b[key] as Date).getTime()))
      .slice(0, q.take ?? 1);
  type Q = Parameters<typeof pick>[3];
  return {
    portfolioSnapshot: { findMany: async (q: Q) => pick(db.navs, "sessionDate", "navVnd", q) },
    paperTrade: { findMany: async (q: Q) => pick(db.trades ?? [], "closedSessionDate", "realizedPnlVnd", q) },
    agentCalibrationDaily: { findFirst: async (q: Q) => pick(db.brier ?? [], "sessionDate", "brierScore", q)[0] ?? null },
  } as unknown as PrismaClient;
}

describe("buildManagerStateSnapshot", () => {
  it("past 120 snapshots the NAV and the drawdown still move", async () => {
    // 200 sessions at 500, then a fall to 450.
    const navs = Array.from({ length: 200 }, (_, i): [number, number] => [i, i < 199 ? 500 : 450]);
    const state = await buildManagerStateSnapshot(fakeDb({ navs }), "a", at(200), 1);
    expect(state).toMatchObject({ navVnd: 450, currentDdPct: 10, snapshotCount: 120 });
  });

  it("a session caught up late reads nothing dated after it", async () => {
    const prisma = fakeDb({
      navs: [[1, 500], [2, 490], [3, 300]],
      trades: [[1, 5], [2, 7], [3, -9]],
      brier: [[1, 0.2], [2, 0.3], [3, 0.9]],
    });
    // Deciding session 2: snapshots and calibration of session 1, trades closed up to session 2.
    expect(await buildManagerStateSnapshot(prisma, "a", at(2), 1)).toMatchObject({
      navVnd: 500, currentDdPct: 0, tradeCount: 2, winRate: 1, winStreakLen: 2, lossStreakLen: 0, brierScore: 0.2,
    });
    // Before any history: the fallback.
    expect(await buildManagerStateSnapshot(prisma, "a", at(0), 777)).toMatchObject({ navVnd: 777, tradeCount: 0, brierScore: 0.25 });
  });
});
