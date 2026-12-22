import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  executeValidatedDecision,
  markPositionsAndDetectExits,
} from "@/lib/paper-lab/engine/paper-trading-engine";
import {
  freshPaperState,
  makeFakePaperPrisma,
  openPosition,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

/**
 * Every fill writes the portfolio row and a position row. They must be taken in
 * the same order everywhere (portfolio, then position), or a buy that adds to a
 * position and a sale of it can deadlock. The fake cannot deadlock, so this
 * pins the order of the first write to each table.
 */
const SESSION = new Date("2026-12-21T00:00:00.000Z");

type Writable = Record<string, (...args: never[]) => Promise<unknown>>;

/** Records, in order, which table each write inside the engine touched. */
function recordWrites(prisma: PrismaClient): string[] {
  const writes: string[] = [];
  const wrap = (table: "paperPortfolio" | "paperPosition", methods: string[]) => {
    const target = prisma[table] as unknown as Writable;
    for (const method of methods) {
      const real = target[method]!.bind(target);
      target[method] = async (...args: never[]) => {
        writes.push(table);
        return real(...args);
      };
    }
  };
  wrap("paperPortfolio", ["update", "updateMany"]);
  wrap("paperPosition", ["update", "updateMany", "create"]);
  return writes;
}

function decision(action: "BUY" | "ADD" | "EXIT" | "REDUCE") {
  const sell = action === "EXIT" || action === "REDUCE";
  return {
    agent_id: "swing_trader",
    agent_version: "1.0.0",
    decision_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    date: "2026-12-21",
    symbol: "AAA",
    action,
    entry_price: sell ? null : 20,
    stop_loss: sell ? null : 19,
    take_profit: sell ? null : 23,
    position_size_vnd: sell ? null : 40_000_000,
    quantity: sell ? null : 2000,
    risk_amount_vnd: sell ? null : 2_000_000,
    risk_reward_ratio: sell ? null : 3,
    confidence: 0.7,
    time_horizon: "SWING_20D",
    reasoning: "Lock order test decision with enough text to pass validation.",
    invalidation_conditions: ["Daily close below 19.0 k VND"],
    supporting_signals: [],
    opposing_signals: [],
    market_regime_assumption: "PASS",
    metadata: { prompt_version: "test" },
  } as never;
}

async function fill(action: "BUY" | "ADD" | "EXIT" | "REDUCE", held: boolean) {
  const state = freshPaperState(held ? [openPosition({ id: "pos-a", symbol: "AAA" })] : []);
  const prisma = makeFakePaperPrisma(state);
  const writes = recordWrites(prisma);
  const result = await executeValidatedDecision(prisma, {
    portfolioId: "pf-1",
    agentDbId: "agent-1",
    decisionDbId: "dec-1",
    decision: decision(action),
    sessionDate: SESSION,
    bar: { low: 19.6, high: 20.4, close: 20 },
    validationCtx: {
      navVnd: 500_000_000,
      cashVnd: 100_000_000,
      currentExposureVnd: held ? 20_000_000 : 0,
      openPositionCount: held ? 1 : 0,
      newPositionsToday: 0,
      hasOpenPositionOnSymbol: held,
      tradable: true,
      prevCloseKVnd: 19.8,
      sessionCloseKVnd: 20,
    },
  });
  return { writes, result };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("paper-lab fills take the portfolio row before the position row", () => {
  it.each([
    ["BUY", false],
    ["ADD", true],
    ["EXIT", true],
    ["REDUCE", true],
  ] as const)("%s", async (action, held) => {
    const { writes, result } = await fill(action, held);
    expect(result.rejected).toBe(false);
    expect(writes[0]).toBe("paperPortfolio");
    expect(writes).toContain("paperPosition");
  });

  it("stop or target exit", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePaperPrisma(state);
    const writes = recordWrites(prisma);

    const closed = await markPositionsAndDetectExits(
      prisma,
      SESSION,
      new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]])
    );

    expect(closed).toBe(1);
    expect(writes.slice(0, 2)).toEqual(["paperPortfolio", "paperPosition"]);
  });
});
