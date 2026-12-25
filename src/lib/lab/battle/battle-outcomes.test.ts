import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { resolveBattleOutcomes } from "./battle-engine";

const DAY = new Date("2026-12-25T00:00:00.000Z");

/** One battle on a stock the scanner does not follow; `closes` start on the session. */
function fakeDb(mode: "free" | "scan", closes: number[]) {
  const actions = ["HOLD", "EXIT", "BUY"];
  const outcomes = new Map<string, Record<string, unknown>>();
  let battle: Record<string, unknown> = {};
  const tables: string[] = [];
  const bars = closes.map((c, i) => ({
    date: new Date(DAY.getTime() + i * 86_400_000), high: c, low: c, close: c, adHigh: c, adLow: c, adClose: c,
  }));
  const prisma = {
    paperLabSessionRun: { findUnique: async () => ({ status: "COMPLETED", contextSchemaVersion: null, summaryJson: { universeMode: mode } }) },
    marketDailyBar: { findMany: async () => (tables.push("market"), bars) },
    stockDailyBar: { findMany: async () => (tables.push("stock"), bars) },
    paperPosition: { findFirst: async () => ({ status: "OPEN", trades: [] }) },
    arenaBattle: {
      findMany: async () => [
        {
          id: "b", symbol: "KLB",
          battleDecisions: actions.map((action) => ({
            agentId: "a", action, outcome: { id: action },
            decision: { order: action === "BUY" ? { status: "FILLED" } : null },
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
      for (const action of ["HOLD", "EXIT"]) {
        expect(db.outcomes.get(action)).toMatchObject({ verdict: "PENDING", forwardReturn5dPct: null, resolvedAt: null });
      }
      expect(db.outcomes.get("BUY")).toMatchObject({ verdict: "OPEN" });
      expect(db.battle()).toMatchObject({ status: "OPEN", benchmarkReturn5dPct: null, resolvedAt: null });
    }
  });

  it("with the 5 sessions in, the verdicts come from the table the session was traded on", async () => {
    for (const [mode, table] of [["free", "market"], ["scan", "stock"]] as const) {
      const db = fakeDb(mode, [20, 20, 19, 19, 18, 18]);
      expect(await resolveBattleOutcomes(db.prisma, DAY)).toBe(3);
      expect(db.outcomes.get("HOLD")).toMatchObject({ verdict: "CORRECT_AVOID" });
      expect(db.outcomes.get("EXIT")).toMatchObject({ verdict: "CORRECT_RISK" });
      expect(db.battle()).toMatchObject({ status: "RESOLVED" });
      expect(db.tables).toEqual([table]);
    }
  });
});
