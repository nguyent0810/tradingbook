import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Immutable stop history (#22), at the server-action seam: DB and session are
 * mocked; the action code (history row, loosening flag, trailing stop, R basis) is real.
 */

const getSession = vi.hoisted(() => vi.fn());
const tradeFindFirst = vi.hoisted(() => vi.fn());
const tradeFindUnique = vi.hoisted(() => vi.fn());
const tradeUpdate = vi.hoisted(() => vi.fn());
const tradeCreate = vi.hoisted(() => vi.fn());
const stopChangeCreate = vi.hoisted(() => vi.fn());
const stockSymbolFindUnique = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const tx = {
    trade: { update: tradeUpdate },
    tradeStopChange: { create: stopChangeCreate },
  };
  return {
    prisma: {
      trade: {
        findFirst: tradeFindFirst,
        findUnique: tradeFindUnique,
        update: tradeUpdate,
        create: tradeCreate,
      },
      stockSymbol: { findUnique: stockSymbolFindUnique },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

vi.mock("@/lib/trades/symbol-adv", () => ({ loadSymbolAdvVnd: vi.fn() }));
// Khoá rủi ro (#29) có test riêng ở `trades-risk-lock.test.ts`; ở đây tài khoản luôn mở.
vi.mock("@/lib/risk-locks/load-lock-state", () => ({
  guardRealMoneyTradeCreation: async () => ({ ok: true }),
  loadRiskLockState: async () => ({ hardCap: null }),
}));
vi.mock("@/lib/terminal/load-terminal-verdict", () => ({
  loadTerminalVerdict: vi.fn(),
}));
vi.mock("@/lib/trading-account-risk-config", () => ({
  getTradingAccountEquityVnd: vi.fn(),
  getPositionSizingConfig: vi.fn(),
}));
vi.mock("@/lib/trades/load-screen-trade-suggestions", () => ({
  loadSetupTradeSuggestion: vi.fn(),
}));

const { updateTradeStopLoss, closeTrade, createManualTrade } =
  await import("./trades");

function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

const openTrade = {
  id: "t1",
  userId: "u1",
  symbol: "FPT",
  direction: "LONG" as const,
  status: "OPEN" as const,
  entryPrice: 100,
  quantity: 1000,
  fees: 0,
  takeProfit: null,
  stopLoss: 90,
  initialStopLoss: 90,
  stopLoosenedAt: null as Date | null,
};

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ userId: "u1", email: "a@b.c" });
  tradeFindFirst.mockResolvedValue({ ...openTrade });
  tradeFindUnique.mockResolvedValue({ ...openTrade });
  tradeUpdate.mockResolvedValue({});
  stopChangeCreate.mockResolvedValue({});
});

