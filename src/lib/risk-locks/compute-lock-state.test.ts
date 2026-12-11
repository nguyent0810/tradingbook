import { describe, expect, it } from "vitest";
import {
  computeRiskLockState,
  vnWeekStart,
  type ClosedTradeInput,
  type HaltReviewInput,
  type KillSwitchEventInput,
  type RiskLockInput,
} from "./compute-lock-state";
import { BANNED_IMPERATIVE_PATTERNS } from "@/lib/trades/trade-suggestion-copy";

/**
 * Ngưỡng ADR 0005, mỗi ngưỡng ngay dưới và đúng tại ngưỡng. Vốn nạp 100 tr ₫ nên
 * 1% = 1.000.000 ₫. Thời điểm tính theo tuần giờ VN, bắt đầu từ thứ Hai
 * 2026-11-02 (00:00 giờ VN = 2026-11-01T17:00Z).
 */

const D = 100_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** Thứ Hai 2026-11-02, 10:00 giờ VN. */
const MON = new Date("2026-11-02T03:00:00Z").getTime();

let seq = 0;
function trade(atMs: number, pnlVnd: number, discipline: string | null = "FOLLOWED_PLAN"): ClosedTradeInput {
  seq += 1;
  return { id: `t${String(seq).padStart(4, "0")}`, symbol: `S${seq}`, closedAt: new Date(atMs), realizedPnlVnd: pnlVnd, discipline };
}
function review(atMs: number, cause = "Vào lệnh khi thị trường chung yếu.", adjustment = "Chỉ vào khi phán quyết phiên là TRADE."): HaltReviewInput {
  return { id: `r${atMs}`, createdAt: new Date(atMs), cause, adjustment };
}
function input(p: Partial<RiskLockInput>): RiskLockInput {
  return {
    now: new Date(MON + 20 * WEEK),
    netDepositsVnd: D,
    closedTrades: [],
    reviews: [],
    killSwitchEvents: [],
    hardCapRecordedAt: null,
    ...p,
  };
}
const state = (p: Partial<RiskLockInput>) => computeRiskLockState(input(p));
const triggerKinds = (p: Partial<RiskLockInput>) => state(p).softHalt?.triggers.map((t) => t.kind) ?? [];

describe("vnWeekStart — Monday 00:00 Asia/Ho_Chi_Minh", () => {
  it("Monday 10:00 VN and Sunday 23:30 VN belong to the same week; Monday 00:30 VN starts the next", () => {
    const monStart = Date.parse("2026-11-01T17:00:00Z"); // 2026-11-02 00:00 VN
    expect(vnWeekStart(new Date(MON)).getTime()).toBe(monStart);
    expect(vnWeekStart(new Date(monStart + 7 * DAY - 30 * 60_000)).getTime()).toBe(monStart); // Sun 23:30 VN
    expect(vnWeekStart(new Date(monStart + 7 * DAY + 30 * 60_000)).getTime()).toBe(monStart + 7 * DAY);
  });
});

describe("no trades — open", () => {
  it("is OPEN with equity = deposits", () => {
    const s = state({});
    expect(s.status).toBe("OPEN");
    expect(s.locked).toBe(false);
    expect(s.metrics?.equityVnd).toBe(D);
    expect(s.metrics?.drawdownPct).toBe(0);
  });
});

describe("soft halt — drawdown from equity peak ≤ −8%", () => {
  /** Four losses, one per week (2% each, under the weekly 3%), each followed by a breakeven to cut the streak. */
  function ddTrades(lastLoss: number) {
    const losses = [-2_000_000, -2_000_000, -2_000_000, lastLoss];
    return losses.flatMap((l, w) => [trade(MON + w * WEEK, l), trade(MON + w * WEEK + HOUR, 0)]);
  }
  it("−7.99% stays open", () => {
    const s = state({ closedTrades: ddTrades(-1_990_000) });
    expect(s.metrics?.drawdownPct).toBeCloseTo(-7.99, 6);
    expect(s.status).toBe("OPEN");
  });
  it("−8% exactly halts, trigger DRAWDOWN", () => {
    const s = state({ closedTrades: ddTrades(-2_000_000) });
    expect(s.status).toBe("SOFT_HALT");
    expect(s.softHalt?.triggers.map((t) => t.kind)).toEqual(["DRAWDOWN"]);
    expect(s.softHalt?.lockedAt.getTime()).toBe(MON + 3 * WEEK);
  });
  it("is measured from the peak, not from deposits", () => {
    // +10M then −8.8M = −8% of the 110M peak, while still +1.2% over deposits.
    const closedTrades = [trade(MON, 10_000_000), trade(MON + WEEK, -2_900_000), trade(MON + WEEK + HOUR, 0), trade(MON + 2 * WEEK, -2_900_000), trade(MON + 2 * WEEK + HOUR, 0), trade(MON + 3 * WEEK, -3_000_000)];
    const s = state({ closedTrades });
    expect(s.metrics?.equityVnd).toBe(101_200_000);
    expect(s.softHalt?.triggers.map((t) => t.kind)).toEqual(["DRAWDOWN"]);
  });
});

