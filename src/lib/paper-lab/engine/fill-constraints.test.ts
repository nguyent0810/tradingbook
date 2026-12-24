import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeValidatedDecision,
  markPositionsAndDetectExits,
  type BlockedExit,
} from "@/lib/paper-lab/engine/paper-trading-engine";
import {
  buyFillBlock,
  sellFillBlock,
  sessionCouldFillBuy,
  type SessionBar,
} from "@/lib/paper-lab/engine/fill-constraints";
import { validateAgentDecisionForExecution } from "@/lib/paper-lab/engine/order-validator";
import type { AgentDecisionOutput } from "@/lib/paper-lab/types/agent-decision.schema";
import {
  START_CASH,
  freshPaperState,
  makeFakePaperPrisma,
  openPosition,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

const S1 = new Date("2026-12-21T00:00:00.000Z");
const S2 = new Date("2026-12-22T00:00:00.000Z");
const S3 = new Date("2026-12-23T00:00:00.000Z");

function decision(overrides: Record<string, unknown> = {}): AgentDecisionOutput {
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
  } as AgentDecisionOutput;
}

const ctx = (overrides: Record<string, unknown> = {}) => ({
  navVnd: 500_000_000,
  cashVnd: 100_000_000,
  currentExposureVnd: 0,
  openPositionCount: 0,
  newPositionsToday: 0,
  hasOpenPositionOnSymbol: false,
  tradable: true,
  prevCloseKVnd: 19.8,
  sessionCloseKVnd: 20,
  ...overrides,
});

