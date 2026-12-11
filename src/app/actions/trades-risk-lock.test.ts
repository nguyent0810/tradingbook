import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every real-money trade creation path calls the risk-lock guard FIRST (#29):
 * when it refuses, nothing else is read and no trade is created.
 */

const getSession = vi.hoisted(() => vi.fn());
const guardRealMoneyTradeCreation = vi.hoisted(() => vi.fn());
const tradeCreate = vi.hoisted(() => vi.fn());
const setupFindUnique = vi.hoisted(() => vi.fn());
const stockSymbolFindUnique = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/risk-locks/load-lock-state", () => ({ guardRealMoneyTradeCreation }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    trade: { create: tradeCreate, findFirst: vi.fn(), findMany: vi.fn() },
    setupCandidate: { findUnique: setupFindUnique },
    stockSymbol: { findUnique: stockSymbolFindUnique },
  },
}));
vi.mock("@/lib/trades/symbol-adv", () => ({ loadSymbolAdvVnd: vi.fn() }));
vi.mock("@/lib/terminal/load-terminal-verdict", () => ({ loadTerminalVerdict: vi.fn() }));
vi.mock("@/lib/trading-account-risk-config", () => ({
  getTradingAccountEquityVnd: vi.fn(),
  getPositionSizingConfig: vi.fn(),
}));
vi.mock("@/lib/trades/load-screen-trade-suggestions", () => ({ loadSetupTradeSuggestion: vi.fn() }));

const { createTradeFromSetup, createManualTrade } = await import("./trades");

const LOCKED = {
  ok: false,
  message: "Chưa ghi lệnh: tạo lệnh tiền thật mới đang bị khoá. Kill switch đang bật.",
  state: {},
};

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  getSession.mockResolvedValue({ userId: "u1", email: "a@b.c" });
  guardRealMoneyTradeCreation.mockResolvedValue(LOCKED);
});
afterEach(() => vi.clearAllMocks());

describe("guard blocks creation when locked", () => {
  it("createTradeFromSetup", async () => {
    const r = await createTradeFromSetup(undefined, fd({ setupId: "s1", confirmedEntryPrice: "20" }));
    expect(r).toEqual({ message: LOCKED.message });
    expect(guardRealMoneyTradeCreation).toHaveBeenCalledWith("u1");
    expect(setupFindUnique).not.toHaveBeenCalled();
    expect(tradeCreate).not.toHaveBeenCalled();
  });

  it("createManualTrade", async () => {
    const r = await createManualTrade(
      undefined,
      fd({ symbol: "FPT", entryPrice: "100", quantity: "100", stopLoss: "95" })
    );
    expect(r).toEqual({ message: LOCKED.message });
    expect(guardRealMoneyTradeCreation).toHaveBeenCalledWith("u1");
    expect(stockSymbolFindUnique).not.toHaveBeenCalled();
    expect(tradeCreate).not.toHaveBeenCalled();
  });
});