describe("soft halt — weekly loss ≤ −3% of last week's closing equity", () => {
  it("first week uses the initial deposit: −2.99% open, −3% halts", () => {
    expect(triggerKinds({ closedTrades: [trade(MON, -2_990_000)] })).toEqual([]);
    expect(triggerKinds({ closedTrades: [trade(MON, -3_000_000)] })).toEqual(["WEEKLY_LOSS"]);
  });
  it("later weeks use the previous week's closing equity (110M after a +10M week)", () => {
    const win = trade(MON, 10_000_000);
    expect(triggerKinds({ closedTrades: [win, trade(MON + WEEK, -3_290_000)] })).toEqual([]);
    expect(triggerKinds({ closedTrades: [win, trade(MON + WEEK, -3_300_000)] })).toEqual(["WEEKLY_LOSS"]);
  });
  it("weeks are Mon–Sun in VN time: Sunday 23:30 and Monday 00:30 VN are different weeks", () => {
    const nextMon0 = Date.parse("2026-11-08T17:00:00Z"); // 2026-11-09 00:00 VN
    const split = [trade(nextMon0 - 30 * 60_000, -2_000_000), trade(nextMon0 + 30 * 60_000, -1_500_000)];
    expect(triggerKinds({ closedTrades: split })).toEqual([]);
    const same = [trade(nextMon0 + 30 * 60_000, -2_000_000), trade(nextMon0 + 60 * 60_000, -1_500_000)];
    expect(triggerKinds({ closedTrades: same })).toEqual(["WEEKLY_LOSS"]);
  });
  it("the weekly measure rearms each week: −2.9% two weeks running stays open", () => {
    expect(triggerKinds({ closedTrades: [trade(MON, -2_900_000), trade(MON + WEEK, -2_900_000)] })).toEqual([]);
  });
});

describe("soft halt — 5 consecutive losses", () => {
  const losses = (n: number, start = MON) => Array.from({ length: n }, (_, i) => trade(start + i * HOUR, -100_000));
  it("4 losses stay open, the 5th halts", () => {
    expect(triggerKinds({ closedTrades: losses(4) })).toEqual([]);
    expect(triggerKinds({ closedTrades: losses(5) })).toEqual(["LOSS_STREAK"]);
  });
  it("a breakeven or a win cuts the streak", () => {
    const four = losses(4);
    expect(triggerKinds({ closedTrades: [...four, trade(MON + 10 * HOUR, 0), trade(MON + 11 * HOUR, -100_000)] })).toEqual([]);
    expect(triggerKinds({ closedTrades: [...losses(4, MON + 20 * HOUR), trade(MON + 30 * HOUR, 1), trade(MON + 31 * HOUR, -100_000)] })).toEqual([]);
  });
});

describe("soft halt — 2 RULE_VIOLATION in the last 10 closed trades", () => {
  const win = (i: number, d: string | null = "FOLLOWED_PLAN") => trade(MON + i * HOUR, 100_000, d);
  it("1 violation stays open, 2 halt", () => {
    expect(triggerKinds({ closedTrades: [win(0, "RULE_VIOLATION"), win(1)] })).toEqual([]);
    expect(triggerKinds({ closedTrades: [win(0, "RULE_VIOLATION"), win(1, "RULE_VIOLATION")] })).toEqual(["RULE_VIOLATIONS"]);
  });
  it("a violation 11 trades back has left the window", () => {
    const rows = [win(0, "RULE_VIOLATION"), ...Array.from({ length: 9 }, (_, i) => win(i + 1)), win(10, "RULE_VIOLATION")];
    expect(triggerKinds({ closedTrades: rows })).toEqual([]);
    // …but 10 back is still inside it.
    const inside = [win(0, "RULE_VIOLATION"), ...Array.from({ length: 8 }, (_, i) => win(i + 1)), win(9, "RULE_VIOLATION")];
    expect(triggerKinds({ closedTrades: inside })).toEqual(["RULE_VIOLATIONS"]);
  });
});