function execute(state: ReturnType<typeof freshPaperState>, d: AgentDecisionOutput, bar: SessionBar, c = ctx()) {
  return executeValidatedDecision(makeFakePaperPrisma(state), {
    portfolioId: "pf-1",
    agentDbId: "agent-1",
    decisionDbId: "dec-1",
    decision: d,
    sessionDate: S1,
    bar,
    validationCtx: c,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("what a session allows to be filled", () => {
  it("blocks a buy when the session closed at the ceiling, and only then", () => {
    expect(buyFillBlock({ low: 20, high: 21.4, close: 21.4, ceilingKvnd: 21.4 }, 100)).toBe("at_ceiling");
    // Touched the ceiling during the day and closed below it: buyable.
    expect(buyFillBlock({ low: 20, high: 21.4, close: 21.3, ceilingKvnd: 21.4 }, 100)).toBeNull();
  });

  it("blocks a sell when the session closed at the floor, and only then", () => {
    expect(sellFillBlock({ low: 18.6, high: 20, close: 18.6, floorKvnd: 18.6 }, 100)).toBe("at_floor");
    expect(sellFillBlock({ low: 18.6, high: 20, close: 18.7, floorKvnd: 18.6 }, 100)).toBeNull();
  });

  it("blocks an order above a tenth of the matched volume; exactly a tenth is allowed", () => {
    const bar = { low: 19, high: 20, close: 20, matchedVolume: 10_000 };
    expect(buyFillBlock(bar, 1000)).toBeNull();
    expect(buyFillBlock(bar, 1100)).toBe("exceeds_volume_cap");
    expect(sellFillBlock(bar, 1100)).toBe("exceeds_volume_cap");
    // A session with no matched trading fills nothing.
    expect(buyFillBlock({ ...bar, matchedVolume: 0 }, 100)).toBe("exceeds_volume_cap");
  });

  it("does not limit a bar that carries no ceiling, floor or volume", () => {
    const bar = { low: 19, high: 20, close: 20 };
    expect(buyFillBlock(bar, 1_000_000)).toBeNull();
    expect(sellFillBlock(bar, 1_000_000)).toBeNull();
  });
});

describe("whether a session could have filled an order of a given size", () => {
  // 50,000 shares at 20 = 1 bn matched; a tenth is 100 m.
  const bar = { low: 19.5, high: 20.2, close: 20, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 50_000 };

  it("needs a tenth of the session's matched value to cover the order", () => {
    expect(sessionCouldFillBuy(bar, 100_000_000)).toBe(true);
    expect(sessionCouldFillBuy(bar, 100_000_001)).toBe(false);
    expect(sessionCouldFillBuy({ ...bar, matchedVolume: 0 }, 1)).toBe(false);
  });

  it("is false for a session that closed at the ceiling, however much traded", () => {
    expect(sessionCouldFillBuy({ ...bar, close: 21.4, matchedVolume: 9_000_000 }, 100_000_000)).toBe(false);
  });

  it("does not judge a bar that carries no volume", () => {
    expect(sessionCouldFillBuy({ low: 19.5, high: 20.2, close: 20 }, 1e12)).toBe(true);
  });
});

describe("buys and the session's limits", () => {
  it("refuses a buy at the ceiling: a rejected order with the fixed code, cash untouched", async () => {
    const state = freshPaperState();
    const result = await execute(
      state,
      decision({ entry_price: 21.4, stop_loss: 20, take_profit: 25, risk_amount_vnd: 2_800_000 }),
      { low: 20.2, high: 21.4, close: 21.4, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 5_000_000 },
      ctx({ sessionCloseKVnd: 21.4, prevCloseKVnd: 20, ceilingKVnd: 21.4, floorKVnd: 18.6 })
    );

    expect(result.rejected).toBe(true);
    expect(result.reason).toMatch(/^at_ceiling: /);
    expect(state.orders).toMatchObject([{ status: "REJECTED", side: "BUY" }]);
    expect(state.positions).toHaveLength(0);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
  });

  it("refuses whole, never cuts down, a buy above a tenth of the matched volume", async () => {
    const state = freshPaperState();
    const result = await execute(state, decision(), {
      low: 19.6, high: 20.4, close: 20, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 15_000,
    });

    expect(result.reason).toMatch(/^exceeds_volume_cap: 2000 shares/);
    expect(state.positions).toHaveLength(0);
    expect(state.orders).toMatchObject([{ status: "REJECTED", quantity: 2000 }]);
  });

  it("fills the same buy when the session allows it", async () => {
    const state = freshPaperState();
    const result = await execute(state, decision(), {
      low: 19.6, high: 20.4, close: 20, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 20_000,
    });

    expect(result.rejected).toBe(false);
    expect(state.positions).toMatchObject([{ symbol: "AAA", quantity: 2000 }]);
  });

  it("checks the entry price against the session's own limits, not a flat 7%", () => {
    // UPCOM: +12% on the day is inside the 15% band and was refused by the 7% rule.
    const upcom = decision({ entry_price: 22.4, stop_loss: 21, take_profit: 26, risk_amount_vnd: 2_800_000 });
    const base = ctx({ prevCloseKVnd: 20, sessionCloseKVnd: 22.4 });
    expect(validateAgentDecisionForExecution(upcom, base)).toMatchObject({
      ok: false,
      reasons: ["Entry price outside VN limit band"],
    });
    expect(validateAgentDecisionForExecution(upcom, { ...base, ceilingKVnd: 23, floorKVnd: 17 })).toEqual({ ok: true });
    // And an entry above the real ceiling is refused.
    expect(
      validateAgentDecisionForExecution(upcom, { ...base, ceilingKVnd: 22, floorKVnd: 18 })
    ).toMatchObject({ ok: false, reasons: ["Entry price outside the session's floor and ceiling"] });
  });
});

describe("an agent's sell and the session's limits", () => {
  it("refuses an EXIT at the floor and leaves the position as it was", async () => {
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const result = await execute(
      state,
      decision({ action: "EXIT", entry_price: null, stop_loss: null, take_profit: null, quantity: null, risk_amount_vnd: null }),
      { low: 18.6, high: 19.5, close: 18.6, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 900_000 },
      ctx({ hasOpenPositionOnSymbol: true, sessionCloseKVnd: 18.6 })
    );

    expect(result.reason).toMatch(/^at_floor: /);
    expect(state.orders).toMatchObject([{ status: "REJECTED", side: "SELL", quantity: 1000, priceKvnd: 18.6 }]);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 1000 });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.trades).toHaveLength(0);
  });
});

