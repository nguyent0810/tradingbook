import type { PrismaClient } from "@/generated/prisma/client";

/**
 * A small in-memory stand-in for the tables the paper trading engine writes.
 * `$transaction` restores every table when its callback throws, the way the
 * database would, so tests can assert "all or nothing".
 */
export type Row = Record<string, unknown>;

export type FakePaperState = {
  portfolios: Map<string, { id: string; cashVnd: bigint; agent: { slug: string } }>;
  positions: Row[];
  orders: Row[];
  trades: Row[];
  decisions: Map<string, Row>;
  logs?: Row[];
};

export type FailPoint = "paperTrade.create" | "paperPosition.create" | "paperOrder.create";

function matchesCondition(value: unknown, cond: unknown): boolean {
  if (cond && typeof cond === "object" && !(cond instanceof Date)) {
    const c = cond as Row;
    if ("in" in c) return (c.in as unknown[]).includes(value);
    if ("not" in c) return (value ?? null) !== (c.not ?? null);
    if ("lt" in c) return (value as Date | bigint | number) < (c.lt as Date | bigint | number);
    if ("gte" in c) return (value as bigint | number) >= (c.gte as bigint | number);
    if ("lte" in c) return (value as bigint | number) <= (c.lte as bigint | number);
  }
  if (value instanceof Date && cond instanceof Date) return value.getTime() === cond.getTime();
  return value === cond;
}

export function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, cond]) => matchesCondition(row[key], cond));
}

function applyData(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const v = value as { increment?: number | bigint; decrement?: number | bigint };
      const delta = v.increment ?? (v.decrement != null ? -v.decrement : undefined);
      if (delta !== undefined) {
        row[key] =
          typeof delta === "bigint"
            ? ((row[key] as bigint | undefined) ?? BigInt(0)) + delta // a column default of 0
            : ((row[key] as number | undefined) ?? 0) + (delta as number);
        continue;
      }
    }
    row[key] = value;
  }
}

export function makeFakePaperPrisma(state: FakePaperState, failOn?: FailPoint): PrismaClient {
  let seq = 0;
  const fail = (point: FailPoint) => {
    if (failOn === point) throw new Error(`${point} failed`);
  };
  const client = {
    paperPosition: {
      findMany: async ({ where }: { where: Row }) =>
        state.positions
          .filter((p) => matches(p, where))
          .map((p) => ({
            ...p,
            // A snapshot, as a real query returns: later writes do not reach it.
            portfolio: { ...state.portfolios.get(p.portfolioId as string)! },
          })),
      findFirst: async ({ where }: { where: Row }) => {
        const found = state.positions.find((p) => matches(p, where));
        return found ? { ...found } : null;
      },
      create: async ({ data }: { data: Row }) => {
        fail("paperPosition.create");
        const row = { id: `position-${++seq}`, ...data };
        state.positions.push(row);
        return { ...row };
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
        fail("paperOrder.create");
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
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = [...state.portfolios.values()].filter((p) => matches(p as unknown as Row, where));
        for (const row of rows) applyData(row as unknown as Row, data);
        return { count: rows.length };
      },
    },
    paperTrade: {
      create: async ({ data }: { data: Row }) => {
        fail("paperTrade.create");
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
    systemLog: {
      create: async ({ data }: { data: Row }) => {
        (state.logs ??= []).push({ ...data });
        return data;
      },
      findMany: async ({ where }: { where: { jobName: string; contextJson: { path: string[]; equals: unknown } } }) =>
        (state.logs ?? []).filter(
          (l) => l.jobName === where.jobName && (l.contextJson as Row)[where.contextJson.path[0]!] === where.contextJson.equals
        ),
    },
    $transaction: async <T,>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const before = {
        portfolios: new Map([...state.portfolios].map(([k, v]) => [k, { ...v }])),
        positions: state.positions.map((p) => ({ ...p })),
        orders: [...state.orders],
        trades: [...state.trades],
        logs: [...(state.logs ?? [])],
        decisions: new Map([...state.decisions].map(([k, v]) => [k, { ...v }])),
      };
      try {
        return await fn(client);
      } catch (error) {
        state.portfolios = before.portfolios;
        state.positions = before.positions;
        state.orders = before.orders;
        state.trades = before.trades;
        state.logs = before.logs;
        state.decisions = before.decisions;
        throw error;
      }
    },
  };
  return client as unknown as PrismaClient;
}

export const START_CASH = BigInt(100_000_000);

export function freshPaperState(positions: Row[] = []): FakePaperState {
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

export function openPosition(overrides: Row): Row {
  return {
    portfolioId: "pf-1",
    status: "OPEN",
    quantity: 1000,
    avgEntryKvnd: 20,
    stopLossKvnd: 19,
    takeProfitKvnd: 24,
    corporateActionSession: null,
    trailingStopKvnd: null,
    highWaterMarkKvnd: null,
    initialRiskPerShareKvnd: 1,
    maxFavorableExcursionKvnd: 0,
    maxAdverseExcursionKvnd: 0,
    lastMarkedSession: null,
    openedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}