describe("hard cap −15% — closes the tuition account", () => {
  it("−14.99% is a soft halt, not the hard cap", () => {
    const s = state({ closedTrades: [trade(MON, -14_990_000)] });
    expect(s.status).toBe("SOFT_HALT");
    expect(s.hardCap).toBeNull();
  });
  it("−15% exactly is the hard cap", () => {
    const s = state({ closedTrades: [trade(MON, -15_000_000)] });
    expect(s.status).toBe("HARD_CAP");
    expect(s.locked).toBe(true);
    expect(s.hardCap).toMatchObject({ recorded: false, at: new Date(MON) });
  });
  it("a valid review cannot lift it", () => {
    const s = state({ closedTrades: [trade(MON, -15_000_000)], reviews: [review(MON + DAY)] });
    expect(s.softHalt).toBeNull(); // the review did lift the soft halt…
    expect(s.status).toBe("HARD_CAP"); // …but not the hard cap
    expect(s.locked).toBe(true);
  });
  it("stays reached after recovery: a later win does not reopen it", () => {
    const s = state({ closedTrades: [trade(MON, -15_000_000), trade(MON + DAY, 20_000_000)] });
    expect(s.status).toBe("HARD_CAP");
  });
  it("a recorded hard cap holds even when the numbers no longer show it (capital setting changed)", () => {
    const s = state({ closedTrades: [], hardCapRecordedAt: new Date(MON) });
    expect(s.status).toBe("HARD_CAP");
    expect(s.hardCap?.recorded).toBe(true);
  });
});

describe("kill switch — manual lock, reopened only with a written reason", () => {
  const ev = (kind: KillSwitchEventInput["kind"], at: number, reason: string | null = null): KillSwitchEventInput => ({ kind, at: new Date(at), reason });
  it("engaged locks", () => {
    const s = state({ killSwitchEvents: [ev("ENGAGED", MON)] });
    expect(s.status).toBe("KILL_SWITCH");
    expect(s.killSwitch?.engagedAt).toEqual(new Date(MON));
  });
  it("a release with an empty or blank reason has no effect", () => {
    expect(state({ killSwitchEvents: [ev("ENGAGED", MON), ev("RELEASED", MON + HOUR, null)] }).status).toBe("KILL_SWITCH");
    expect(state({ killSwitchEvents: [ev("ENGAGED", MON), ev("RELEASED", MON + HOUR, "   ")] }).status).toBe("KILL_SWITCH");
  });
  it("a release with a reason reopens; a later engage locks again", () => {
    const released = [ev("ENGAGED", MON, "Mất ngủ"), ev("RELEASED", MON + HOUR, "Đã nghỉ đủ, kế hoạch tuần đã viết.")];
    expect(state({ killSwitchEvents: released }).status).toBe("OPEN");
    expect(state({ killSwitchEvents: [...released, ev("ENGAGED", MON + DAY)] }).status).toBe("KILL_SWITCH");
  });
  it("events are ordered by time, not by array order", () => {
    const s = state({ killSwitchEvents: [ev("RELEASED", MON + HOUR, "lý do"), ev("ENGAGED", MON)] });
    expect(s.status).toBe("OPEN");
  });
});

