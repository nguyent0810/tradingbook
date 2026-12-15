import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The server guard at its DB seam: what it reads, the kVND → VND conversion, the
 * immutable hard-cap record, and fail-closed on a failed read.
 */

const tradeFindMany = vi.hoisted(() => vi.fn());
const reviewFindMany = vi.hoisted(() => vi.fn());
const eventFindMany = vi.hoisted(() => vi.fn());
const eventCreate = vi.hoisted(() => vi.fn());
const capitalFindMany = vi.hoisted(() => vi.fn());
const parseTradingAccountEquityVndFromEnv = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({
  prisma: {
    trade: { findMany: tradeFindMany },
    haltReview: { findMany: reviewFindMany },
    riskLockEvent: { findMany: eventFindMany, create: eventCreate },
    capitalEvent: { findMany: capitalFindMany },
  },
}));
vi.mock("@/lib/trading-account-risk-config", () => ({ parseTradingAccountEquityVndFromEnv }));

const EPOCH = new Date("2026-01-01T00:00:00Z");
/** Sổ vốn chỉ có một khoản nạp ban đầu (đầu năm), hoặc trống khi null. */
function setCapital(v: number | null) {
  capitalFindMany.mockResolvedValue(
    v == null
      ? []
      : [{ id: "init", kind: "INITIAL", amountVnd: v, occurredAt: EPOCH, reason: "x", correctsEventId: null, createdAt: EPOCH }]
  );
}

const { guardRealMoneyTradeCreation, loadRiskLockState } = await import("./load-lock-state");

const MON = new Date("2026-11-02T03:00:00Z");

beforeEach(() => {
  setCapital(100_000_000);
  parseTradingAccountEquityVndFromEnv.mockReturnValue(null);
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

  it("a HARD_CAP_VOIDED audit row is not read as a kill-switch event", async () => {
    eventFindMany.mockResolvedValue([
      { kind: "KILL_SWITCH_ENGAGED", createdAt: MON, reason: null },
      { kind: "HARD_CAP_VOIDED", createdAt: new Date(MON.getTime() + 1000), reason: "x", detail: null },
    ]);
    const s = await loadRiskLockState("u1", { now: new Date(MON.getTime() + 2000) });
    expect(s.status).toBe("KILL_SWITCH");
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
    setCapital(null);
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
    setCapital(1_000_000_000);
    const g = await guardRealMoneyTradeCreation("u1");
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.state.status).toBe("HARD_CAP");
    expect(eventCreate).not.toHaveBeenCalled();
  });
});

describe("production rows (VND-scale legacy trades)", () => {
  it("HHV entered in VND on 500M capital is a −0.9% loss: open, nothing written", async () => {
    setCapital(500_000_000);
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
    setCapital(500_000_000);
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

describe("capital ledger (#32)", () => {
  const row = (p: Record<string, unknown>) => ({ reason: "x", correctsEventId: null, ...p });

  it("never reads the Settings capital column; an empty ledger falls back to the env value", async () => {
    setCapital(null);
    parseTradingAccountEquityVndFromEnv.mockReturnValue(200_000_000);
    const s = await loadRiskLockState("u1");
    expect(s.status).toBe("OPEN");
    expect(s.metrics?.equityVnd).toBe(200_000_000);
  });

  it("a recorded hard cap holds against a later deposit but not against a correction of the capital it was measured on", async () => {
    const typoAt = new Date(MON.getTime() - 3_600_000);
    const ledger = [
      row({ id: "init", kind: "INITIAL", amountVnd: 500_000_000, occurredAt: EPOCH, createdAt: EPOCH }),
      row({ id: "typo", kind: "WITHDRAWAL", amountVnd: -470_000_000, occurredAt: typoAt, createdAt: typoAt }),
    ];
    capitalFindMany.mockResolvedValue(ledger);
    tradeFindMany.mockResolvedValue([
      { id: "a", symbol: "AAA", exitDate: MON, entryPrice: 20, realizedPnl: -4_500, exitDiscipline: "FOLLOWED_PLAN" },
    ]);
    eventFindMany.mockResolvedValue([
      { kind: "HARD_CAP_REACHED", createdAt: MON, reason: "x", detail: { reachedAt: MON.toISOString() } },
    ]);
    const later = new Date(MON.getTime() + 3_600_000);

    const deposit = { kind: "DEPOSIT" as const, amountVnd: 470_000_000, occurredAt: later, reason: "x", correctsEventId: null };
    expect((await loadRiskLockState("u1", { now: later, extraCapitalEvents: [deposit] })).status).toBe("HARD_CAP");

    const correction = { kind: "CORRECTION" as const, amountVnd: 470_000_000, occurredAt: typoAt, reason: "gõ nhầm", correctsEventId: "typo" };
    const preview = await loadRiskLockState("u1", { now: later, extraCapitalEvents: [correction] });
    expect(preview.status).toBe("OPEN");

    capitalFindMany.mockResolvedValue([...ledger, row({ id: "fix", ...correction, createdAt: later })]);
    expect(await guardRealMoneyTradeCreation("u1")).toEqual({ ok: true });
    expect(eventCreate).not.toHaveBeenCalled();
  });

  it("a preview (extra events) never writes a hard cap", async () => {
    tradeFindMany.mockResolvedValue([
      { id: "a", symbol: "AAA", exitDate: MON, entryPrice: 20, realizedPnl: -15_000, exitDiscipline: "FOLLOWED_PLAN" },
    ]);
    const extra = { kind: "DEPOSIT" as const, amountVnd: 1, occurredAt: new Date(MON.getTime() + 1000), reason: "x", correctsEventId: null };
    const s = await loadRiskLockState("u1", { persistHardCap: true, extraCapitalEvents: [extra] });
    expect(s.status).toBe("HARD_CAP");
    expect(eventCreate).not.toHaveBeenCalled();
  });
});
