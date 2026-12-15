import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRiskDb } from "@/lib/risk-locks/fake-risk-db.test-helper";

/**
 * Capital ledger (#32) end to end: Settings → `CapitalEvent`, closeTrade → hard cap,
 * and the trade-creation guard, all on the REAL risk-lock code over an in-memory DB.
 * One test per acceptance criterion of #32, plus the confirmation step.
 */

const getSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", async () => ({
  prisma: (await import("@/lib/risk-locks/fake-risk-db.test-helper")).fakeRiskDb.prisma,
}));
vi.mock("@/lib/trades/symbol-adv", () => ({ loadSymbolAdvVnd: vi.fn() }));
vi.mock("@/lib/terminal/load-terminal-verdict", () => ({ loadTerminalVerdict: vi.fn() }));
vi.mock("@/lib/trades/load-screen-trade-suggestions", () => ({ loadSetupTradeSuggestion: vi.fn() }));

const { updateTradingSettings } = await import("./trading-settings");
const { closeTrade } = await import("./trades");
const { guardRealMoneyTradeCreation, loadRiskLockState } = await import("@/lib/risk-locks/load-lock-state");

const db = fakeRiskDb.prisma;
const USER = "u1";
const HOUR = 3_600_000;
/** Thứ Hai 2026-11-02, 09:00 giờ VN. */
const T0 = new Date("2026-11-02T02:00:00Z").getTime();

function at(ms: number) {
  vi.setSystemTime(new Date(ms));
}

function settingsForm(equity: string, extra: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("accountEquityVnd", equity);
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return fd;
}

/** Lưu Cài đặt; nếu server đòi xác nhận thì gửi lại kèm xác nhận, như nút "Xác nhận lưu". */
async function saveConfirmed(equity: string, extra: Record<string, string> = {}) {
  const first = await updateTradingSettings(undefined, settingsForm(equity, extra));
  if (!first?.needsConfirmation) return { first, final: first };
  const final = await updateTradingSettings(undefined, settingsForm(equity, { ...extra, confirmLockChange: "1" }));
  return { first, final };
}

/** Một lệnh mở, giá theo nghìn ₫: 10.000 cp × 20 = 200 tr ₫. */
async function openTrade(id: string, entryMs: number) {
  await db.trade.create({
    data: {
      id,
      userId: USER,
      symbol: id.toUpperCase(),
      direction: "LONG",
      status: "OPEN",
      entryDate: new Date(entryMs),
      entryPrice: 20,
      quantity: 10_000,
      fees: 0,
      stopLoss: 19,
      initialStopLoss: 19,
      takeProfit: 24,
      stopLoosenedAt: null,
      createdAt: new Date(entryMs),
    },
  });
}

/** Đóng lệnh qua server action thật. exit 19,55 ⇒ −0,45 × 10.000 = −4.500 nghìn ₫ = −4,5 tr ₫. */
async function close(id: string, exitPrice: string) {
  const fd = new FormData();
  fd.set("tradeId", id);
  fd.set("exitPrice", exitPrice);
  fd.set("exitReason", "");
  fd.set("exitDiscipline", "FOLLOWED_PLAN");
  fd.set("exitNote", "");
  return closeTrade(undefined, fd);
}

const hardCapRows = () => db.riskLockEvent.rows.filter((r) => r.kind === "HARD_CAP_REACHED");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("TRADING_ACCOUNT_EQUITY_VND", "");
  fakeRiskDb.reset();
  getSession.mockResolvedValue({ userId: USER, email: "a@b.c" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Settings records a dated ledger event instead of overwriting", () => {
  it("first save is an INITIAL deposit dated at the earliest trade; later saves append the difference", async () => {
    await openTrade("aaa", T0 - 10 * 24 * HOUR);
    at(T0);
    const { final } = await saveConfirmed("500000000");
    expect(final?.success).toBe(true);
    expect(db.capitalEvent.rows).toHaveLength(1);
    expect(db.capitalEvent.rows[0]).toMatchObject({
      kind: "INITIAL",
      amountVnd: 500_000_000,
      occurredAt: new Date(T0 - 10 * 24 * HOUR),
    });

    at(T0 + 48 * HOUR);
    const r = await updateTradingSettings(undefined, settingsForm("600000000"));
    expect(r?.success).toBe(true);
    expect(db.capitalEvent.rows).toHaveLength(2);
    expect(db.capitalEvent.rows[1]).toMatchObject({
      kind: "DEPOSIT",
      amountVnd: 100_000_000,
      occurredAt: new Date(T0 + 48 * HOUR),
    });
    // The sizing column follows, but nothing in the ledger was rewritten.
    expect(db.userTradingSettings.rows[0]).toMatchObject({ accountEquityVnd: 600_000_000 });
    expect(db.capitalEvent.rows[0]).toMatchObject({ amountVnd: 500_000_000 });
  });

  it("saving the same capital writes no ledger event", async () => {
    at(T0);
    await saveConfirmed("500000000");
    at(T0 + 48 * HOUR);
    const r = await updateTradingSettings(undefined, settingsForm("500000000", { riskPerTradePct: "0.5" }));
    expect(r?.success).toBe(true);
    expect(db.capitalEvent.rows).toHaveLength(1);
  });
});

