import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { resolveBattleOutcomes } from "./battle-engine";

const DAY = new Date("2026-12-25T00:00:00.000Z");

/** One battle on a stock the scanner does not follow; `closes` start on the session. */
function fakeDb(
  mode: "free" | "scan",
  closes: (number | null)[],
  options: { marketSessions?: number; positions?: Record<string, unknown>[] } = {}
) {
  // BUY was filled, ADD was refused.
  const actions = ["HOLD", "EXIT", "BUY", "ADD"];
  const outcomes = new Map<string, Record<string, unknown>>();
  let battle: Record<string, unknown> = {};
  const tables: string[] = [];
  const day = (i: number) => new Date(DAY.getTime() + i * 86_400_000);
  // null: the stock did not trade on that session.
  const bars = closes.flatMap((c, i) => (c == null ? [] : [{ date: day(i), high: c, low: c, close: c, adHigh: c, adLow: c, adClose: c }]));
  const positions = options.positions ?? [{ id: "p", entryDecisionId: "BUY", openedAt: DAY, closedAt: null, status: "OPEN", trades: [] }];
  const prisma = {
    paperLabSessionRun: { findUnique: async () => ({ status: "COMPLETED", contextSchemaVersion: null, summaryJson: { universeMode: mode } }) },
    indexDailyBar: {
      findMany: async ({ take }: { take: number }) =>
        Array.from({ length: Math.min(take, options.marketSessions ?? closes.length) }, (_, i) => ({ date: day(i) })),
    },
    marketDailyBar: { findMany: async ({ take }: { take: number }) => (tables.push("market"), bars.slice(0, take)) },
    stockDailyBar: { findMany: async ({ take }: { take: number }) => (tables.push("stock"), bars.slice(0, take)) },
    paperPosition: {
      findFirst: async ({ where }: { where: { entryDecisionId?: string; openedAt?: { lte: Date } } }) =>
        (where.entryDecisionId
          ? positions.find((p) => p.entryDecisionId === where.entryDecisionId)
          : positions
              .filter((p) => (p.openedAt as Date) <= where.openedAt!.lte && (p.closedAt == null || (p.closedAt as Date) >= DAY))
              .at(-1)) ?? null,
    },
    arenaBattle: {
      findMany: async () => [
        {
          id: "b", symbol: "KLB",
          battleDecisions: actions.map((action) => ({
            agentId: "a", action, outcome: { id: action },
            decision: { id: action, order: action === "BUY" ? { status: "FILLED" } : action === "ADD" ? { status: "REJECTED" } : null },
          })),
        },
      ],
      update: async ({ data }: { data: Record<string, unknown> }) => void (battle = data),
    },
    arenaBattleOutcome: {
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => void outcomes.set(where.id, data),
    },
  } as unknown as PrismaClient;
  return { prisma, outcomes, tables, battle: () => battle };
}

describe("resolveBattleOutcomes", () => {
  it("on the evening of the session nothing is known yet: PENDING, not a return of 0", async () => {
    // The job runs on the session's own evening, so this is every session.
    for (const closes of [[], [17], [17, 17.5, 18]]) {
      const db = fakeDb("free", closes);
      expect(await resolveBattleOutcomes(db.prisma, DAY)).toBe(1); // the open position
      for (const action of ["HOLD", "EXIT", "ADD"]) {
        expect(db.outcomes.get(action)).toMatchObject({ verdict: "PENDING", forwardReturn5dPct: null, resolvedAt: null });
      }
      expect(db.outcomes.get("BUY")).toMatchObject({ verdict: "OPEN" });
      expect(db.battle()).toMatchObject({ status: "OPEN", benchmarkReturn5dPct: null, resolvedAt: null });
    }
  });

  it("with the 5 sessions in, the verdicts come from the table the session was traded on", async () => {
    for (const [mode, table] of [["free", "market"], ["scan", "stock"]] as const) {
      const db = fakeDb(mode, [20, 20, 19, 19, 18, 18]);
      expect(await resolveBattleOutcomes(db.prisma, DAY)).toBe(4);
      expect(db.outcomes.get("HOLD")).toMatchObject({ verdict: "CORRECT_AVOID" });
      expect(db.outcomes.get("EXIT")).toMatchObject({ verdict: "CORRECT_RISK" });
      expect(db.battle()).toMatchObject({ status: "RESOLVED" });
      expect(db.tables).toEqual([table]);
    }
  });

  it("the 5 sessions are the market's: a suspended stock's next bars do not stand in for them", async () => {
    // It traded on the session, then not until the 8th session after it.
    const late = fakeDb("free", [20, null, null, null, null, null, null, null, 10, 10, 10, 10, 10]);
    await resolveBattleOutcomes(late.prisma, DAY);
    expect(late.outcomes.get("HOLD")).toMatchObject({ verdict: "PENDING", forwardReturn5dPct: null });
    // A gap inside the window does not matter: the last session has its bar.
    const gap = fakeDb("free", [20, null, 19, 19, 18, 18, 5]);
    await resolveBattleOutcomes(gap.prisma, DAY);
    expect(gap.outcomes.get("HOLD")!.forwardReturn5dPct).toBeCloseTo(-10, 9);
  });

  it("a stock bought again is judged by the position this buy went into, not by the one closed before", async () => {
    const before = new Date("2026-12-01T00:00:00.000Z");
    const old = {
      id: "old", entryDecisionId: "earlier", openedAt: before, closedAt: DAY, status: "CLOSED",
      trades: [{ closedSessionDate: DAY, rMultiple: -1 }],
    };
    // Closed on the session itself and bought again on it.
    const bought = fakeDb("free", [17], {
      positions: [old, { id: "new", entryDecisionId: "BUY", openedAt: DAY, closedAt: null, status: "OPEN", trades: [] }],
    });
    await resolveBattleOutcomes(bought.prisma, DAY);
    expect(bought.outcomes.get("BUY")).toMatchObject({ verdict: "OPEN", rMultiple: null });
    // Added to a position another decision had opened: the one open on the session.
    const added = fakeDb("free", [17], {
      positions: [
        { ...old, closedAt: before },
        { id: "held", entryDecisionId: "other", openedAt: before, closedAt: null, status: "OPEN", trades: [] },
      ],
    });
    await resolveBattleOutcomes(added.prisma, DAY);
    expect(added.outcomes.get("BUY")).toMatchObject({ verdict: "OPEN" });
  });
});
