import { describe, expect, it } from "vitest";
import {
  CAPITAL_CORRECTION_WINDOW_MS,
  correctableCapitalEvent,
  describeLockStateChange,
  isHardCapRecordVoided,
  netDepositsOf,
  planCapitalChange,
  type CapitalEventRow,
} from "./capital-ledger";
import { computeRiskLockState, type CapitalFlowInput, type ClosedTradeInput, type RiskLockInput } from "./compute-lock-state";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Thứ Hai 2026-11-02, 10:00 giờ VN. */
const MON = new Date("2026-11-02T03:00:00Z").getTime();

function ev(p: Partial<CapitalEventRow> & { id: string; amountVnd: number; atMs: number }): CapitalEventRow {
  return {
    kind: "DEPOSIT",
    occurredAt: new Date(p.atMs),
    reason: "x",
    correctsEventId: null,
    createdAt: new Date(p.atMs),
    ...p,
  };
}

let seq = 0;
function trade(atMs: number, pnlVnd: number): ClosedTradeInput {
  seq += 1;
  return { id: `t${String(seq).padStart(4, "0")}`, symbol: `S${seq}`, closedAt: new Date(atMs), realizedPnlVnd: pnlVnd, discipline: "FOLLOWED_PLAN" };
}
const flow = (atMs: number, amountVnd: number): CapitalFlowInput => ({ occurredAt: new Date(atMs), amountVnd });
function state(capitalEvents: CapitalFlowInput[], closedTrades: ClosedTradeInput[], p: Partial<RiskLockInput> = {}) {
  return computeRiskLockState({
    now: new Date(MON + 20 * DAY),
    capitalEvents,
    closedTrades,
    reviews: [],
    killSwitchEvents: [],
    hardCapRecordedAt: null,
    ...p,
  });
}

