import { describe, expect, it } from "vitest";
import { executeValidatedDecision } from "@/lib/paper-lab/engine/paper-trading-engine";
import { PAPER_DEFAULT_FEE_BPS } from "@/lib/paper-lab/constants";
import { simulateFeeVnd } from "@/lib/paper-lab/engine/order-validator";
import { computeNotionalVnd } from "@/lib/paper-lab/engine/units";
import {
  START_CASH,
  freshPaperState,
  makeFakePaperPrisma,
  type FailPoint,
  type FakePaperState,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

const SESSION = new Date("2026-12-21T00:00:00.000Z");

/** BUY 2,000 shares at 20 (40 m notional), stop 19, target 23. */
function buyDecision(overrides: Record<string, unknown> = {}) {
  return {
    agent_id: "swing_trader",
    agent_version: "1.0.0",
    decision_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    date: "2026-12-21",
    symbol: "AAA",
    action: "BUY",
    entry_price: 20,
    stop_loss: 19,
    take_profit: 23,
    position_size_vnd: 40_000_000,
    quantity: 2000,
    risk_amount_vnd: 2_000_000,
    risk_reward_ratio: 3,
    confidence: 0.7,
    time_horizon: "SWING_20D",
    reasoning: "Breakout with volume confirmation above the twenty day range.",
    invalidation_conditions: ["Daily close below 19.0 k VND"],
    supporting_signals: [],
    opposing_signals: [],
    market_regime_assumption: "PASS",
    metadata: { prompt_version: "test" },
    ...overrides,
  } as never;
}

function run(state: FakePaperState, decisionDbId: string, failOn?: FailPoint, navVnd = 500_000_000) {
  return executeValidatedDecision(makeFakePaperPrisma(state, failOn), {
    portfolioId: "pf-1",
    agentDbId: "agent-1",
    decisionDbId,
    decision: buyDecision(),
    sessionDate: SESSION,
    bar: { low: 19.6, high: 20.4, close: 20 },
    validationCtx: {
      navVnd,
      cashVnd: Number(state.portfolios.get("pf-1")!.cashVnd),
      currentExposureVnd: 0,
      openPositionCount: 0,
      newPositionsToday: 0,
      hasOpenPositionOnSymbol: false,
      tradable: true,
      prevCloseKVnd: 19.8,
      sessionCloseKVnd: 20,
    },
  });
}

const notional = computeNotionalVnd(20, 2000);
const cost = BigInt(notional + simulateFeeVnd(notional, PAPER_DEFAULT_FEE_BPS));

describe("paper-lab buy", () => {
  it("debits the cash, fills the order and opens the position together", async () => {
    const state = freshPaperState();

    const result = await run(state, "dec-1");

    expect(result.rejected).toBe(false);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH - cost);
    expect(state.orders).toMatchObject([{ side: "BUY", status: "FILLED", quantity: 2000 }]);
    expect(state.positions).toMatchObject([
      { symbol: "AAA", quantity: 2000, status: "OPEN", openedAt: SESSION },
    ]);
    expect(result.positionId).toBe(state.positions[0]!.id);
    expect(state.decisions.get("dec-1")).toMatchObject({ validationStatus: "VALID" });
  });

  it("leaves the cash untouched and no filled order when the position cannot be written", async () => {
    const state = freshPaperState();

    await expect(run(state, "dec-1", "paperPosition.create")).rejects.toThrow(
      "paperPosition.create failed"
    );

    // Before the transaction this left a FILLED order with the cash already
    // spent and no position.
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.orders).toHaveLength(0);
    expect(state.positions).toHaveLength(0);
    expect(state.decisions.get("dec-1")).toBeUndefined();
  });

  it("rejects the order instead of overdrawing when the cash went elsewhere after validation", async () => {
    const state = freshPaperState();
    const prisma = makeFakePaperPrisma(state);
    // Validation saw 100 m; another buy of the same portfolio then spent most of it.
    const realFindFirst = prisma.paperOrder.findFirst.bind(prisma.paperOrder);
    (prisma.paperOrder as unknown as { findFirst: unknown }).findFirst = async (args: never) => {
      state.portfolios.get("pf-1")!.cashVnd = BigInt(10_000_000);
      return realFindFirst(args);
    };

    const result = await executeValidatedDecision(prisma, {
      portfolioId: "pf-1",
      agentDbId: "agent-1",
      decisionDbId: "dec-1",
      decision: buyDecision(),
      sessionDate: SESSION,
      bar: { low: 19.6, high: 20.4, close: 20 },
      validationCtx: {
        navVnd: 500_000_000,
        cashVnd: 100_000_000,
        currentExposureVnd: 0,
        openPositionCount: 0,
        newPositionsToday: 0,
        hasOpenPositionOnSymbol: false,
        tradable: true,
        prevCloseKVnd: 19.8,
        sessionCloseKVnd: 20,
      },
    });

    expect(result).toMatchObject({ rejected: true, reason: "Insufficient cash after fees" });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(BigInt(10_000_000));
    expect(state.positions).toHaveLength(0);
    expect(state.orders).toMatchObject([{ status: "REJECTED" }]);
  });
});