describe("a stop that the session did not allow", () => {
  const floorBar: SessionBar = { low: 18.6, high: 19.4, close: 18.6, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 400_000 };

  it("is not sold on a session that closed at the floor; it is written on the position and reported", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const blocked: BlockedExit[] = [];

    const closed = await markPositionsAndDetectExits(
      makeFakePaperPrisma(state), S1, new Map([["AAA", floorBar]]), [], blocked
    );

    expect(closed).toBe(0);
    expect(state.positions[0]).toMatchObject({
      status: "OPEN",
      quantity: 1000,
      pendingExitReason: "STOP_LOSS_HIT",
      pendingExitSince: S1,
      lastMarkedSession: S1,
    });
    expect(state.orders).toHaveLength(0);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(blocked).toEqual([
      { agentSlug: "swing_trader", symbol: "AAA", positionId: "pos-a", reason: "STOP_LOSS_HIT", block: "at_floor", dueSince: "2026-12-21" },
    ]);
  });

  it("is sold at the close of the next session that allows it, even if the price is back above the stop", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePaperPrisma(state);
    await markPositionsAndDetectExits(prisma, S1, new Map([["AAA", floorBar]]));

    // Next session: a second floor close. Still held, still due since S1.
    const blocked: BlockedExit[] = [];
    await markPositionsAndDetectExits(
      prisma, S2,
      new Map([["AAA", { low: 17.3, high: 18, close: 17.3, ceilingKvnd: 19.9, floorKvnd: 17.3, matchedVolume: 300_000 }]]),
      [], blocked
    );
    expect(state.positions[0]).toMatchObject({ status: "OPEN", pendingExitSince: S1 });
    expect(blocked).toMatchObject([{ dueSince: "2026-12-21", block: "at_floor" }]);

    // Then a rebound that never touches the 19 stop again: low 19.2.
    const closed = await markPositionsAndDetectExits(
      prisma, S3,
      new Map([["AAA", { low: 19.2, high: 19.9, close: 19.5, ceilingKvnd: 19.9, floorKvnd: 16.1, matchedVolume: 800_000 }]])
    );

    expect(closed).toBe(1);
    expect(state.positions[0]).toMatchObject({ status: "CLOSED", quantity: 0 });
    expect(state.trades).toMatchObject([{ exitReason: "STOP_LOSS_HIT", exitKvnd: 19.5, quantity: 1000 }]);
    expect(state.orders).toMatchObject([{ side: "SELL", status: "FILLED", priceKvnd: 19.5 }]);
  });

  it("is not sold when the holding is more than a tenth of the session's matched volume", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const blocked: BlockedExit[] = [];

    await markPositionsAndDetectExits(
      makeFakePaperPrisma(state), S1,
      new Map([["AAA", { low: 18.7, high: 19.4, close: 18.9, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 6_000 }]]),
      [], blocked
    );

    expect(state.positions[0]).toMatchObject({ status: "OPEN", pendingExitReason: "STOP_LOSS_HIT" });
    expect(blocked).toMatchObject([{ block: "exceeds_volume_cap" }]);
  });

  it("sells a stop as before on a session that closed above the floor", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);

    const closed = await markPositionsAndDetectExits(
      makeFakePaperPrisma(state), S1,
      new Map([["AAA", { low: 18.6, high: 19.4, close: 18.8, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume: 400_000 }]])
    );

    expect(closed).toBe(1);
    expect(state.trades).toMatchObject([{ exitReason: "STOP_LOSS_HIT", exitKvnd: 19 }]);
    expect(state.positions[0]!.pendingExitReason ?? null).toBeNull();
  });
});