describe("replay over the capital ledger", () => {
  it("equity at t = deposits up to t + P&L up to t", () => {
    const s = state([flow(MON - DAY, 100_000_000), flow(MON + 2 * DAY, 50_000_000)], [trade(MON, -1_000_000), trade(MON + 3 * DAY, 2_000_000)]);
    expect(s.metrics?.equityVnd).toBe(151_000_000);
  });

  it("a deposit after a soft halt does not lift it, and does not erase the drawdown %", () => {
    const halted = state([flow(MON - DAY, 100_000_000)], [trade(MON, -8_000_000)]);
    expect(halted.status).toBe("SOFT_HALT");
    const s = state([flow(MON - DAY, 100_000_000), flow(MON + HOUR, 900_000_000)], [trade(MON, -8_000_000)]);
    expect(s.status).toBe("SOFT_HALT");
    expect(s.softHalt?.lockedAt).toEqual(new Date(MON));
    expect(s.metrics?.equityVnd).toBe(992_000_000);
    expect(s.metrics?.drawdownPct).toBeCloseTo(-8, 9);
  });

  it("a weekly-loss halt survives a same-week deposit; the weekly % is unchanged by the deposit", () => {
    const s = state([flow(MON - DAY, 100_000_000), flow(MON + HOUR, 100_000_000)], [trade(MON, -3_000_000)], {
      now: new Date(MON + 2 * HOUR),
    });
    expect(s.softHalt?.triggers.map((t) => t.kind)).toContain("WEEKLY_LOSS");
    expect(s.metrics?.weeklyPct).toBeCloseTo(-3, 9);
  });

  it("a deposit BEFORE a loss changes how big that loss is in % (forward-only, not retroactive)", () => {
    // −8M on 100M is −8% (halt); on 200M it is −4% (no drawdown halt, but −4% week).
    const s = state([flow(MON - DAY, 100_000_000), flow(MON - HOUR, 100_000_000)], [trade(MON, -8_000_000)]);
    expect(s.softHalt?.triggers.map((t) => t.kind)).toEqual(["WEEKLY_LOSS"]);
    expect(s.metrics?.drawdownPct).toBeCloseTo(-4, 9);
  });

  it("a withdrawal creates no drawdown", () => {
    const s = state([flow(MON - DAY, 500_000_000), flow(MON + HOUR, -470_000_000)], [trade(MON, -4_500_000)]);
    expect(s.status).toBe("OPEN");
    expect(s.metrics?.equityVnd).toBe(25_500_000);
    expect(s.metrics?.drawdownPct).toBeCloseTo(-0.9, 9);
  });

  it("a later loss is measured on the capital in force when it closes: −4.5M on a 30M typo is the hard cap", () => {
    const typo = state([flow(MON - DAY, 500_000_000), flow(MON, -470_000_000)], [trade(MON + HOUR, -4_500_000)]);
    expect(typo.status).toBe("HARD_CAP");
    // The correction carries the typo's occurredAt, so the two net out at that instant.
    const fixed = state(
      [flow(MON - DAY, 500_000_000), flow(MON, -470_000_000), flow(MON, 470_000_000)],
      [trade(MON + HOUR, -4_500_000)]
    );
    expect(fixed.status).toBe("OPEN");
    expect(fixed.metrics?.equityVnd).toBe(495_500_000);
  });

  it("a fix dated NOW (a plain deposit) keeps the hard cap: it is not retroactive", () => {
    const s = state(
      [flow(MON - DAY, 500_000_000), flow(MON, -470_000_000), flow(MON + 2 * HOUR, 470_000_000)],
      [trade(MON + HOUR, -4_500_000)]
    );
    expect(s.status).toBe("HARD_CAP");
  });

  it("fails closed when a trade closes before the first deposit", () => {
    const s = state([flow(MON + DAY, 100_000_000)], [trade(MON, -1_000_000)]);
    expect(s.status).toBe("UNAVAILABLE");
    expect(s.unavailable).toMatch(/trước mốc nạp vốn đầu tiên/);
  });

  it("fails closed when a withdrawal takes equity to zero or below", () => {
    const s = state([flow(MON - DAY, 100_000_000), flow(MON, -100_000_000)], []);
    expect(s.status).toBe("UNAVAILABLE");
    expect(s.unavailable).toMatch(/không dương/);
  });

  it("an empty ledger is missing capital", () => {
    expect(state([], []).status).toBe("UNAVAILABLE");
  });
});

describe("planCapitalChange", () => {
  const now = new Date(MON);
  const base = { mode: "FLOW" as const, reason: "", now, earliestTradeAt: null };

  it("empty ledger → INITIAL dated at the earlier of earliest trade and now", () => {
    const p = planCapitalChange({ ...base, events: [], newNetDepositsVnd: 5e8, earliestTradeAt: new Date(MON - 30 * DAY) });
    expect(p).toMatchObject({ ok: true, event: { kind: "INITIAL", amountVnd: 5e8, occurredAt: new Date(MON - 30 * DAY) } });
    const q = planCapitalChange({ ...base, events: [], newNetDepositsVnd: 5e8 });
    expect(q).toMatchObject({ ok: true, event: { occurredAt: now } });
  });

  it("FLOW → the signed difference, dated now", () => {
    const events = [ev({ id: "a", kind: "INITIAL", amountVnd: 5e8, atMs: MON - 30 * DAY })];
    expect(planCapitalChange({ ...base, events, newNetDepositsVnd: 3e7 })).toMatchObject({
      ok: true,
      event: { kind: "WITHDRAWAL", amountVnd: -4.7e8, occurredAt: now, correctsEventId: null },
    });
    expect(planCapitalChange({ ...base, events, newNetDepositsVnd: 6e8 })).toMatchObject({
      ok: true,
      event: { kind: "DEPOSIT", amountVnd: 1e8 },
    });
    expect(planCapitalChange({ ...base, events, newNetDepositsVnd: 5e8 })).toEqual({ ok: true, event: null });
  });

  it("CORRECTION → the difference, dated at the corrected event, needs a reason, latest event only, within 24h", () => {
    const initial = ev({ id: "a", kind: "INITIAL", amountVnd: 5e8, atMs: MON - 30 * DAY });
    const typo = ev({ id: "b", kind: "WITHDRAWAL", amountVnd: -4.7e8, atMs: MON - HOUR });
    const events = [initial, typo];
    const p = planCapitalChange({ ...base, events, mode: "CORRECTION", reason: "gõ nhầm", newNetDepositsVnd: 5e8 });
    expect(p).toMatchObject({
      ok: true,
      event: { kind: "CORRECTION", amountVnd: 4.7e8, occurredAt: typo.occurredAt, correctsEventId: "b" },
    });
    expect(planCapitalChange({ ...base, events, mode: "CORRECTION", newNetDepositsVnd: 5e8 })).toMatchObject({
      ok: false,
      field: "capitalReason",
    });
    const late = new Date(typo.createdAt.getTime() + CAPITAL_CORRECTION_WINDOW_MS + 1);
    expect(
      planCapitalChange({ ...base, events, now: late, mode: "CORRECTION", reason: "x", newNetDepositsVnd: 5e8 })
    ).toMatchObject({ ok: false, field: "capitalChangeMode" });
  });

  it("a second correction still targets the original event, not the first correction", () => {
    const typo = ev({ id: "b", kind: "DEPOSIT", amountVnd: 1e8, atMs: MON - HOUR });
    const fix1 = ev({ id: "c", kind: "CORRECTION", amountVnd: -5e7, atMs: MON - HOUR, createdAt: new Date(MON - 30 * 60_000), correctsEventId: "b" });
    expect(correctableCapitalEvent([typo, fix1], new Date(MON))?.event.id).toBe("b");
    expect(netDepositsOf([typo, fix1])).toBe(5e7);
  });
});