describe("AC: a capital typo, then its fix, leaves no permanent lock", () => {
  it("typo 30M instead of 500M, a −4.5M loss closes on the typo (hard cap recorded), correction restores OPEN", async () => {
    await openTrade("hhv", T0 - 24 * HOUR);
    at(T0 - 24 * HOUR);
    await saveConfirmed("500000000");

    // Typo, recorded as a withdrawal from now: a withdrawal alone creates no drawdown.
    at(T0);
    const typo = await updateTradingSettings(undefined, settingsForm("30000000"));
    expect(typo?.success).toBe(true);
    expect((await loadRiskLockState(USER)).status).toBe("OPEN");

    // −4.5M on 30M = −15%: closeTrade records the hard cap at once.
    at(T0 + HOUR);
    const closed = await close("hhv", "19.55");
    expect(closed?.message).toMatch(/Trần lỗ cứng/);
    expect(hardCapRows()).toHaveLength(1);
    expect((await guardRealMoneyTradeCreation(USER)).ok).toBe(false);

    // The fix, as a correction of the latest entry: confirmation first (state changes).
    at(T0 + 2 * HOUR);
    const { first, final } = await saveConfirmed("500000000", {
      capitalChangeMode: "CORRECTION",
      capitalReason: "Gõ thiếu số: vốn thật là 500 triệu.",
    });
    expect(first?.needsConfirmation?.description).toMatch(/Trần lỗ cứng[\s\S]*sau khi lưu sẽ là “Tạo lệnh tiền thật đang mở”/);
    expect(final?.success).toBe(true);

    const correction = db.capitalEvent.rows.at(-1);
    expect(correction).toMatchObject({ kind: "CORRECTION", amountVnd: 470_000_000, occurredAt: new Date(T0) });

    const s = await loadRiskLockState(USER);
    expect(s.status).toBe("OPEN");
    expect(s.metrics?.drawdownPct).toBeCloseTo(-0.9, 5);
    expect(await guardRealMoneyTradeCreation(USER)).toEqual({ ok: true });
    // Append-only: the hard-cap row is still there, it just lost its basis.
    expect(hardCapRows()).toHaveLength(1);
  });

  it("fixing the typo as a plain deposit instead does NOT undo the loss measured on the typo", async () => {
    await openTrade("hhv", T0 - 24 * HOUR);
    at(T0 - 24 * HOUR);
    await saveConfirmed("500000000");
    at(T0);
    await updateTradingSettings(undefined, settingsForm("30000000"));
    at(T0 + HOUR);
    await close("hhv", "19.55");
    at(T0 + 2 * HOUR);
    const r = await updateTradingSettings(undefined, settingsForm("500000000"));
    expect(r?.success).toBe(true); // HARD_CAP before and after — nothing to confirm
    expect((await loadRiskLockState(USER)).status).toBe("HARD_CAP");
  });

  it("a correction is refused once the 24-hour window of the latest entry has passed", async () => {
    at(T0);
    await saveConfirmed("500000000");
    at(T0 + 25 * HOUR);
    const r = await updateTradingSettings(
      undefined,
      settingsForm("700000000", { capitalChangeMode: "CORRECTION", capitalReason: "nhầm" })
    );
    expect(r?.errors?.capitalChangeMode?.[0]).toMatch(/24 giờ/);
    expect(db.capitalEvent.rows).toHaveLength(1);
  });

  it("a correction needs a written reason", async () => {
    at(T0);
    await saveConfirmed("500000000");
    at(T0 + HOUR);
    const r = await updateTradingSettings(
      undefined,
      settingsForm("50000000", { capitalChangeMode: "CORRECTION", capitalReason: "  " })
    );
    expect(r?.errors?.capitalReason).toBeTruthy();
    expect(db.capitalEvent.rows).toHaveLength(1);
  });
});