describe("review — lifts a soft halt only when every condition holds", () => {
  const streak = () => Array.from({ length: 5 }, (_, i) => trade(MON + i * HOUR, -100_000));
  const lockAt = MON + 4 * HOUR;

  it("a review recorded after the lock, with cause and adjustment, lifts it", () => {
    expect(state({ closedTrades: streak(), reviews: [review(lockAt + HOUR)] }).status).toBe("OPEN");
  });
  it("a review that does not postdate the lock does not", () => {
    expect(state({ closedTrades: streak(), reviews: [review(lockAt)] }).status).toBe("SOFT_HALT");
    expect(state({ closedTrades: streak(), reviews: [review(lockAt - HOUR)] }).status).toBe("SOFT_HALT");
  });
  it("a blank cause or adjustment does not", () => {
    expect(state({ closedTrades: streak(), reviews: [review(lockAt + HOUR, "  ")] }).status).toBe("SOFT_HALT");
    expect(state({ closedTrades: streak(), reviews: [review(lockAt + HOUR, "nguyên nhân", "")] }).status).toBe("SOFT_HALT");
  });
  it("a trade closed since the lock without a discipline label blocks it, and is listed", () => {
    const unlabeled = trade(lockAt + 30 * 60_000, 500_000, null);
    const s = state({ closedTrades: [...streak(), unlabeled], reviews: [review(lockAt + HOUR)] });
    expect(s.status).toBe("SOFT_HALT");
    expect(s.softHalt?.unlabeledTrades).toEqual([{ id: unlabeled.id, symbol: unlabeled.symbol }]);
    // Labelled, the same review lifts it.
    const labelled = { ...unlabeled, discipline: "EMOTIONAL_EXIT" };
    expect(state({ closedTrades: [...streak(), labelled], reviews: [review(lockAt + HOUR)] }).status).toBe("OPEN");
  });
  it("trades closed before the lock need no label", () => {
    const rows = streak().map((t, i) => (i < 4 ? { ...t, discipline: null } : t));
    expect(state({ closedTrades: rows, reviews: [review(lockAt + HOUR)] }).status).toBe("OPEN");
  });
});

describe("after a review — counters reset as ADR 0005 says", () => {
  it("loss streak counts only trades closed after the review", () => {
    const pre = Array.from({ length: 5 }, (_, i) => trade(MON + i * HOUR, -100_000));
    const r = review(MON + 5 * HOUR);
    const post = (n: number) => Array.from({ length: n }, (_, i) => trade(MON + 6 * HOUR + i * HOUR, -100_000));
    expect(state({ closedTrades: [...pre, ...post(1)], reviews: [r] }).status).toBe("OPEN");
    expect(state({ closedTrades: [...pre, ...post(1)], reviews: [r] }).metrics?.lossStreak).toBe(1);
    expect(state({ closedTrades: [...pre, ...post(4)], reviews: [r] }).status).toBe("OPEN");
    const again = state({ closedTrades: [...pre, ...post(5)], reviews: [r] });
    expect(again.softHalt?.triggers.map((t) => t.kind)).toEqual(["LOSS_STREAK"]);
  });
  it("the 10-trade violation window counts only trades closed after the review", () => {
    const pre = [trade(MON, 100_000, "RULE_VIOLATION"), trade(MON + HOUR, 100_000, "RULE_VIOLATION")];
    const r = review(MON + 2 * HOUR);
    expect(state({ closedTrades: [...pre, trade(MON + 3 * HOUR, 100_000, "RULE_VIOLATION")], reviews: [r] }).status).toBe("OPEN");
  });
  it("drawdown is re-checked only when a losing trade closes", () => {
    // −8.5% halts; review; a win leaves drawdown under −8% but does not lock again…
    const pre = [trade(MON, -2_900_000), trade(MON + HOUR, 0), trade(MON + WEEK, -2_900_000), trade(MON + WEEK + HOUR, 0), trade(MON + 2 * WEEK, -2_700_000)];
    const r = review(MON + 2 * WEEK + HOUR);
    expect(state({ closedTrades: pre }).softHalt?.triggers.map((t) => t.kind)).toEqual(["DRAWDOWN"]);
    const win = trade(MON + 2 * WEEK + 2 * HOUR, 100_000);
    const afterWin = state({ closedTrades: [...pre, win], reviews: [r] });
    expect(afterWin.metrics!.drawdownPct).toBeLessThan(-8);
    expect(afterWin.status).toBe("OPEN");
    // …a loss does.
    const loss = trade(MON + 3 * WEEK, -10_000);
    expect(state({ closedTrades: [...pre, win, loss], reviews: [r] }).softHalt?.triggers.map((t) => t.kind)).toEqual(["DRAWDOWN"]);
  });
  it("weekly loss rearms next week: a small loss the following week does not lock again", () => {
    const pre = [trade(MON, -3_000_000)];
    const r = review(MON + HOUR);
    expect(state({ closedTrades: [...pre, trade(MON + WEEK, -100_000)], reviews: [r] }).status).toBe("OPEN");
    // In the same week, a further loss re-checks the week's total and locks again.
    expect(state({ closedTrades: [...pre, trade(MON + 2 * HOUR, -100_000)], reviews: [r] }).softHalt?.triggers.map((t) => t.kind)).toEqual(["WEEKLY_LOSS"]);
  });
});

