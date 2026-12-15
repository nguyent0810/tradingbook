import { describe, expect, it } from "vitest";
import {
  CAPITAL_CORRECTION_WINDOW_MS,
  correctableCapitalEvents,
  correctablesReversedBy,
  describeLockStateChange,
  hardCapRecordsVoidedBy,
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

  it("CORRECTION → the difference, dated at the corrected event, needs a reason, within 24h of recording", () => {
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
    const c = correctableCapitalEvents([typo, fix1], new Date(MON));
    expect(c.map((x) => x.event.id)).toEqual(["b"]);
    expect(c[0].effectiveAmountVnd).toBe(5e7);
    expect(netDepositsOf([typo, fix1])).toBe(5e7);
  });

  it("any non-correction event recorded in the last 24h is correctable, newest first — not only the latest", () => {
    const initial = ev({ id: "a", kind: "INITIAL", amountVnd: 4.95e8, atMs: MON - 30 * DAY });
    const typo = ev({ id: "b", kind: "WITHDRAWAL", amountVnd: -4.65e8, atMs: MON - 3 * HOUR });
    const redo = ev({ id: "c", kind: "DEPOSIT", amountVnd: 4.65e8, atMs: MON - HOUR });
    const events = [initial, typo, redo];
    expect(correctableCapitalEvents(events, new Date(MON)).map((x) => x.event.id)).toEqual(["c", "b"]);
    // Correcting the older typo (not the latest entry) to zero is allowed.
    expect(
      planCapitalChange({ ...base, events, mode: "CORRECTION", reason: "gõ nhầm", correctsEventId: "b", newNetDepositsVnd: 9.6e8 })
    ).toMatchObject({ ok: true, event: { kind: "CORRECTION", amountVnd: 4.65e8, occurredAt: typo.occurredAt, correctsEventId: "b" } });
    // An event outside the window cannot be named.
    expect(
      planCapitalChange({ ...base, events, mode: "CORRECTION", reason: "x", correctsEventId: "a", newNetDepositsVnd: 4e8 })
    ).toMatchObject({ ok: false, field: "capitalChangeMode" });
  });

  it("a correction may only move the event toward zero: between 0 and the original amount", () => {
    const initial = ev({ id: "a", kind: "INITIAL", amountVnd: 1e8, atMs: MON - 30 * DAY });
    const dep = ev({ id: "b", kind: "DEPOSIT", amountVnd: 1e7, atMs: MON - HOUR });
    const events = [initial, dep];
    const corr = (net: number) =>
      planCapitalChange({ ...base, events, mode: "CORRECTION", reason: "nhầm", correctsEventId: "b", newNetDepositsVnd: net });
    // 10M → 1,010M: refused, with the allowed net range in the message.
    const up = corr(1.01e9);
    expect(up).toMatchObject({ ok: false, field: "accountEquityVnd" });
    expect(up.ok ? "" : up.message).toMatch(/về phía 0[\s\S]*100\.000\.000 ₫ – 110\.000\.000 ₫/);
    // Past zero (deposit becomes a withdrawal): refused.
    expect(corr(9.9e7)).toMatchObject({ ok: false, field: "accountEquityVnd" });
    // Toward zero, and to zero: allowed.
    expect(corr(1.05e8)).toMatchObject({ ok: true, event: { amountVnd: -5e6 } });
    expect(corr(1e8)).toMatchObject({ ok: true, event: { amountVnd: -1e7 } });
    // A withdrawal: corrected amount must stay in [original, 0].
    const wd = ev({ id: "w", kind: "WITHDRAWAL", amountVnd: -4.7e8, atMs: MON - HOUR });
    const wEvents = [ev({ id: "i", kind: "INITIAL", amountVnd: 5e8, atMs: MON - 30 * DAY }), wd];
    const wc = (net: number) =>
      planCapitalChange({ ...base, events: wEvents, mode: "CORRECTION", reason: "nhầm", newNetDepositsVnd: net });
    expect(wc(5e8)).toMatchObject({ ok: true, event: { amountVnd: 4.7e8, correctsEventId: "w" } });
    expect(wc(5.1e8)).toMatchObject({ ok: false, field: "accountEquityVnd" });
    expect(wc(2e7)).toMatchObject({ ok: false, field: "accountEquityVnd" });
    // Bounds are against the ORIGINAL amount, after earlier corrections.
    const fix1 = ev({ id: "f", kind: "CORRECTION", amountVnd: 4.7e8, atMs: MON - HOUR, createdAt: new Date(MON - 30 * 60_000), correctsEventId: "w" });
    expect(
      planCapitalChange({ ...base, events: [...wEvents, fix1], mode: "CORRECTION", reason: "nhầm", newNetDepositsVnd: 5.1e8 })
    ).toMatchObject({ ok: false });
  });

  it("correctablesReversedBy flags an entry the new value would (partly) undo", () => {
    const c = [{ effectiveAmountVnd: -4.65e8 }, { effectiveAmountVnd: 1e7 }, { effectiveAmountVnd: 0 }];
    expect(correctablesReversedBy(c, 4.65e8)).toEqual([0]);
    expect(correctablesReversedBy(c, -1e6)).toEqual([1]);
    expect(correctablesReversedBy(c, 0)).toEqual([]);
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

describe("hardCapRecordsVoidedBy", () => {
  it("returns only the records this correction voids (not already voided, not after the cap)", () => {
    const typo = ev({ id: "b", kind: "WITHDRAWAL", amountVnd: -4.7e8, atMs: MON });
    const r1 = { id: "h1", createdAt: new Date(MON + HOUR), reachedAt: new Date(MON + HOUR) };
    const fix = ev({ id: "c", kind: "CORRECTION", amountVnd: 4.7e8, atMs: MON, createdAt: new Date(MON + 2 * HOUR), correctsEventId: "b" });
    expect(hardCapRecordsVoidedBy([r1], [typo], fix).map((r) => r.id)).toEqual(["h1"]);
    // Already voided by an earlier correction: not reported again.
    const fix0 = { ...fix, id: "c0", amountVnd: 1, createdAt: new Date(MON + 90 * 60_000) };
    expect(hardCapRecordsVoidedBy([r1], [typo, fix0], fix)).toEqual([]);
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