describe("AC: raising capital after a soft halt does not lift it", () => {
  it("−8M on 100M halts; depositing 100M more keeps the halt and keeps the −8% drawdown", async () => {
    await openTrade("aaa", T0 - 72 * HOUR);
    at(T0 - 72 * HOUR);
    await saveConfirmed("100000000");

    // 20 → 19,2: −0,8 × 10.000 = −8.000 nghìn ₫ = −8 tr ₫ (−8%).
    at(T0);
    await close("aaa", "19.2");
    const halted = await loadRiskLockState(USER);
    expect(halted.status).toBe("SOFT_HALT");

    at(T0 + HOUR);
    const r = await updateTradingSettings(undefined, settingsForm("200000000"));
    // Lock state is unchanged, so no confirmation is asked and the deposit is recorded.
    expect(r?.needsConfirmation).toBeUndefined();
    expect(r?.success).toBe(true);
    expect(db.capitalEvent.rows.at(-1)).toMatchObject({ kind: "DEPOSIT", amountVnd: 100_000_000 });

    const after = await loadRiskLockState(USER);
    expect(after.status).toBe("SOFT_HALT");
    expect(after.softHalt?.lockedAt).toEqual(halted.softHalt?.lockedAt);
    expect(after.metrics?.equityVnd).toBe(192_000_000);
    expect(after.metrics?.drawdownPct).toBeCloseTo(-8, 6);
    expect((await guardRealMoneyTradeCreation(USER)).ok).toBe(false);
  });

  it("the halt cannot be 'corrected' away once the initial entry is out of the correction window", async () => {
    await openTrade("aaa", T0 - 72 * HOUR);
    at(T0 - 72 * HOUR);
    await saveConfirmed("100000000");
    at(T0);
    await close("aaa", "19.2");
    at(T0 + HOUR);
    const r = await updateTradingSettings(
      undefined,
      settingsForm("200000000", { capitalChangeMode: "CORRECTION", capitalReason: "nhầm" })
    );
    expect(r?.errors?.capitalChangeMode).toBeTruthy();
    expect((await loadRiskLockState(USER)).status).toBe("SOFT_HALT");
  });
});

describe("AC: a hard cap reached through closeTrade is recorded immediately", () => {
  it("writes HARD_CAP_REACHED inside closeTrade, before any trade-creation attempt", async () => {
    await openTrade("aaa", T0 - 72 * HOUR);
    at(T0 - 72 * HOUR);
    await saveConfirmed("100000000");

    // 20 → 18,5: −1,5 × 10.000 = −15 tr ₫ on 100M = −15%.
    at(T0);
    const r = await close("aaa", "18.5");
    expect(r?.success).toBe(true);
    expect(r?.message).toMatch(/Trần lỗ cứng −15% đã chạm/);
    expect(hardCapRows()).toHaveLength(1);
    expect(hardCapRows()[0]).toMatchObject({ userId: USER, detail: expect.objectContaining({ reachedAt: new Date(T0).toISOString() }) });

    // A later deposit cannot reopen it.
    at(T0 + HOUR);
    await updateTradingSettings(undefined, settingsForm("1000000000"));
    expect((await loadRiskLockState(USER)).status).toBe("HARD_CAP");
  });

  it("a winning close writes nothing", async () => {
    await openTrade("aaa", T0 - 72 * HOUR);
    at(T0 - 72 * HOUR);
    await saveConfirmed("100000000");
    at(T0);
    const r = await close("aaa", "21");
    expect(r?.message).toBe("Đã đóng lệnh AAA.");
    expect(db.riskLockEvent.rows).toHaveLength(0);
  });
});

describe("confirmation before an equity change that changes lock state", () => {
  it("returns a description and writes nothing until confirmed", async () => {
    await openTrade("aaa", T0 - 24 * HOUR);
    at(T0 - 24 * HOUR);
    await saveConfirmed("500000000");
    at(T0 - 23 * HOUR);
    await close("aaa", "19.55"); // −4,5 tr ₫ on 500M: −0,9%, open

    // Correcting the initial 500M down to 30M would make that loss −15%.
    at(T0 - 22 * HOUR);
    const r = await updateTradingSettings(
      undefined,
      settingsForm("30000000", { capitalChangeMode: "CORRECTION", capitalReason: "Vốn thật là 30 triệu." })
    );
    expect(r?.success).toBeUndefined();
    expect(r?.needsConfirmation).toMatchObject({ accountEquityVnd: "30000000", capitalChangeMode: "CORRECTION" });
    expect(r?.needsConfirmation?.description).toMatch(/hiện tại là “Tạo lệnh tiền thật đang mở”, sau khi lưu sẽ là “Trần lỗ cứng/);
    expect(db.capitalEvent.rows).toHaveLength(1);
    expect(db.userTradingSettings.rows[0]).toMatchObject({ accountEquityVnd: 500_000_000 });
  });
});
