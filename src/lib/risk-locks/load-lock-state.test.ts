import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The server guard at its DB seam: what it reads, the kVND → VND conversion, the
 * immutable hard-cap record, and fail-closed on a failed read.
 */

const tradeFindMany = vi.hoisted(() => vi.fn());
const reviewFindMany = vi.hoisted(() => vi.fn());
const eventFindMany = vi.hoisted(() => vi.fn());
const eventCreate = vi.hoisted(() => vi.fn());
const getTradingAccountEquityVnd = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({
  prisma: {
    trade: { findMany: tradeFindMany },
    haltReview: { findMany: reviewFindMany },
    riskLockEvent: { findMany: eventFindMany, create: eventCreate },
  },
}));
vi.mock("@/lib/trading-account-risk-config", () => ({ getTradingAccountEquityVnd }));

const { guardRealMoneyTradeCreation, loadRiskLockState } = await import("./load-lock-state");

const MON = new Date("2026-11-02T03:00:00Z");

beforeEach(() => {
  getTradingAccountEquityVnd.mockResolvedValue(100_000_000);
  tradeFindMany.mockResolvedValue([]);
  reviewFindMany.mockResolvedValue([]);
  eventFindMany.mockResolvedValue([]);
  eventCreate.mockResolvedValue({});
});
afterEach(() => vi.clearAllMocks());

describe("guardRealMoneyTradeCreation", () => {
  it("allows creation when nothing is locked", async () => {
    expect(await guardRealMoneyTradeCreation("u1")).toEqual({ ok: true });
    expect(tradeFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "u1", status: "CLOSED" } }));
  });

  it("reads realizedPnl as thousand ₫: −3,000 kVND on 100M is −3% weekly loss", async () => {
    tradeFindMany.mockResolvedValue([
      { id: "a", symbol: "AAA", exitDate: MON, entryPrice: 20, realizedPnl: -2_990, exitDiscipline: "FOLLOWED_PLAN" },
    ]);
    expect((await guardRealMoneyTradeCreation("u1")).ok).toBe(true);
    tradeFindMany.mockResolvedValue([
      { id: "a", symbol: "AAA", exitDate: MON, entryPrice: 20, realizedPnl: -3_000, exitDiscipline: "FOLLOWED_PLAN" },
    ]);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) {
      expect(g.state.status).toBe("SOFT_HALT");
      expect(g.message).toMatch(/lỗ tuần/);
    }
  });

  it("blocks while the kill switch is engaged", async () => {
    eventFindMany.mockResolvedValue([{ kind: "KILL_SWITCH_ENGAGED", createdAt: MON, reason: null }]);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.state.status).toBe("KILL_SWITCH");
  });

  it("fails closed when a read throws", async () => {
    tradeFindMany.mockRejectedValue(new Error("db down"));
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) {
      expect(g.state.status).toBe("UNAVAILABLE");
      expect(g.message).toMatch(/db down/);
    }
  });

  it("fails closed with no capital setting", async () => {
    getTradingAccountEquityVnd.mockResolvedValue(null);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.state.status).toBe("UNAVAILABLE");
  });
});

describe("hard cap is recorded once, immutably — and only from the trade-creation guard", () => {
  const capped = [{ id: "a", symbol: "AAA", exitDate: MON, entryPrice: 20, realizedPnl: -15_000, exitDiscipline: "FOLLOWED_PLAN" }];

  it("a read (page load) reports the hard cap but writes nothing", async () => {
    tradeFindMany.mockResolvedValue(capped);
    const s = await loadRiskLockState("u1");
    expect(s.status).toBe("HARD_CAP");
    expect(eventCreate).not.toHaveBeenCalled();
  });

  it("the guard writes HARD_CAP_REACHED the first time the replay reaches −15%", async () => {
    tradeFindMany.mockResolvedValue(capped);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    expect(eventCreate).toHaveBeenCalledTimes(1);
    expect(eventCreate.mock.calls[0][0].data).toMatchObject({ userId: "u1", kind: "HARD_CAP_REACHED" });
  });

  it("does not write it again, and holds even after the capital setting is raised", async () => {
    eventFindMany.mockResolvedValue([{ kind: "HARD_CAP_REACHED", createdAt: MON, reason: "x" }]);
    getTradingAccountEquityVnd.mockResolvedValue(1_000_000_000);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.state.status).toBe("HARD_CAP");
    expect(eventCreate).not.toHaveBeenCalled();
  });
});

describe("production rows (VND-scale legacy trades)", () => {
  it("HHV entered in VND on 500M capital is a −0.9% loss: open, nothing written", async () => {
    getTradingAccountEquityVnd.mockResolvedValue(500_000_000);
    tradeFindMany.mockResolvedValue([
      { id: "hhv", symbol: "HHV", exitDate: MON, entryPrice: 12900, realizedPnl: -4_517_415, exitDiscipline: null },
    ]);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g).toEqual({ ok: true });
    const s = await loadRiskLockState("u1");
    expect(s.metrics?.equityVnd).toBe(500_000_000 - 4_517_415);
    expect(s.metrics?.drawdownPct).toBeCloseTo(-0.9035, 3);
    expect(eventCreate).not.toHaveBeenCalled();
  });

  it("a single trade losing more than 100% of equity is UNAVAILABLE (unit?), never a persisted hard cap", async () => {
    getTradingAccountEquityVnd.mockResolvedValue(500_000_000);
    // The same HHV loss read as kVND (the bug): −4.5 tỷ ₫ on 500M.
    tradeFindMany.mockResolvedValue([
      { id: "hhv", symbol: "HHV", exitDate: MON, entryPrice: 12.9, realizedPnl: -4_517_415, exitDiscipline: null },
    ]);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) {
      expect(g.state.status).toBe("UNAVAILABLE");
      expect(g.state.unavailable).toMatch(/dữ liệu lệnh bất thường \(đơn vị\?\)/);
      expect(g.state.hardCap).toBeNull();
    }
    expect(eventCreate).not.toHaveBeenCalled();
  });
});