describe("isHardCapRecordVoided", () => {
  const typo = ev({ id: "b", kind: "WITHDRAWAL", amountVnd: -4.7e8, atMs: MON });
  const record = { createdAt: new Date(MON + HOUR), reachedAt: new Date(MON + HOUR) };

  it("voided by a later correction of capital in force when the cap was reached", () => {
    const fix = ev({ id: "c", kind: "CORRECTION", amountVnd: 4.7e8, atMs: MON, createdAt: new Date(MON + 2 * HOUR), correctsEventId: "b" });
    expect(isHardCapRecordVoided(record, [typo, fix])).toBe(true);
  });

  it("not voided by deposits, by corrections written before the record, or of events after the cap", () => {
    const deposit = ev({ id: "d", amountVnd: 1e9, atMs: MON + 2 * HOUR });
    expect(isHardCapRecordVoided(record, [typo, deposit])).toBe(false);
    const earlyFix = ev({ id: "c", kind: "CORRECTION", amountVnd: 1, atMs: MON, createdAt: new Date(MON + 30 * 60_000), correctsEventId: "b" });
    expect(isHardCapRecordVoided(record, [typo, earlyFix])).toBe(false);
    const after = ev({ id: "e", amountVnd: 1e8, atMs: MON + 3 * HOUR });
    const fixAfter = ev({ id: "f", kind: "CORRECTION", amountVnd: -1e8, atMs: MON + 3 * HOUR, createdAt: new Date(MON + 4 * HOUR), correctsEventId: "e" });
    expect(isHardCapRecordVoided(record, [typo, after, fixAfter])).toBe(false);
  });
});

describe("describeLockStateChange", () => {
  it("null when nothing changes; a descriptive line naming both states otherwise", () => {
    const open = state([flow(MON - DAY, 1e8)], []);
    const halted = state([flow(MON - DAY, 1e8)], [trade(MON, -8_000_000)]);
    expect(describeLockStateChange(open, open)).toBeNull();
    const d = describeLockStateChange(open, halted);
    expect(d).toMatch(/hiện tại là “Tạo lệnh tiền thật đang mở”, sau khi lưu sẽ là “Ngưỡng dừng mềm/);
    expect(d).toMatch(/drawdown từ đỉnh vốn/);
  });
});