describe("an exit that is still waiting when the next session starts", () => {
  /** Stop hit on S1 with 6,000 shares matched: 1,000 held is over a tenth, so it waits. */
  const thin = (matchedVolume: number): SessionBar => ({ low: 18.7, high: 19.4, close: 18.9, ceilingKvnd: 21.4, floorKvnd: 18.6, matchedVolume });
  const waiting = async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([
      openPosition({ id: "pos-a", symbol: "AAA" }),
      openPosition({ id: "pos-b", symbol: "BBB" }),
    ]);
    const prisma = makeFakePaperPrisma(state);
    await markPositionsAndDetectExits(prisma, S1, new Map([["AAA", thin(6_000)], ["BBB", { low: 19.5, high: 20.5, close: 20 }]]));
    expect(state.positions[0]).toMatchObject({ pendingExitReason: "STOP_LOSS_HIT", pendingExitSince: S1 });
    return { state, prisma };
  };
  const on = (prisma: ReturnType<typeof makeFakePaperPrisma>, d: AgentDecisionOutput, bar: SessionBar, held = true) =>
    executeValidatedDecision(prisma, {
      portfolioId: "pf-1", agentDbId: "agent-1", decisionDbId: "dec-" + d.action, decision: d, sessionDate: S2, bar,
      validationCtx: ctx({ hasOpenPositionOnSymbol: held, openPositionCount: 2, sessionCloseKVnd: bar.close }),
    });
  const sale = { quantity: null, entry_price: null, stop_loss: null, take_profit: null, position_size_vnd: null, risk_amount_vnd: null, risk_reward_ratio: null };

  it("is filled before the agents decide, and only it: other positions wait for the close-out", async () => {
    const { state, prisma } = await waiting();
    const s2 = new Map<string, SessionBar>([["AAA", thin(800_000)], ["BBB", { low: 18.5, high: 20.5, close: 19.5 }]]);

    // Before the agents: the pending exit only. BBB's stop (19) is inside its bar and is NOT checked yet.
    expect(await markPositionsAndDetectExits(prisma, S2, s2, [], [], { only: "pending" })).toBe(1);
    expect(state.positions[0]).toMatchObject({ status: "CLOSED", quantity: 0 });
    expect(state.trades).toMatchObject([{ exitReason: "STOP_LOSS_HIT", exitKvnd: 18.9, quantity: 1000 }]);
    expect(state.positions[1]).toMatchObject({ status: "OPEN", lastMarkedSession: S1 });

    // The close-out: BBB is checked now; AAA is not sold a second time.
    expect(await markPositionsAndDetectExits(prisma, S2, s2)).toBe(1);
    expect(state.trades).toHaveLength(2);
    expect(state.trades[1]).toMatchObject({ exitReason: "STOP_LOSS_HIT", exitKvnd: 19 });
  });

  it("while it still cannot be filled, an agent's ADD or BUY on the symbol is refused", async () => {
    const { state, prisma } = await waiting();
    const s2 = new Map<string, SessionBar>([["AAA", thin(6_000)]]);
    expect(await markPositionsAndDetectExits(prisma, S2, s2, [], [], { only: "pending" })).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", pendingExitSince: S1, lastMarkedSession: S2 });

    for (const action of ["ADD", "BUY"] as const) {
      const result = await on(prisma, decision({ action, quantity: 100, entry_price: 18.9, stop_loss: 18, take_profit: 21.6, position_size_vnd: 1_890_000 }), thin(6_000));
      expect(result.rejected).toBe(true);
      expect(result.reason).toBe("Exit pending (STOP_LOSS_HIT): nothing is bought into a position that is waiting to be sold");
    }
    expect(state.positions[0]).toMatchObject({ quantity: 1000, avgEntryKvnd: 20, stopLossKvnd: 19, pendingExitReason: "STOP_LOSS_HIT" });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.orders.every((o) => o.status === "REJECTED")).toBe(true);

    // The close-out of the same session leaves it as it is: tried once per session.
    expect(await markPositionsAndDetectExits(prisma, S2, s2)).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", pendingExitSince: S1 });
  });

  it("an agent's sale of part of it is that same exit: the trade keeps the stop as its reason, the rest stays for sale", async () => {
    const { state, prisma } = await waiting();
    const bar = thin(6_000);
    await markPositionsAndDetectExits(prisma, S2, new Map([["AAA", bar]]), [], [], { only: "pending" });

    // 500 of 1,000 is within a tenth of 6,000.
    const reduced = await on(prisma, decision({ action: "REDUCE", ...sale, quantity: 500 }), bar);
    expect(reduced.rejected).toBe(false);
    expect(state.trades).toMatchObject([{ exitReason: "STOP_LOSS_HIT", quantity: 500 }]);
    expect(state.positions[0]).toMatchObject({ status: "PARTIAL", quantity: 500, pendingExitReason: "STOP_LOSS_HIT", pendingExitSince: S1 });
    // Open risk is for the 500 still held: (entry - stop) x 500, not the figure of the 1,000.
    const left = state.positions[0]!;
    expect(left.riskAmountVnd).toBe(BigInt(Math.round(((left.avgEntryKvnd as number) - (left.stopLossKvnd as number)) * 1000 * 500)));
    expect(Number(left.riskAmountVnd)).toBeGreaterThan(0);

    // A position with nothing pending is an agent exit, as before.
    const other = await on(prisma, decision({ action: "EXIT", symbol: "BBB", ...sale }), { low: 19.5, high: 20.5, close: 20 });
    expect(other.rejected).toBe(false);
    expect(state.trades[1]).toMatchObject({ exitReason: "AGENT_EXIT", quantity: 1000 });
  });
});
