import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeValidatedDecision,
  markPositionsAndDetectExits,
} from "@/lib/paper-lab/engine/paper-trading-engine";
import { PAPER_DEFAULT_FEE_BPS } from "@/lib/paper-lab/constants";
import { simulateFeeVnd } from "@/lib/paper-lab/engine/order-validator";
import { computeNotionalVnd } from "@/lib/paper-lab/engine/units";
import {
  START_CASH,
  freshPaperState as freshState,
  makeFakePaperPrisma as makeFakePrisma,
  openPosition as position,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

function netProceeds(priceKvnd: number, quantity: number): bigint {
  const notional = computeNotionalVnd(priceKvnd, quantity);
  return BigInt(notional - simulateFeeVnd(notional, PAPER_DEFAULT_FEE_BPS));
}

const SESSION = new Date("2026-12-21T00:00:00.000Z");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("paper-lab exits and the portfolio's cash", () => {
  it("credits both exits when two positions of one portfolio stop out in the same run", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([
      position({ id: "pos-a", symbol: "AAA" }),
      position({ id: "pos-b", symbol: "BBB", quantity: 500, avgEntryKvnd: 40, stopLossKvnd: 38, takeProfitKvnd: 48 }),
    ]);
    const marks = new Map([
      ["AAA", { low: 18.5, high: 20.1, close: 18.8 }],
      ["BBB", { low: 37, high: 40.2, close: 37.5 }],
    ]);

    const closed = await markPositionsAndDetectExits(makeFakePrisma(state), SESSION, marks);

    expect(closed).toBe(2);
    // Before the fix the second exit wrote "balance read before the loop + its
    // own proceeds", so the first exit's 18.97 m was lost.
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(
      START_CASH + netProceeds(19, 1000) + netProceeds(38, 500)
    );
    expect(state.positions.map((p) => p.status)).toEqual(["CLOSED", "CLOSED"]);
    expect(state.orders).toHaveLength(2);
    expect(state.trades).toHaveLength(2);
  });

  it("leaves the position open and the cash untouched when part of an exit cannot be written", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);

    await expect(
      markPositionsAndDetectExits(makeFakePrisma(state, "paperTrade.create"), SESSION, marks)
    ).rejects.toThrow("paperTrade.create failed");

    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.positions[0]!.status).toBe("OPEN");
    expect(state.positions[0]!.quantity).toBe(1000);
    expect(state.orders).toHaveLength(0);
    expect(state.trades).toHaveLength(0);
  });

  it("does not credit the cash again for a position another run already closed", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);
    const prisma = makeFakePrisma(state);
    // The position is read as open, then closed by someone else before the write.
    const realFindMany = prisma.paperPosition.findMany.bind(prisma.paperPosition);
    (prisma.paperPosition as unknown as { findMany: unknown }).findMany = async (args: never) => {
      const rows = await realFindMany(args);
      state.positions[0]!.status = "CLOSED";
      state.positions[0]!.quantity = 0;
      return rows;
    };

    const closed = await markPositionsAndDetectExits(prisma, SESSION, marks);

    expect(closed).toBe(0);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.orders).toHaveLength(0);
    expect(state.trades).toHaveLength(0);
  });

  it("sells what is left when an agent's REDUCE lands between the read and the exit", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);
    const prisma = makeFakePrisma(state);
    // Read as 1,000 shares open; half is sold by a REDUCE before the exit writes.
    const realFindMany = prisma.paperPosition.findMany.bind(prisma.paperPosition);
    (prisma.paperPosition as unknown as { findMany: unknown }).findMany = async (args: never) => {
      const rows = await realFindMany(args);
      state.positions[0]!.status = "PARTIAL";
      state.positions[0]!.quantity = 500;
      return rows;
    };
    const issues: string[] = [];

    const closed = await markPositionsAndDetectExits(prisma, SESSION, marks, issues);

    // Never the 1,000 that were read: the 500 that remain, and they ARE sold.
    // (Left for "the next pass", they missed this session's stop for good.)
    expect(closed).toBe(1);
    expect(issues).toEqual([]);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + netProceeds(19, 500));
    expect(state.positions[0]).toMatchObject({ status: "CLOSED", quantity: 0 });
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({ side: "SELL", quantity: 500 });
    expect(state.trades).toHaveLength(1);
    expect(state.trades[0]).toMatchObject({ quantity: 500 });
    expect(state.positions[0]!.lastMarkedSession).toEqual(SESSION);
  });

  it("a session that opens below the stop sells at the open, not at the stop", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    // Stop 19. The session gaps down: opens 18.2, trades 17.9 to 18.6.
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { open: 18.2, low: 17.9, high: 18.6, close: 18.4 }]]);

    expect(await markPositionsAndDetectExits(makeFakePrisma(state), SESSION, marks)).toBe(1);
    // Before: sold at 19, a price the session never traded at.
    expect(state.trades[0]).toMatchObject({ exitKvnd: 18.2, exitReason: "STOP_LOSS_HIT", quantity: 1000 });
    // R against the stop of 19 and the entry of 20: (18.2 - 20) / 1 = -1.8.
    expect(state.trades[0]!.rMultiple).toBeCloseTo(-1.8, 6);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + netProceeds(18.2, 1000));
  });

  it("a session that opens above the stop and falls through it still sells at the stop", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { open: 19.6, low: 18.5, high: 19.8, close: 18.8 }]]);
    expect(await markPositionsAndDetectExits(makeFakePrisma(state), SESSION, marks)).toBe(1);
    expect(state.trades[0]).toMatchObject({ exitKvnd: 19, exitReason: "STOP_LOSS_HIT" });
  });

  it("a session that opens above the target sells at the open; one that rises to it, at the target", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    // Target 24.
    const gap = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    await markPositionsAndDetectExits(makeFakePrisma(gap), SESSION, new Map([["AAA", { open: 24.6, low: 24.1, high: 25, close: 24.8 }]]));
    expect(gap.trades[0]).toMatchObject({ exitKvnd: 24.6, exitReason: "TAKE_PROFIT_HIT" });

    const reach = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    await markPositionsAndDetectExits(makeFakePrisma(reach), SESSION, new Map([["AAA", { open: 23.5, low: 23.2, high: 24.3, close: 24.1 }]]));
    expect(reach.trades[0]).toMatchObject({ exitKvnd: 24, exitReason: "TAKE_PROFIT_HIT" });
  });

  it("a session that opens above the target and later trades below the stop is a target exit at the open", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA", stopLossKvnd: 23.9 })]);
    await markPositionsAndDetectExits(makeFakePrisma(state), SESSION, new Map([["AAA", { open: 24.5, low: 23.5, high: 24.7, close: 23.6 }]]));
    // The open came first. Without an opening price the stop is still checked first.
    expect(state.trades[0]).toMatchObject({ exitKvnd: 24.5, exitReason: "TAKE_PROFIT_HIT" });
    const noOpen = freshState([position({ id: "pos-a", symbol: "AAA", stopLossKvnd: 23.9 })]);
    await markPositionsAndDetectExits(makeFakePrisma(noOpen), SESSION, new Map([["AAA", { low: 23.5, high: 24.7, close: 23.6 }]]));
    expect(noOpen.trades[0]).toMatchObject({ exitKvnd: 23.9, exitReason: "STOP_LOSS_HIT" });
  });

  it("a bar with no opening price fills at the stop, as before", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    for (const open of [undefined, null, 0]) {
      const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
      await markPositionsAndDetectExits(makeFakePrisma(state), SESSION, new Map([["AAA", { open, low: 17.9, high: 18.6, close: 18.4 }]]));
      expect(state.trades[0]).toMatchObject({ exitKvnd: 19 });
    }
  });

  /** The position is read as it is, then an agent's ADD changes it before the exit writes. */
  const addLandsAfterRead = (prisma: ReturnType<typeof makeFakePrisma>, state: ReturnType<typeof freshState>, after: Record<string, unknown>) => {
    const realFindMany = prisma.paperPosition.findMany.bind(prisma.paperPosition);
    (prisma.paperPosition as unknown as { findMany: unknown }).findMany = async (args: never) => {
      const rows = await realFindMany(args);
      Object.assign(state.positions[0]!, after);
      return rows;
    };
  };

  it("decides the exit again on the new stop when an ADD moved it: still hit, sold at the new stop", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);
    const prisma = makeFakePrisma(state);
    // Read: 1,000 at 20 with a stop of 19. After the ADD: 1,500 at 19.8, stop 18.7.
    addLandsAfterRead(prisma, state, { quantity: 1500, avgEntryKvnd: 19.8, stopLossKvnd: 18.7 });
    const issues: string[] = [];

    const closed = await markPositionsAndDetectExits(prisma, SESSION, marks, issues);

    expect(closed).toBe(1);
    expect(issues).toEqual([]);
    // Sold at 18.7, the stop it has now; not at 19, the stop that was read.
    expect(state.orders[0]).toMatchObject({ side: "SELL", quantity: 1500, priceKvnd: 18.7 });
    expect(state.trades[0]).toMatchObject({ quantity: 1500, exitKvnd: 18.7, entryKvnd: 19.8, exitReason: "STOP_LOSS_HIT" });
    // R is measured against the new stop: (18.7 - 19.8) / (19.8 - 18.7) = -1.
    expect(state.trades[0]!.rMultiple).toBeCloseTo(-1, 6);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + netProceeds(18.7, 1500));
  });

  it("does not sell at a stop the position no longer has: the new stop is below the bar", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);
    const prisma = makeFakePrisma(state);
    // After the ADD the stop is 18: the bar's low of 18.5 does not reach it.
    addLandsAfterRead(prisma, state, { quantity: 1500, avgEntryKvnd: 19.8, stopLossKvnd: 18 });
    const issues: string[] = [];

    const closed = await markPositionsAndDetectExits(prisma, SESSION, marks, issues);

    // Before: the 1,500 shares were sold at 19, a stop that was no longer theirs.
    expect(closed).toBe(0);
    expect(state.orders).toHaveLength(0);
    expect(state.trades).toHaveLength(0);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 1500, stopLossKvnd: 18 });
    // Checked for this session, and said out loud.
    expect(state.positions[0]!.lastMarkedSession).toEqual(SESSION);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/STOP_LOSS_HIT exit of AAA not made, its stop and target changed/);
  });

  it("takes the new target when an ADD lowered it into the bar", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    // The stop of 19 is hit on the read; after the change the stop is 18 and the target 20.
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);
    const prisma = makeFakePrisma(state);
    addLandsAfterRead(prisma, state, { quantity: 1500, avgEntryKvnd: 19.8, stopLossKvnd: 18, takeProfitKvnd: 20 });

    expect(await markPositionsAndDetectExits(prisma, SESSION, marks)).toBe(1);
    expect(state.trades[0]).toMatchObject({ quantity: 1500, exitKvnd: 20, exitReason: "TAKE_PROFIT_HIT" });
  });

  it("reports the exit, and sells nothing, when the position changes a second time", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const marks = new Map([["AAA", { low: 18.5, high: 20.1, close: 18.8 }]]);
    const prisma = makeFakePrisma(state);
    const realFindMany = prisma.paperPosition.findMany.bind(prisma.paperPosition);
    (prisma.paperPosition as unknown as { findMany: unknown }).findMany = async (args: never) => {
      const rows = await realFindMany(args);
      state.positions[0]!.quantity = 500;
      return rows;
    };
    // ...and again between the second read and the second sale.
    const realFindFirst = prisma.paperPosition.findFirst.bind(prisma.paperPosition);
    (prisma.paperPosition as unknown as { findFirst: unknown }).findFirst = async (args: never) => {
      const row = await realFindFirst(args);
      state.positions[0]!.quantity = 300;
      return row;
    };
    const issues: string[] = [];

    const closed = await markPositionsAndDetectExits(prisma, SESSION, marks, issues);

    expect(closed).toBe(0);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 300 });
    expect(state.orders).toHaveLength(0);
    expect(state.trades).toHaveLength(0);
    // Not silent: the session's errors carry it, and the position is not stamped.
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/STOP_LOSS_HIT exit of AAA not written/);
    expect(state.positions[0]!.lastMarkedSession).toBeNull();
  });

  it("adds an agent exit's proceeds to whatever the cash is at that moment", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePrisma(state);

    const result = await executeValidatedDecision(prisma, {
      portfolioId: "pf-1",
      agentDbId: "agent-1",
      decisionDbId: "dec-1",
      decision: {
        agent_id: "swing_trader",
        agent_version: "1.0.0",
        decision_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        date: "2026-12-21",
        symbol: "AAA",
        action: "EXIT",
        entry_price: null,
        stop_loss: null,
        take_profit: null,
        position_size_vnd: null,
        quantity: null,
        risk_amount_vnd: null,
        risk_reward_ratio: null,
        confidence: 0.6,
        time_horizon: "SWING_20D",
        reasoning: "Exit the position because the setup has been invalidated.",
        invalidation_conditions: [],
        supporting_signals: [],
        opposing_signals: [],
        market_regime_assumption: "PASS",
        metadata: { prompt_version: "test" },
      } as never,
      sessionDate: SESSION,
      bar: { low: 20.5, high: 21.4, close: 21 },
      validationCtx: {
        navVnd: 120_000_000,
        cashVnd: 100_000_000,
        currentExposureVnd: 20_000_000,
        openPositionCount: 1,
        newPositionsToday: 0,
        hasOpenPositionOnSymbol: true,
        tradable: true,
        prevCloseKVnd: 20.8,
        sessionCloseKVnd: 21,
      },
    });

    expect(result.rejected).toBe(false);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + netProceeds(21, 1000));
    expect(state.positions[0]!.status).toBe("CLOSED");
    expect(state.trades).toHaveLength(1);
    expect(state.decisions.get("dec-1")).toMatchObject({ validationStatus: "VALID" });
  });

  const agentSells = (state: ReturnType<typeof freshState>, action: "EXIT" | "REDUCE", quantity: number | null = null) =>
    executeValidatedDecision(makeFakePrisma(state), {
      portfolioId: "pf-1",
      decisionDbId: "dec-1",
      sessionDate: SESSION,
      bar: { open: 20, low: 19.5, high: 20.5, close: 20 },
      decision: { symbol: "AAA", action, quantity } as never,
      validationCtx: { hasOpenPositionOnSymbol: true, tradable: true } as never,
    } as never);

  it.each([625, 25])("an agent's EXIT sells all %i shares a price adjustment left, odd lot included", async (quantity) => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA", quantity })]);
    expect(await agentSells(state, "EXIT")).toMatchObject({ rejected: false });
    expect(state.positions[0]).toMatchObject({ status: "CLOSED", quantity: 0 });
    expect(state.trades).toHaveLength(1);
    expect(state.trades[0]).toMatchObject({ quantity });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + netProceeds(20, quantity));
  });

  it("a REDUCE is still held to the board lot", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA", quantity: 625 })]);
    expect(await agentSells(state, "REDUCE", 312)).toMatchObject({ rejected: false });
    expect(state.positions[0]).toMatchObject({ status: "PARTIAL", quantity: 325 });
    const small = freshState([position({ id: "pos-a", symbol: "AAA", quantity: 25 })]);
    expect(await agentSells(small, "REDUCE", 12)).toMatchObject({ rejected: true });
    expect(small.positions[0]).toMatchObject({ status: "OPEN", quantity: 25 });
  });
});