describe("updateTradeStopLoss - history", () => {
  it("writes a TradeStopChange row with from/to in the same transaction as the update", async () => {
    const state = await updateTradeStopLoss(
      undefined as never,
      form({ tradeId: "t1", stopLoss: "95" }),
    );
    expect(state?.success).toBe(true);
    expect(stopChangeCreate).toHaveBeenCalledTimes(1);
    expect(stopChangeCreate.mock.calls[0][0].data).toMatchObject({
      tradeId: "t1",
      fromPrice: 90,
      toPrice: 95,
      isLoosening: false,
    });
    expect(tradeUpdate.mock.calls[0][0].data).toMatchObject({ stopLoss: 95 });
    expect(tradeUpdate.mock.calls[0][0].data.stopLoosenedAt).toBeUndefined();
  });

  it("lowering the stop is flagged on the history row and on the trade", async () => {
    const state = await updateTradeStopLoss(
      undefined as never,
      form({ tradeId: "t1", stopLoss: "85" }),
    );
    expect(state?.success).toBe(true);
    expect(stopChangeCreate.mock.calls[0][0].data).toMatchObject({
      fromPrice: 90,
      toPrice: 85,
      isLoosening: true,
    });
    expect(tradeUpdate.mock.calls[0][0].data.stopLoosenedAt).toBeInstanceOf(
      Date,
    );
  });

  it("accepts a trailing stop at or above the entry price", async () => {
    for (const price of ["100", "112"]) {
      stopChangeCreate.mockClear();
      const state = await updateTradeStopLoss(
        undefined as never,
        form({ tradeId: "t1", stopLoss: price }),
      );
      expect(state?.success).toBe(true);
      expect(stopChangeCreate.mock.calls[0][0].data.isLoosening).toBe(false);
    }
  });

  it("SHORT: raising the stop is loosening and flagged; lowering it is not", async () => {
    tradeFindFirst.mockResolvedValue({ ...openTrade, direction: "SHORT", stopLoss: 110, initialStopLoss: 110 });
    await updateTradeStopLoss(undefined as never, form({ tradeId: "t1", stopLoss: "115" }));
    expect(stopChangeCreate.mock.calls[0][0].data.isLoosening).toBe(true);
    expect(tradeUpdate.mock.calls[0][0].data.stopLoosenedAt).toBeInstanceOf(Date);

    stopChangeCreate.mockClear();
    tradeUpdate.mockClear();
    await updateTradeStopLoss(undefined as never, form({ tradeId: "t1", stopLoss: "105" }));
    expect(stopChangeCreate.mock.calls[0][0].data.isLoosening).toBe(false);
    expect(tradeUpdate.mock.calls[0][0].data.stopLoosenedAt).toBeUndefined();
  });

  it("first stop on a stop-less trade becomes initialStopLoss, history from null, not loosening", async () => {
    tradeFindFirst.mockResolvedValue({ ...openTrade, stopLoss: null, initialStopLoss: null });
    await updateTradeStopLoss(undefined as never, form({ tradeId: "t1", stopLoss: "92" }));
    expect(stopChangeCreate.mock.calls[0][0].data).toMatchObject({
      fromPrice: null,
      toPrice: 92,
      reason: "INITIAL",
      isLoosening: false,
    });
    expect(tradeUpdate.mock.calls[0][0].data).toMatchObject({ stopLoss: 92, initialStopLoss: 92 });
    expect(tradeUpdate.mock.calls[0][0].data.stopLoosenedAt).toBeUndefined();
  });

  it("a legacy trade without initialStopLoss gets the overwritten stop frozen as its initial one", async () => {
    tradeFindFirst.mockResolvedValue({ ...openTrade, initialStopLoss: null });
    await updateTradeStopLoss(
      undefined as never,
      form({ tradeId: "t1", stopLoss: "95" }),
    );
    expect(tradeUpdate.mock.calls[0][0].data).toMatchObject({
      stopLoss: 95,
      initialStopLoss: 90,
    });
  });
});

describe("closeTrade - R basis", () => {
  it("measures R against the initial stop, not the trailed one", async () => {
    // entry 100, initial stop 90 (risk 10), stop since trailed to 105. Exit 120.
    tradeFindUnique.mockResolvedValue({
      ...openTrade,
      stopLoss: 105,
      initialStopLoss: 90,
    });
    const state = await closeTrade(
      undefined as never,
      form({
        tradeId: "t1",
        exitPrice: "120",
        exitReason: "",
        exitDiscipline: "",
        exitNote: "",
      }),
    );
    expect(state?.success).toBe(true);
    expect(tradeUpdate.mock.calls[0][0].data.rMultiple).toBeCloseTo(2, 10);
  });

  it("a legacy trade without initialStopLoss falls back to the current stop", async () => {
    tradeFindUnique.mockResolvedValue({
      ...openTrade,
      stopLoss: 90,
      initialStopLoss: null,
    });
    const state = await closeTrade(
      undefined as never,
      form({
        tradeId: "t1",
        exitPrice: "120",
        exitReason: "",
        exitDiscipline: "",
        exitNote: "",
      }),
    );
    expect(state?.success).toBe(true);
    expect(tradeUpdate.mock.calls[0][0].data.rMultiple).toBeCloseTo(2, 10);
  });

  it("a trade whose stop was loosened closes as RULE_VIOLATION even if FOLLOWED_PLAN is ticked", async () => {
    tradeFindUnique.mockResolvedValue({
      ...openTrade,
      stopLoosenedAt: new Date(),
    });
    await closeTrade(
      undefined as never,
      form({
        tradeId: "t1",
        exitPrice: "120",
        exitReason: "",
        exitDiscipline: "FOLLOWED_PLAN",
        exitNote: "",
      }),
    );
    expect(tradeUpdate.mock.calls[0][0].data.exitDiscipline).toBe(
      "RULE_VIOLATION",
    );
  });
});

