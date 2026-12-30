import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adjustHolding,
  applyCorporateActions,
  loadAppliedCorporateActions,
  type CorporateActionStep,
  type HoldingLevels,
} from "@/lib/paper-lab/engine/corporate-actions";
import { markPositionsAndDetectExits } from "@/lib/paper-lab/engine/paper-trading-engine";
import {
  START_CASH,
  freshPaperState as freshState,
  makeFakePaperPrisma as makeFakePrisma,
  openPosition as position,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

const SESSION = new Date("2026-12-21T00:00:00.000Z");

afterEach(() => {
  vi.unstubAllEnvs();
});

const holding: HoldingLevels = {
  quantity: 1000,
  avgEntryKvnd: 20,
  stopLossKvnd: 19,
  takeProfitKvnd: 24,
  trailingStopKvnd: 19.5,
  highWaterMarkKvnd: 22,
  initialRiskPerShareKvnd: 1,
  maxFavorableExcursionKvnd: 2,
  maxAdverseExcursionKvnd: 0.5,
};

/** What the position is worth at a price, VND. */
const worth = (h: { quantity: number }, priceKvnd: number) => Math.round(h.quantity * priceKvnd * 1000);

describe("adjustHolding", () => {
  it("a 2-for-1 split: twice the shares at half of every price", () => {
    // Closed at 21 the day before; the ex-date reference is 10.5.
    const { holding: after, cashVnd } = adjustHolding(holding, { factor: 0.5, exPriceKvnd: 10.5 });
    expect(after).toEqual({
      quantity: 2000,
      avgEntryKvnd: 10,
      stopLossKvnd: 9.5,
      takeProfitKvnd: 12,
      trailingStopKvnd: 9.75,
      highWaterMarkKvnd: 11,
      initialRiskPerShareKvnd: 0.5,
      maxFavorableExcursionKvnd: 1,
      maxAdverseExcursionKvnd: 0.25,
    });
    expect(cashVnd).toBe(0);
    expect(worth(after, 10.5) + cashVnd).toBe(worth(holding, 21));
    // Cost and distance to the stop, in money, are what they were.
    expect(after.quantity * after.avgEntryKvnd).toBeCloseTo(holding.quantity * holding.avgEntryKvnd, 6);
    expect(after.quantity * (after.avgEntryKvnd - after.stopLossKvnd)).toBeCloseTo(1000 * 1, 6);
  });

  it("a 25% bonus issue (factor 0.8): 1,000 shares become exactly 1,250", () => {
    const { holding: after, cashVnd } = adjustHolding(holding, { factor: 0.8, exPriceKvnd: 16.8 });
    expect(after.quantity).toBe(1250);
    expect(after.stopLossKvnd).toBeCloseTo(15.2, 9);
    expect(cashVnd).toBe(0);
  });

  it("a cash dividend of 1,000 dong on a close of 20,000 (factor 0.95): the value is kept to the dong", () => {
    // Reference price on the ex-date: 19.
    const { holding: after, cashVnd } = adjustHolding(holding, { factor: 0.95, exPriceKvnd: 19 });
    // 1000 / 0.95 = 1052.63 shares: 1,052 whole ones, 0.63 of a share paid at 19.
    expect(after.quantity).toBe(1052);
    expect(cashVnd).toBe(Math.round((1000 / 0.95 - 1052) * 19 * 1000));
    expect(cashVnd).toBe(12_000);
    expect(after.avgEntryKvnd).toBeCloseTo(19, 9);
    expect(after.stopLossKvnd).toBeCloseTo(18.05, 9);
    expect(after.takeProfitKvnd).toBeCloseTo(22.8, 9);
    // Worth 20,000,000 at the last close; the same at the reference price plus the cash.
    expect(worth(after, 19) + cashVnd).toBe(worth(holding, 20));
  });

  it("leaves levels that are not set as they are", () => {
    const { holding: after } = adjustHolding(
      { ...holding, trailingStopKvnd: null, highWaterMarkKvnd: null, initialRiskPerShareKvnd: null },
      { factor: 0.5, exPriceKvnd: 10 }
    );
    expect(after).toMatchObject({ trailingStopKvnd: null, highWaterMarkKvnd: null, initialRiskPerShareKvnd: null });
  });
});

describe("applyCorporateActions", () => {
  const split: CorporateActionStep = { factor: 0.5, source: "adjusted_prices", exPriceKvnd: 10.5 };
  const steps = (step: CorporateActionStep, symbol = "AAA") => new Map([[symbol, step]]);

  it("without it, the adjustment itself stops the position out; with it, the position is still open", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    // The ex-date's bar, at the new price: 10.3 to 10.8. The old stop is 19.
    const bar = new Map([["AAA", { open: 10.5, low: 10.3, high: 10.8, close: 10.6 }]]);

    const untouched = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    expect(await markPositionsAndDetectExits(makeFakePrisma(untouched), SESSION, bar)).toBe(1);
    expect(untouched.trades[0]).toMatchObject({ exitReason: "STOP_LOSS_HIT", exitKvnd: 10.5 });

    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePrisma(state);
    const issues: string[] = [];
    const { applied, notAdjusted } = await applyCorporateActions(prisma, SESSION, steps(split), issues);
    expect(notAdjusted).toEqual([]);
    expect(applied).toEqual([
      { agentSlug: "swing_trader", symbol: "AAA", positionId: "pos-a", factor: 0.5, source: "adjusted_prices", quantityBefore: 1000, quantityAfter: 2000, cashVnd: 0, fractionRealizedVnd: 0 },
    ]);
    expect(issues).toEqual([]);
    expect(state.positions[0]).toMatchObject({ quantity: 2000, avgEntryKvnd: 10, stopLossKvnd: 9.5, takeProfitKvnd: 12, corporateActionSession: SESSION });
    expect(await markPositionsAndDetectExits(prisma, SESSION, bar)).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 2000 });
    expect(state.trades).toHaveLength(0);
  });

  it("pays the fraction of a share in cash", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const { applied } = await applyCorporateActions(makeFakePrisma(state), SESSION, steps({ factor: 0.95, source: "adjusted_prices", exPriceKvnd: 19 }));
    expect(applied[0]).toMatchObject({ quantityBefore: 1000, quantityAfter: 1052, cashVnd: 12_000 });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + BigInt(12_000));
  });

  it("factor 0.6 on one share: the fraction paid in cash comes off the cost, and trades, open risk and cash agree", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    // One share bought at 20 (stop 19, risk 1,000 dong). Closed at 21 before the ex-date: reference 12.6.
    const state = freshState([position({ id: "pos-a", symbol: "AAA", quantity: 1, riskAmountVnd: BigInt(1000) })]);
    const prisma = makeFakePrisma(state);
    const { applied } = await applyCorporateActions(prisma, SESSION, steps({ factor: 0.6, source: "adjusted_prices", exPriceKvnd: 12.6 }));

    // 1 / 0.6 = 1.667 shares: one whole share, 0.667 of a share paid at 12.6.
    expect(applied).toMatchObject([{ quantityBefore: 1, quantityAfter: 1, cashVnd: 8_400 }]);
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH + BigInt(8_400));
    const after = state.positions[0]!;
    // Cost before (20,000) = cost after + cash, to the dong.
    expect(Math.round((after.avgEntryKvnd as number) * 1000 * (after.quantity as number)) + 8_400).toBe(20_000);
    expect(after.avgEntryKvnd).toBeCloseTo(11.6, 9);
    expect(after.stopLossKvnd).toBeCloseTo(11.4, 9);
    // Worth the same: 21,000 before; one share at 12.6 plus the cash after.
    expect(Math.round(12.6 * 1000) + 8_400).toBe(21_000);
    // Open risk for the quantity now held: stopped at 11.4, the position ends 200 dong
    // down on the 20,000 paid (8,400 + 11,400), not the 1,000 of before the fraction was paid.
    expect(after.riskAmountVnd).toBe(BigInt(200));

    // Stopped out on the session: the one trade row carries the whole result.
    const bar = new Map([["AAA", { open: 12.5, low: 11.3, high: 12.6, close: 11.5 }]]);
    expect(await markPositionsAndDetectExits(prisma, SESSION, bar)).toBe(1);
    const fees = Number(state.orders.at(-1)!.feesVnd);
    expect(state.trades).toHaveLength(1);
    expect(state.trades[0]).toMatchObject({ exitReason: "STOP_LOSS_HIT", exitKvnd: 11.4, quantity: 1 });
    expect(Number(state.trades[0]!.realizedPnlVnd)).toBe(-200 - fees);
    // Cash received in all, less the 20,000 paid, is that same figure.
    const received = Number(state.portfolios.get("pf-1")!.cashVnd - START_CASH);
    expect(received - 20_000).toBe(Number(state.trades[0]!.realizedPnlVnd));
  });

  it("one share bought at 1, factor 0.6, paid at 60: the entry is not pushed below zero; the gain is booked on the position", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA", quantity: 1, avgEntryKvnd: 1, stopLossKvnd: 0.9, takeProfitKvnd: 1.5, riskAmountVnd: BigInt(100), fractionRealizedVnd: BigInt(0) })]);
    const { applied } = await applyCorporateActions(makeFakePrisma(state), SESSION, steps({ factor: 0.6, source: "adjusted_prices", exPriceKvnd: 60 }));

    // 0.667 of a share at 60 is 40,000 dong; off a cost of 1,000 the entry would be -39.
    expect(applied).toMatchObject([{ quantityBefore: 1, quantityAfter: 1, cashVnd: 40_000, fractionRealizedVnd: 39_600 }]);
    const after = state.positions[0]!;
    expect(after.avgEntryKvnd).toBeCloseTo(0.6, 9);
    expect(after.stopLossKvnd).toBeCloseTo(0.54, 9);
    expect(after.riskAmountVnd).toBe(BigInt(60));
    expect(after.fractionRealizedVnd).toBe(BigInt(39_600));
    // To the dong: cash received = cost given up (1,000 - 600) + the gain booked.
    const received = Number(state.portfolios.get("pf-1")!.cashVnd - START_CASH);
    expect(received).toBe(1_000 - Math.round((after.avgEntryKvnd as number) * 1000) + 39_600);
  });

  it("an entry that would land at or below the rescaled stop is not taken off the cost either", async () => {
    // One share at 20, stop 19. Factor 0.6 paid at 14: off the cost the entry would be 10.667, under the stop of 11.4.
    const state = freshState([position({ id: "pos-a", symbol: "AAA", quantity: 1, riskAmountVnd: BigInt(1000), fractionRealizedVnd: BigInt(0) })]);
    const { applied } = await applyCorporateActions(makeFakePrisma(state), SESSION, steps({ factor: 0.6, source: "adjusted_prices", exPriceKvnd: 14 }));

    expect(applied).toMatchObject([{ cashVnd: 9_333, fractionRealizedVnd: 1_333 }]);
    const after = state.positions[0]!;
    expect(after.avgEntryKvnd).toBeCloseTo(12, 9);
    expect(after.stopLossKvnd).toBeCloseTo(11.4, 9);
    expect(after.riskAmountVnd).toBe(BigInt(600));
    expect(after.fractionRealizedVnd).toBe(BigInt(1_333));
    // 20,000 paid = 12,000 still in the position + 9,333 received - 1,333 gain.
    expect(12_000 + 9_333 - 1_333).toBe(20_000);
  });

  it("the ordinary fraction books nothing on the position: it is all in the cost", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA", fractionRealizedVnd: BigInt(0) })]);
    const { applied } = await applyCorporateActions(makeFakePrisma(state), SESSION, steps({ factor: 0.95, source: "adjusted_prices", exPriceKvnd: 19 }));
    expect(applied).toMatchObject([{ cashVnd: 12_000, fractionRealizedVnd: 0 }]);
    expect(state.positions[0]!.fractionRealizedVnd).toBe(BigInt(0));
  });

  it("a rescale with no fraction keeps the open risk it had, for the new quantity", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA", riskAmountVnd: BigInt(1_000_000) })]);
    await applyCorporateActions(makeFakePrisma(state), SESSION, steps(split));
    // 2,000 shares, entry 10, stop 9.5.
    expect(state.positions[0]).toMatchObject({ quantity: 2000, riskAmountVnd: BigInt(1_000_000) });
  });

  it("is applied once: a resumed session changes nothing", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePrisma(state);
    await applyCorporateActions(prisma, SESSION, steps(split));
    const again = await applyCorporateActions(prisma, SESSION, steps(split));
    expect(again).toEqual({ applied: [], notAdjusted: [] });
    expect(state.positions[0]).toMatchObject({ quantity: 2000, avgEntryKvnd: 10 });
  });

  it("what a run that did not finish rescaled can be read back by the run that resumes the session", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" }), position({ id: "pos-b", symbol: "BBB" })]);
    const prisma = makeFakePrisma(state);
    const { applied } = await applyCorporateActions(prisma, SESSION, steps(split));
    expect(applied).toHaveLength(1);
    // The resumed run passes the position over, and reads what was done to it.
    expect((await applyCorporateActions(prisma, SESSION, steps(split))).applied).toEqual([]);
    expect(await loadAppliedCorporateActions(prisma, SESSION)).toEqual(applied);
    // Sold since by the first run: still rescaled on this session.
    Object.assign(state.positions[0]!, { status: "CLOSED", quantity: 0 });
    expect(await loadAppliedCorporateActions(prisma, SESSION)).toEqual(applied);
    // Another session, or a simulation reset since: nothing.
    expect(await loadAppliedCorporateActions(prisma, new Date("2026-12-22T00:00:00.000Z"))).toEqual([]);
    state.positions.splice(0);
    expect(await loadAppliedCorporateActions(prisma, SESSION)).toEqual([]);
  });

  it("a rescale that is taken back leaves no record", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePrisma(state);
    (prisma.systemLog as unknown as { create: unknown }).create = async () => {
      throw new Error("log down");
    };
    await expect(applyCorporateActions(prisma, SESSION, steps(split))).rejects.toThrow("log down");
    expect(state.positions[0]).toMatchObject({ quantity: 1000, corporateActionSession: null });
    expect(await loadAppliedCorporateActions(prisma, SESSION)).toEqual([]);
  });

  it("uses the reference-price factor when the stored series has not been reloaded, and says so", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const { applied } = await applyCorporateActions(
      makeFakePrisma(state),
      SESSION,
      steps({ factor: 0.8, source: "reference_price", exPriceKvnd: 16.8 })
    );
    expect(applied[0]).toMatchObject({ source: "reference_price", quantityAfter: 1250 });
    expect(state.positions[0]).toMatchObject({ quantity: 1250, stopLossKvnd: 15.2 });
  });

  it("leaves alone a position opened on the session, a closed one, and other symbols", async () => {
    const state = freshState([
      position({ id: "today", symbol: "AAA", openedAt: SESSION }),
      position({ id: "closed", symbol: "AAA", status: "CLOSED" }),
      position({ id: "other", symbol: "BBB" }),
    ]);
    expect(await applyCorporateActions(makeFakePrisma(state), SESSION, steps(split))).toEqual({ applied: [], notAdjusted: [] });
    for (const p of state.positions) expect(p).toMatchObject({ quantity: 1000, avgEntryKvnd: 20, corporateActionSession: null });
  });

  it("does not apply a factor no corporate action has, and reports it", async () => {
    for (const factor of [0.01, 25, Number.NaN]) {
      const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
      const issues: string[] = [];
      const { applied, notAdjusted } = await applyCorporateActions(makeFakePrisma(state), SESSION, steps({ factor, source: "adjusted_prices", exPriceKvnd: 10 }), issues);
      expect(applied).toEqual([]);
      // Still in the old price: the session must not trade it.
      expect(notAdjusted).toMatchObject([{ positionId: "pos-a", symbol: "AAA", portfolioId: "pf-1", why: "factor_out_of_range" }]);
      expect(state.positions[0]).toMatchObject({ quantity: 1000, corporateActionSession: null });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toContain("NOT applied");
    }
  });

  /** Changes the position's quantity behind the adjustment's back, `times` times. */
  function changingPosition(state: ReturnType<typeof freshState>, times: number) {
    const prisma = makeFakePrisma(state);
    let left = times;
    const change = () => {
      if (left <= 0) return;
      left -= 1;
      state.positions[0]!.quantity = (state.positions[0]!.quantity as number) - 100;
    };
    const table = prisma.paperPosition as unknown as Record<string, (args: never) => Promise<unknown>>;
    const realFindMany = table.findMany!.bind(table);
    const realFindFirst = table.findFirst!.bind(table);
    // After each read, an order of another writer lands.
    table.findMany = async (args) => { const rows = await realFindMany(args); change(); return rows; };
    table.findFirst = async (args) => { const row = await realFindFirst(args); change(); return row; };
    return prisma;
  }

  it("takes the portfolio row before the position row, also when no cash is due", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePrisma(state);
    const writes: string[] = [];
    for (const name of ["paperPortfolio", "paperPosition"] as const) {
      const table = prisma[name] as unknown as Record<string, (args: never) => Promise<unknown>>;
      for (const method of ["update", "updateMany"]) {
        const real = table[method]!.bind(table);
        table[method] = async (args) => { writes.push(name); return real(args); };
      }
    }
    const { applied } = await applyCorporateActions(prisma, SESSION, steps(split));
    expect(applied[0]).toMatchObject({ cashVnd: 0 });
    expect(writes).toEqual(["paperPortfolio", "paperPosition"]);
  });

  it("a position an order changed meanwhile is read again and adjusted as it is now", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const issues: string[] = [];
    const { applied, notAdjusted } = await applyCorporateActions(changingPosition(state, 1), SESSION, steps(split), issues);
    // 1,000 when first read, 900 when written.
    expect(applied).toMatchObject([{ positionId: "pos-a", quantityBefore: 900, quantityAfter: 1800, cashVnd: 0 }]);
    expect(notAdjusted).toEqual([]);
    expect(issues).toEqual([]);
    expect(state.positions[0]).toMatchObject({ quantity: 1800, avgEntryKvnd: 10, stopLossKvnd: 9.5, corporateActionSession: SESSION });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
  });

  it("a position that changes twice is left in the old price, reported, and not traded on the session", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const issues: string[] = [];
    const cashStep: CorporateActionStep = { factor: 0.95, source: "adjusted_prices", exPriceKvnd: 19 };
    const prisma = changingPosition(state, 2);
    const { applied, notAdjusted } = await applyCorporateActions(prisma, SESSION, steps(cashStep), issues);
    expect(applied).toEqual([]);
    expect(notAdjusted).toEqual([
      { agentSlug: "swing_trader", symbol: "AAA", positionId: "pos-a", portfolioId: "pf-1", factor: 0.95, why: "position_kept_changing" },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("not written, the position changed twice");
    expect(issues[0]).toContain("not traded this session");
    // Nothing of either attempt stayed: no cash for a fraction, the old levels.
    expect(state.positions[0]).toMatchObject({ quantity: 800, avgEntryKvnd: 20, stopLossKvnd: 19, corporateActionSession: null });
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);

    // The session's bar is in the new price, below the old stop of 19. Skipped,
    // the position is neither sold nor marked; not skipped, it would be stopped out.
    const bar = new Map([["AAA", { open: 18.9, low: 18.7, high: 19.2, close: 19.1 }]]);
    const skip = { skipPositionIds: new Set(notAdjusted.map((n) => n.positionId)) };
    expect(await markPositionsAndDetectExits(prisma, SESSION, bar, [], [], skip)).toBe(0);
    expect(state.positions[0]).toMatchObject({ status: "OPEN", quantity: 800, lastMarkedSession: null });
    expect(state.trades).toHaveLength(0);
    expect(await markPositionsAndDetectExits(prisma, SESSION, bar)).toBe(1);
  });

  it("a position closed while it was being adjusted is left alone without a report", async () => {
    const state = freshState([position({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePrisma(state);
    const table = prisma.paperPosition as unknown as Record<string, (args: never) => Promise<unknown>>;
    const realFindMany = table.findMany!.bind(table);
    table.findMany = async (args) => {
      const rows = await realFindMany(args);
      Object.assign(state.positions[0]!, { quantity: 0, status: "CLOSED" });
      return rows;
    };
    const issues: string[] = [];
    expect(await applyCorporateActions(prisma, SESSION, steps(split), issues)).toEqual({ applied: [], notAdjusted: [] });
    expect(issues).toEqual([]);
  });
});
