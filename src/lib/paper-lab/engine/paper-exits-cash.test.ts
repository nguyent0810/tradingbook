import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  executeValidatedDecision,
  markPositionsAndDetectExits,
} from "@/lib/paper-lab/engine/paper-trading-engine";
import { PAPER_DEFAULT_FEE_BPS } from "@/lib/paper-lab/constants";
import { simulateFeeVnd } from "@/lib/paper-lab/engine/order-validator";
import { computeNotionalVnd } from "@/lib/paper-lab/engine/units";

type Row = Record<string, unknown>;

type FakeState = {
  portfolios: Map<string, { id: string; cashVnd: bigint; agent: { slug: string } }>;
  positions: Row[];
  orders: Row[];
  trades: Row[];
  decisions: Map<string, Row>;
};

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === "object" && "in" in (cond as Row)) {
      return ((cond as { in: unknown[] }).in).includes(row[key]);
    }
    return row[key] === cond;
  });
}

function applyData(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === "object" && "increment" in (value as Row)) {
      const inc = (value as { increment: number | bigint }).increment;
      row[key] =
        typeof inc === "bigint" ? (row[key] as bigint) + inc : (row[key] as number) + inc;
    } else {
      row[key] = value;
    }
  }
}

/**
 * A small in-memory stand-in for the tables an exit touches. `failOn` makes one
 * write throw, and `$transaction` then restores every table to what it held
 * before the callback, the way the database would.
 */
function makeFakePrisma(state: FakeState, failOn?: "paperTrade.create") {
  let seq = 0;
  const client = {
    paperPosition: {
      findMany: async ({ where }: { where: Row }) =>
        state.positions
          .filter((p) => matches(p, where))
          .map((p) => ({
            ...p,
            // Snapshot, as a real query returns: later writes do not reach it.
            portfolio: { ...state.portfolios.get(p.portfolioId as string)! },
          })),
      findFirst: async ({ where }: { where: Row }) => {
        const found = state.positions.find((p) => matches(p, where));
        return found ? { ...found } : null;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = state.positions.find((p) => matches(p, where))!;
        applyData(row, data);
        return { ...row };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = state.positions.filter((p) => matches(p, where));
        for (const row of rows) applyData(row, data);
        return { count: rows.length };
      },
    },
    paperOrder: {
      findFirst: async ({ where }: { where: Row }) =>
        state.orders.find((o) => matches(o, where)) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `order-${++seq}`, ...data };
        state.orders.push(row);
        return row;
      },
    },
    paperPortfolio: {
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({
        ...state.portfolios.get(where.id)!,
      }),
      update: async ({ where, data }: { where: { id: string }; data: Row }) => {
        const row = state.portfolios.get(where.id)!;
        applyData(row as unknown as Row, data);
        return { ...row };
      },
    },
    paperTrade: {
      create: async ({ data }: { data: Row }) => {
        if (failOn === "paperTrade.create") throw new Error("trade write failed");
        const row = { id: `trade-${++seq}`, ...data };
        state.trades.push(row);
        return row;
      },
    },
    agentDecision: {
      update: async ({ where, data }: { where: { id: string }; data: Row }) => {
        const row = state.decisions.get(where.id) ?? {};
        applyData(row, data);
        state.decisions.set(where.id, row);
        return row;
      },
    },
    $transaction: async <T,>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const before = {
        portfolios: new Map([...state.portfolios].map(([k, v]) => [k, { ...v }])),
        positions: state.positions.map((p) => ({ ...p })),
        orders: [...state.orders],
        trades: [...state.trades],
        decisions: new Map([...state.decisions].map(([k, v]) => [k, { ...v }])),
      };
      try {
        return await fn(client);
      } catch (error) {
        state.portfolios = before.portfolios;
        state.positions = before.positions;
        state.orders = before.orders;
        state.trades = before.trades;
        state.decisions = before.decisions;
        throw error;
      }
    },
  };
  return client as unknown as PrismaClient;
}

function position(overrides: Row): Row {
  return {
    portfolioId: "pf-1",
    status: "OPEN",
    quantity: 1000,
    avgEntryKvnd: 20,
    stopLossKvnd: 19,
    takeProfitKvnd: 24,
    trailingStopKvnd: null,
    highWaterMarkKvnd: null,
    initialRiskPerShareKvnd: 1,
    maxFavorableExcursionKvnd: 0,
    maxAdverseExcursionKvnd: 0,
    openedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

function netProceeds(priceKvnd: number, quantity: number): bigint {
  const notional = computeNotionalVnd(priceKvnd, quantity);
  return BigInt(notional - simulateFeeVnd(notional, PAPER_DEFAULT_FEE_BPS));
}

const SESSION = new Date("2026-12-21T00:00:00.000Z");
const START_CASH = BigInt(100_000_000);

function freshState(positions: Row[]): FakeState {
  return {
    portfolios: new Map([
      ["pf-1", { id: "pf-1", cashVnd: START_CASH, agent: { slug: "swing_trader" } }],
    ]),
    positions,
    orders: [],
    trades: [],
    decisions: new Map(),
  };
}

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
    ).rejects.toThrow("trade write failed");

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
});