describe("trade creation records the initial stop", () => {
  it("manual trade sets initialStopLoss = stopLoss", async () => {
    stockSymbolFindUnique.mockResolvedValue({ id: "s1" });
    tradeCreate.mockResolvedValue({ symbol: "FPT" });
    await createManualTrade(
      undefined as never,
      form({
        symbol: "FPT",
        entryPrice: "100",
        quantity: "100",
        stopLoss: "92",
        takeProfit: "",
        fees: "0",
        notes: "",
      }),
    );
    expect(tradeCreate.mock.calls[0][0].data).toMatchObject({
      stopLoss: 92,
      initialStopLoss: 92,
    });
  });
});

describe("chốt nhầm đơn vị ở server (đồng ↔ nghìn ₫)", () => {
  const vndTrade = { ...openTrade, entryPrice: 20_000, stopLoss: 19_000, initialStopLoss: 19_000 };

  it("closeTrade: lệnh nhập theo đồng, giá thoát gõ theo nghìn ₫ bị từ chối và KHÔNG ghi gì", async () => {
    tradeFindUnique.mockResolvedValue({ ...vndTrade });
    const state = await closeTrade(undefined as never, form({ tradeId: "t1", exitPrice: "21", exitReason: "", exitDiscipline: "", exitNote: "" }));
    expect(state?.success).toBeFalsy();
    expect(state?.errors?.exitPrice?.[0]).toContain("Lệnh này ghi giá theo ₫");
    expect(tradeUpdate).not.toHaveBeenCalled();
  });

  it("closeTrade: lệnh nghìn ₫, giá thoát gõ theo đồng bị từ chối và KHÔNG ghi gì", async () => {
    const state = await closeTrade(undefined as never, form({ tradeId: "t1", exitPrice: "105000", exitReason: "", exitDiscipline: "", exitNote: "" }));
    expect(state?.errors?.exitPrice?.[0]).toContain("Lệnh này ghi giá theo nghìn ₫");
    expect(tradeUpdate).not.toHaveBeenCalled();
  });

  it("closeTrade: giá thoát đúng đơn vị của lệnh nhập theo đồng vẫn được ghi", async () => {
    tradeFindUnique.mockResolvedValue({ ...vndTrade });
    await closeTrade(undefined as never, form({ tradeId: "t1", exitPrice: "21350", exitReason: "", exitDiscipline: "", exitNote: "" }));
    expect(tradeUpdate).toHaveBeenCalledTimes(1);
    expect(tradeUpdate.mock.calls[0][0].data).toMatchObject({ exitPrice: 21_350 });
  });

  it("updateTradeStopLoss: cắt lỗ gõ sai đơn vị bị từ chối, không có dòng lịch sử nào", async () => {
    tradeFindFirst.mockResolvedValue({ ...vndTrade });
    const state = await updateTradeStopLoss(undefined as never, form({ tradeId: "t1", stopLoss: "19" }));
    expect(state?.errors?.stopLoss?.[0]).toContain("hãy nhập cắt lỗ theo ₫");
    expect(stopChangeCreate).not.toHaveBeenCalled();
    expect(tradeUpdate).not.toHaveBeenCalled();
  });

  it("updateTradeStopLoss: cắt lỗ đúng đơn vị được lưu, thông báo ghi đúng đơn vị của lệnh", async () => {
    tradeFindFirst.mockResolvedValue({ ...vndTrade });
    const state = await updateTradeStopLoss(undefined as never, form({ tradeId: "t1", stopLoss: "19500" }));
    expect(state?.success).toBe(true);
    expect(state?.message).toContain("19.500 ₫.");
    expect(state?.message).not.toContain("nghìn ₫");
  });
});
