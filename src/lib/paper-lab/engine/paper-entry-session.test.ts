/**
 * A buy fills at the session's close. What the price did before that is not
 * the position's: it may not stop it out, reach its target or raise its trail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeValidatedDecision,
  markPositionsAndDetectExits,
} from "@/lib/paper-lab/engine/paper-trading-engine";
import type { SessionBar } from "@/lib/paper-lab/engine/fill-constraints";
import {
  START_CASH,
  freshPaperState,
  makeFakePaperPrisma,
  openPosition,
  type FakePaperState,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

const D1 = new Date("2026-12-28T00:00:00.000Z");
const D2 = new Date("2026-12-29T00:00:00.000Z");
const D3 = new Date("2026-12-30T00:00:00.000Z");

function trade(
  state: FakePaperState,
  sessionDate: Date,
  bar: SessionBar,
  d: { action?: "BUY" | "ADD"; stop: number; target: number; quantity?: number; id?: string }
) {
  const quantity = d.quantity ?? 1000;
  return executeValidatedDecision(makeFakePaperPrisma(state), {
    portfolioId: "pf-1",
    agentDbId: "agent-1",
    decisionDbId: d.id ?? "dec-1",
    decision: {
      agent_id: "devils_advocate",
      agent_version: "1.0.0",
      decision_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      date: sessionDate.toISOString().slice(0, 10),
      symbol: "AAA",
      action: d.action ?? "BUY",
      entry_price: bar.close,
      stop_loss: d.stop,
      take_profit: d.target,
      position_size_vnd: bar.close * 1000 * quantity,
      quantity,
      risk_amount_vnd: (bar.close - d.stop) * 1000 * quantity,
      risk_reward_ratio: 2.5,
      confidence: 0.7,
      time_horizon: "SWING_20D",
      reasoning: "Breakout with volume confirmation above the twenty day range.",
      invalidation_conditions: ["Daily close below the stop"],
      supporting_signals: [],
      opposing_signals: [],
      market_regime_assumption: "PASS",
      metadata: { prompt_version: "test" },
    } as never,
    sessionDate,
    bar,
    validationCtx: {
      navVnd: 500_000_000,
      cashVnd: Number(state.portfolios.get("pf-1")!.cashVnd),
      currentExposureVnd: 0,
      openPositionCount: 0,
      newPositionsToday: 0,
      hasOpenPositionOnSymbol: d.action === "ADD",
      tradable: true,
      prevCloseKVnd: bar.close,
      sessionCloseKVnd: bar.close,
    },
  });
}

const closeOut = (state: FakePaperState, session: Date, bar: SessionBar, issues?: string[]) =>
  markPositionsAndDetectExits(makeFakePaperPrisma(state), session, new Map([["AAA", bar]]), issues);

function stateOf(positions: ReturnType<typeof openPosition>[] = []) {
  const state = freshPaperState(positions);
  state.portfolios.get("pf-1")!.agent.slug = "devils_advocate";
  return state;
}

beforeEach(() => vi.stubEnv("PAPER_LAB_DNA_ENGINE", "true"));
afterEach(() => vi.unstubAllEnvs());

describe.each(["true", "false"])("the session a position is bought on (trailing engine: %s)", (dna) => {
  beforeEach(() => vi.stubEnv("PAPER_LAB_DNA_ENGINE", dna));

  it.each([
    ["opened under the stop (BSI, 25/12)", { open: 26.35, high: 28.1, low: 26.35, close: 27.2 }, 26.39, 29.22],
    ["traded under the stop, no opening price (scanner universe)", { high: 9, low: 8.4, close: 8.9 }, 8.544, 9.42],
    ["traded above the target (CMG, 28/12)", { open: 19.4, high: 19.9, low: 17.7, close: 17.7 }, 16.992, 19.111],
  ])("%s before the buy: stays open", async (_name, bar, stop, target) => {
    const state = stateOf();
    expect((await trade(state, D1, bar, { stop, target })).rejected).toBe(false);
    const bought = { ...state.positions[0]! };
    const cash = state.portfolios.get("pf-1")!.cashVnd;

    expect(await closeOut(state, D1, bar)).toBe(0);
    // Checked for the session and otherwise exactly as it was bought.
    expect(state.positions).toEqual([{ ...bought, lastMarkedSession: D1 }]);
    expect(state.trades).toEqual([]);

    // The session run again, or the manual mark after it, changes nothing.
    expect(await closeOut(state, D1, bar)).toBe(0);
    expect(state.positions).toEqual([{ ...bought, lastMarkedSession: D1 }]);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(cash);
  });
});

describe("the session after it", () => {
  it("the trail starts from the buy, not from a high before it (PAN, 28 and 29/12)", async () => {
    const state = stateOf();
    const day1 = { open: 16.45, high: 17.15, low: 16.45, close: 16.7 };
    await trade(state, D1, day1, { stop: 16.30524, target: 17.6869 });
    await closeOut(state, D1, day1);
    expect(state.positions[0]).toMatchObject({ highWaterMarkKvnd: 16.7, trailingStopKvnd: 16.30524, maxFavorableExcursionKvnd: 0, maxAdverseExcursionKvnd: 0 });

    expect(await closeOut(state, D2, { open: 16.5, high: 17.3, low: 16.5, close: 17 })).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", highWaterMarkKvnd: 17.3 });
    expect(state.positions[0]!.trailingStopKvnd as number).toBeCloseTo(17.3 - 0.39476, 6);

    // From there on the trail works as before.
    expect(await closeOut(state, D3, { open: 17, high: 17.1, low: 16.8, close: 16.9 })).toBe(1);
    expect(state.trades[0]).toMatchObject({ exitReason: "STOP_LOSS_HIT" });
  });

  it("a target reached before the buy is not waiting to be sold (CMG, 28 and 29/12)", async () => {
    const state = stateOf();
    // Closed at the floor: the exit found on it would have been kept for the next session.
    const day1 = { open: 19.4, high: 19.9, low: 17.7, close: 17.7, floorPrice: 17.7, ceilingPrice: 20.3, matchedVolume: 1e6 };
    await trade(state, D1, day1 as SessionBar, { stop: 16.992, target: 19.1111 });
    await closeOut(state, D1, day1 as SessionBar);
    expect(state.positions[0]!.pendingExitReason ?? null).toBeNull();
    expect(await closeOut(state, D2, { open: 17.5, high: 18.6, low: 17.4, close: 17.9 })).toBe(0);
    expect(state.positions[0]!.status).toBe("OPEN");
  });

  it("is checked like any other: a stop hit then is an exit", async () => {
    const state = stateOf();
    const day1 = { open: 20, high: 20.2, low: 19.8, close: 20 };
    await trade(state, D1, day1, { stop: 19, target: 23 });
    await closeOut(state, D1, day1);
    expect(await closeOut(state, D2, { open: 19.5, high: 19.6, low: 18.9, close: 19.2 })).toBe(1);
    expect(state.trades[0]).toMatchObject({ exitReason: "STOP_LOSS_HIT", exitKvnd: 19 });
  });
});

describe("adding to a position that was already held", () => {
  const held = () =>
    stateOf([
      openPosition({
        id: "pos-a", symbol: "AAA", avgEntryKvnd: 20, stopLossKvnd: 19, trailingStopKvnd: 19, takeProfitKvnd: 24,
        initialRiskPerShareKvnd: 1, highWaterMarkKvnd: 20.4, pendingExitReason: null,
      }),
    ]);

  it("the old shares are checked on the old levels, the new levels only from the next session", async () => {
    const state = held();
    // Low 20.2 is above the old stop and under the new one; high 22.1 is above the new target.
    const bar = { open: 20.5, high: 22.1, low: 20.2, close: 22 };
    expect((await trade(state, D1, bar, { action: "ADD", stop: 21.3, target: 22.05 })).rejected).toBe(false);
    expect(await closeOut(state, D1, bar)).toBe(0);
    expect(state.positions[0]).toMatchObject({
      status: "OPEN", quantity: 2000, avgEntryKvnd: 21, stopLossKvnd: 21.3, takeProfitKvnd: 22.05, lastMarkedSession: D1,
      highWaterMarkKvnd: 22, // the price of the add, not the high before it
    });
    // The trail the old shares had earned, from the old entry and risk.
    expect(state.positions[0]!.trailingStopKvnd as number).toBeCloseTo(22.1 - 1, 9);

    // Next session: the new levels count.
    expect(await closeOut(state, D2, { open: 21.8, high: 21.9, low: 21.2, close: 21.5 })).toBe(1);
    expect(state.trades[0]).toMatchObject({ exitReason: "STOP_LOSS_HIT", exitKvnd: 21.3, quantity: 2000 });
  });

  it.each([
    ["stop", { open: 20, high: 20.6, low: 18.9, close: 20.5 }, "STOP_LOSS_HIT", 19],
    ["target", { open: 22, high: 24.2, low: 21.9, close: 22.5 }, "TAKE_PROFIT_HIT", 24],
  ])("the old %s was reached during the session: nothing is added and the old shares go at that level", async (_n, bar, reason, price) => {
    const state = held();
    const result = await trade(state, D1, bar, { action: "ADD", stop: 17, target: 30 });
    expect(result.rejected).toBe(true);
    expect(result.reason).toContain(reason);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.orders).toMatchObject([{ status: "REJECTED" }]);
    expect(state.positions[0]).toMatchObject({ quantity: 1000, stopLossKvnd: 19, takeProfitKvnd: 24 });

    expect(await closeOut(state, D1, bar)).toBe(1);
    expect(state.trades).toMatchObject([{ exitReason: reason, exitKvnd: price, quantity: 1000 }]);
  });

  it("nothing is added under a trail this session's high has just raised above the price", async () => {
    const state = held();
    const bar = { open: 22, high: 23, low: 21, close: 21.5 }; // trail 23 − 1 = 22
    const result = await trade(state, D1, bar, { action: "ADD", stop: 19, target: 24 });
    expect(result).toMatchObject({ rejected: true });
    expect(state.positions[0]!.quantity).toBe(1000);
    await closeOut(state, D1, bar);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", trailingStopKvnd: 22, highWaterMarkKvnd: 23 });
  });

  it("a position bought and added to on one session is not checked on that session", async () => {
    const state = stateOf();
    const bar = { open: 19, high: 24, low: 18, close: 20 };
    await trade(state, D1, bar, { stop: 19, target: 23 });
    await trade(state, D1, bar, { action: "ADD", stop: 19, target: 23, id: "dec-2" });
    expect(state.positions).toHaveLength(1);
    expect(await closeOut(state, D1, bar)).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 2000, highWaterMarkKvnd: 20, trailingStopKvnd: 19 });
  });

  it("an add that lands while the position is being sold keeps it, and is not sold on its new levels", async () => {
    const state = held();
    const prisma = makeFakePaperPrisma(state);
    const real = prisma.paperPosition.findMany.bind(prisma.paperPosition);
    // Written by an add between this check's read and its sale.
    (prisma.paperPosition as unknown as { findMany: unknown }).findMany = async (args: never) => {
      const rows = await real(args);
      Object.assign(state.positions[0]!, { quantity: 2000, stopLossKvnd: 19.5, lastMarkedSession: D1 });
      return rows;
    };
    const issues: string[] = [];
    const closed = await markPositionsAndDetectExits(prisma, D1, new Map([["AAA", { open: 20, high: 20.5, low: 18.9, close: 20.3 }]]), issues);
    expect(closed).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 2000 });
    expect(issues).toHaveLength(1);
  });
});