describe("fail closed — cannot compute ⇒ locked with a reason", () => {
  it("no capital/deposit setting", () => {
    const s = state({ netDepositsVnd: null });
    expect(s.status).toBe("UNAVAILABLE");
    expect(s.locked).toBe(true);
    expect(s.unavailable).toMatch(/vốn/);
    expect(s.reasons.length).toBeGreaterThan(0);
  });
  it("non-positive or non-finite capital", () => {
    expect(state({ netDepositsVnd: 0 }).locked).toBe(true);
    expect(state({ netDepositsVnd: Number.NaN }).locked).toBe(true);
  });
  it("a closed trade without realised P&L or close time", () => {
    const s = state({ closedTrades: [{ id: "x", symbol: "XYZ", closedAt: new Date(MON), realizedPnlVnd: null, discipline: null }] });
    expect(s.status).toBe("UNAVAILABLE");
    expect(s.unavailable).toMatch(/XYZ/);
    expect(state({ closedTrades: [{ id: "y", symbol: "Y", closedAt: null, realizedPnlVnd: 1, discipline: null }] }).locked).toBe(true);
  });
  it("keeps the kill switch and a recorded hard cap visible while unavailable", () => {
    const s = state({ netDepositsVnd: null, killSwitchEvents: [{ kind: "ENGAGED", at: new Date(MON), reason: null }] });
    expect(s.killSwitch).not.toBeNull();
    expect(s.reasons.some((r) => r.includes("Kill switch"))).toBe(true);
    expect(state({ netDepositsVnd: null, hardCapRecordedAt: new Date(MON) }).status).toBe("HARD_CAP");
  });
});

describe("severity and wording", () => {
  it("hard cap outranks kill switch outranks soft halt; every active lock has a line", () => {
    const s = state({
      closedTrades: [trade(MON, -15_000_000)],
      killSwitchEvents: [{ kind: "ENGAGED", at: new Date(MON + DAY), reason: "nghỉ" }],
    });
    expect(s.status).toBe("HARD_CAP");
    expect(s.reasons).toHaveLength(3);
    const k = state({ closedTrades: Array.from({ length: 5 }, (_, i) => trade(MON + i * HOUR, -1)), killSwitchEvents: [{ kind: "ENGAGED", at: new Date(MON), reason: null }] });
    expect(k.status).toBe("KILL_SWITCH");
    expect(k.softHalt).not.toBeNull();
  });
  it("lock reasons are descriptive (no imperative wording)", () => {
    const all = [
      state({ closedTrades: [trade(MON, -15_000_000), trade(MON + HOUR, 1, null)], killSwitchEvents: [{ kind: "ENGAGED", at: new Date(MON), reason: null }] }),
      state({ closedTrades: [trade(MON, -3_000_000, "RULE_VIOLATION"), trade(MON + HOUR, -1, "RULE_VIOLATION"), trade(MON + 2 * HOUR, -1, null)] }),
      state({ netDepositsVnd: null }),
    ].flatMap((s) => s.reasons);
    expect(all.length).toBeGreaterThan(3);
    for (const line of all) for (const p of BANNED_IMPERATIVE_PATTERNS) expect(line).not.toMatch(p);
  });
});

describe("sanity guard — a trade whose P&L exceeds 100% of the equity before it", () => {
  it("is UNAVAILABLE with a unit reason, not HARD_CAP", () => {
    const s = state({ closedTrades: [trade(MON, -100_000_001)] });
    expect(s.status).toBe("UNAVAILABLE");
    expect(s.hardCap).toBeNull();
    expect(s.unavailable).toMatch(/^dữ liệu lệnh bất thường \(đơn vị\?\)/);
    for (const line of s.reasons) for (const p of BANNED_IMPERATIVE_PATTERNS) expect(line).not.toMatch(p);
  });
  it("also catches an implausible win; exactly 100% is still accepted", () => {
    expect(state({ closedTrades: [trade(MON, 100_000_001)] }).status).toBe("UNAVAILABLE");
    expect(state({ closedTrades: [trade(MON, 100_000_000)] }).status).toBe("OPEN");
  });
});
