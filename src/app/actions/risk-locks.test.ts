import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RiskLockState } from "@/lib/risk-locks/compute-lock-state";

/**
 * Risk-lock server actions (#29) at their seams: session, DB and the lock state
 * are mocked; the action rules (reason required, review conditions, labels never
 * overwritten) are real.
 */

const getSession = vi.hoisted(() => vi.fn());
const loadRiskLockState = vi.hoisted(() => vi.fn());
const eventCreate = vi.hoisted(() => vi.fn());
const reviewCreate = vi.hoisted(() => vi.fn());
const tradeFindFirst = vi.hoisted(() => vi.fn());
const tradeUpdateMany = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/risk-locks/load-lock-state", () => ({ loadRiskLockState }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    riskLockEvent: { create: eventCreate },
    haltReview: { create: reviewCreate },
    trade: { findFirst: tradeFindFirst, updateMany: tradeUpdateMany },
  },
}));

const { engageKillSwitch, releaseKillSwitch, recordHaltReview, labelClosedTradeDiscipline } = await import(
  "./risk-locks"
);

const LOCKED_AT = new Date("2026-11-02T03:00:00Z");

function st(p: Partial<RiskLockState>): RiskLockState {
  return {
    status: "OPEN",
    locked: false,
    reasons: [],
    hardCap: null,
    killSwitch: null,
    softHalt: null,
    unavailable: null,
    metrics: null,
    ...p,
  };
}
const killed = st({ status: "KILL_SWITCH", locked: true, killSwitch: { engagedAt: LOCKED_AT, reason: null } });
const halted = (unlabeled: { id: string; symbol: string }[] = []) =>
  st({
    status: "SOFT_HALT",
    locked: true,
    softHalt: { lockedAt: LOCKED_AT, triggers: [{ kind: "LOSS_STREAK", streak: 5 }], unlabeledTrades: unlabeled },
  });

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  getSession.mockResolvedValue({ userId: "u1", email: "a@b.c" });
  loadRiskLockState.mockResolvedValue(st({}));
});
afterEach(() => vi.clearAllMocks());

describe("kill switch", () => {
  it("engages and logs the event (reason optional)", async () => {
    const r = await engageKillSwitch(undefined, fd({ reason: "" }));
    expect(r?.success).toBe(true);
    expect(eventCreate).toHaveBeenCalledWith({ data: { userId: "u1", kind: "KILL_SWITCH_ENGAGED", reason: null } });
  });

  it("reopen requires a non-empty written reason", async () => {
    loadRiskLockState.mockResolvedValue(killed);
    for (const reason of ["", "    "]) {
      const r = await releaseKillSwitch(undefined, fd({ reason }));
      expect(r?.errors?.reason?.[0]).toMatch(/lý do/);
    }
    expect(eventCreate).not.toHaveBeenCalled();
  });

  it("reopen with a reason logs the release with that reason", async () => {
    loadRiskLockState.mockResolvedValue(killed);
    const r = await releaseKillSwitch(undefined, fd({ reason: "  Đã nghỉ một tuần.  " }));
    expect(r?.success).toBe(true);
    expect(eventCreate).toHaveBeenCalledWith({
      data: { userId: "u1", kind: "KILL_SWITCH_RELEASED", reason: "Đã nghỉ một tuần." },
    });
  });

  it("no session → nothing written", async () => {
    getSession.mockResolvedValue(null);
    await releaseKillSwitch(undefined, fd({ reason: "x" }));
    await engageKillSwitch(undefined, fd({}));
    expect(eventCreate).not.toHaveBeenCalled();
  });
});

describe("recordHaltReview", () => {
  const good = { cause: "Vào lệnh khi thị trường yếu.", adjustment: "Chỉ vào khi phán quyết là TRADE." };

  it("requires written cause and adjustment", async () => {
    loadRiskLockState.mockResolvedValue(halted());
    const r = await recordHaltReview(undefined, fd({ cause: " ", adjustment: "" }));
    expect(Object.keys(r?.errors ?? {}).sort()).toEqual(["adjustment", "cause"]);
    expect(reviewCreate).not.toHaveBeenCalled();
  });

  it("is refused while a closed trade since the lock has no discipline label", async () => {
    loadRiskLockState.mockResolvedValue(halted([{ id: "t9", symbol: "HPG" }]));
    const r = await recordHaltReview(undefined, fd(good));
    expect(r?.message).toMatch(/HPG/);
    expect(reviewCreate).not.toHaveBeenCalled();
  });

  it("is refused under the hard cap — a review cannot reopen the tuition account", async () => {
    loadRiskLockState.mockResolvedValue(
      st({ status: "HARD_CAP", locked: true, hardCap: { at: LOCKED_AT, drawdownPct: -15, recorded: true } })
    );
    const r = await recordHaltReview(undefined, fd(good));
    expect(r?.message).toMatch(/Trần lỗ cứng/);
    expect(reviewCreate).not.toHaveBeenCalled();
  });

  it("is refused with no soft halt to review", async () => {
    const r = await recordHaltReview(undefined, fd(good));
    expect(r?.success).toBeUndefined();
    expect(reviewCreate).not.toHaveBeenCalled();
  });

  it("records it with the lock time it answers", async () => {
    loadRiskLockState.mockResolvedValueOnce(halted()).mockResolvedValueOnce(st({}));
    const r = await recordHaltReview(undefined, fd(good));
    expect(r?.success).toBe(true);
    expect(reviewCreate).toHaveBeenCalledWith({ data: { userId: "u1", ...good, lockedAt: LOCKED_AT } });
  });
});

describe("labelClosedTradeDiscipline", () => {
  it("labels an unlabelled closed trade, guarded against overwrite in the WHERE", async () => {
    tradeFindFirst.mockResolvedValue({ id: "t1", symbol: "FPT", status: "CLOSED", exitDiscipline: null, stopLoosenedAt: null });
    tradeUpdateMany.mockResolvedValue({ count: 1 });
    const r = await labelClosedTradeDiscipline(undefined, fd({ tradeId: "t1", exitDiscipline: "EMOTIONAL_EXIT" }));
    expect(r?.success).toBe(true);
    expect(tradeUpdateMany).toHaveBeenCalledWith({
      where: { id: "t1", exitDiscipline: null },
      data: { exitDiscipline: "EMOTIONAL_EXIT" },
    });
  });

  it("never overwrites an existing label", async () => {
    tradeFindFirst.mockResolvedValue({ id: "t1", symbol: "FPT", status: "CLOSED", exitDiscipline: "RULE_VIOLATION", stopLoosenedAt: null });
    const r = await labelClosedTradeDiscipline(undefined, fd({ tradeId: "t1", exitDiscipline: "FOLLOWED_PLAN" }));
    expect(r?.success).toBeUndefined();
    expect(tradeUpdateMany).not.toHaveBeenCalled();
  });

  it("a trade whose stop was loosened is always RULE_VIOLATION (#22)", async () => {
    tradeFindFirst.mockResolvedValue({ id: "t1", symbol: "FPT", status: "CLOSED", exitDiscipline: null, stopLoosenedAt: LOCKED_AT });
    tradeUpdateMany.mockResolvedValue({ count: 1 });
    await labelClosedTradeDiscipline(undefined, fd({ tradeId: "t1", exitDiscipline: "FOLLOWED_PLAN" }));
    expect(tradeUpdateMany.mock.calls[0][0].data).toEqual({ exitDiscipline: "RULE_VIOLATION" });
  });
});
