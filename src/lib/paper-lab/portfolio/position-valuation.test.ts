import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { unrealizedPnlVnd } from "@/lib/paper-lab/engine/order-validator";
import { computeNotionalVnd } from "@/lib/paper-lab/engine/units";
import { computePortfolioState, snapshotAllPortfolios } from "@/lib/paper-lab/portfolio/portfolio-service";
import {
  estimateUnadjustedMark,
  loadMarksWithoutClose,
  loadUnadjustedMarks,
  type MarkOverride,
  snapshotEstimate,
  snapshotMark,
  valuePosition,
} from "./position-valuation";

const DAY = new Date("2026-12-22T00:00:00.000Z");

describe("valuePosition", () => {
  const positions = [
    { id: "a", symbol: "FPT", quantity: 1000, avgEntryKvnd: 100 },
    { id: "b", symbol: "HPG", quantity: 300, avgEntryKvnd: 27.35 },
    { id: "c", symbol: "NOBAR", quantity: 500, avgEntryKvnd: 12.5 },
    { id: "d", symbol: "ODD", quantity: 1249, avgEntryKvnd: 79.987654 },
  ];
  const marks = new Map([["FPT", 104.5], ["HPG", 26.1], ["ODD", 81.2]]);

  it("a position with no estimate is worth what it always was: close × quantity, the entry without a close", () => {
    for (const overrides of [undefined, new Map<string, MarkOverride>(), new Map([["someone-else", { markKvnd: 1, valuation: "carried_forward" as const }]])]) {
      for (const pos of positions) {
        // The arithmetic of portfolio-service.ts before the valuation was shared.
        const mark = marks.get(pos.symbol) ?? pos.avgEntryKvnd;
        expect(valuePosition(pos, marks, overrides)).toEqual({
          markKvnd: mark,
          valuation: null,
          notionalVnd: computeNotionalVnd(mark, pos.quantity),
          unrealizedPnlVnd: unrealizedPnlVnd(pos.avgEntryKvnd, mark, pos.quantity),
        });
      }
    }
  });

  it("only the position that has an estimate takes it", () => {
    const overrides = new Map([["a", { markKvnd: 209, valuation: "pre_adjustment_basis" as const }]]);
    expect(valuePosition(positions[0]!, marks, overrides)).toEqual({
      markKvnd: 209,
      valuation: "pre_adjustment_basis",
      notionalVnd: 209_000_000,
      unrealizedPnlVnd: 109_000_000,
    });
    expect(valuePosition(positions[1]!, marks, overrides).valuation).toBeNull();
  });
});

describe("estimateUnadjustedMark", () => {
  it("a 2-for-1 split that could not be put on the position: the NAV does not jump", () => {
    // 1,000 shares bought at 100, closed at 104 the session before. On the
    // ex-date the price halves and closes at 52.5 (up about 1% on the day).
    const pos = { id: "p", symbol: "SPL", quantity: 1000, avgEntryKvnd: 100 };
    const before = valuePosition(pos, new Map([["SPL", 104]]));
    const close = new Map([["SPL", 52.5]]);

    // What was written until now: half the position is gone.
    expect(valuePosition(pos, close).notionalVnd).toBe(52_500_000);

    const estimate = estimateUnadjustedMark({ factor: 0.5, why: "position_kept_changing" }, 52.5, 104, 100);
    expect(estimate).toEqual({ markKvnd: 105, valuation: "pre_adjustment_basis" });
    const after = valuePosition(pos, close, new Map([["p", estimate]]));
    expect(after.notionalVnd).toBe(105_000_000);
    // The day's move of the stock, and nothing else.
    expect(after.notionalVnd / before.notionalVnd).toBeCloseTo(52.5 / 52, 10);
    // And exactly what the adjusted position would be worth: 2,000 shares at 52.5.
    expect(after.notionalVnd).toBe(computeNotionalVnd(52.5, 2000));
  });

  it("less than one share after the adjustment: the same estimate (factor 20 on 10 shares)", () => {
    expect(estimateUnadjustedMark({ factor: 20, why: "less_than_one_share" }, 400, 21, 20)).toEqual({
      markKvnd: 20,
      valuation: "pre_adjustment_basis",
    });
  });

  it("a factor that is not known, or that was refused as no corporate action: the mark of the session before", () => {
    expect(estimateUnadjustedMark({ factor: null, why: "adjustment_unknown" }, 52.5, 104, 100)).toEqual({ markKvnd: 104, valuation: "carried_forward" });
    // The factor is there, and is not used: it was not trusted for the position either.
    expect(estimateUnadjustedMark({ factor: 0.01, why: "factor_out_of_range" }, 1.04, 104, 100)).toEqual({ markKvnd: 104, valuation: "carried_forward" });
  });

  it("nothing to divide, or nothing to carry: falls back, and still says it is an estimate", () => {
    // No bar on the session: the factor has no close to be applied to.
    expect(estimateUnadjustedMark({ factor: 0.5, why: "position_kept_changing" }, undefined, 104, 100)).toEqual({ markKvnd: 104, valuation: "carried_forward" });
    // No earlier snapshot of the position: its cost.
    expect(estimateUnadjustedMark({ factor: null, why: "adjustment_unknown" }, 52.5, undefined, 100)).toEqual({ markKvnd: 100, valuation: "carried_forward" });
    expect(estimateUnadjustedMark({ factor: 0, why: "position_kept_changing" }, 52.5, 104, 100).valuation).toBe("carried_forward");
  });
});

describe("what a snapshot holds for a position", () => {
  const holdings = [
    { symbol: "FPT", quantity: 1000, markKVnd: 104.5, unrealizedPnlVnd: 4_500_000 },
    { symbol: "SPL", quantity: 1000, markKVnd: 105, unrealizedPnlVnd: 5_000_000, valuation: "pre_adjustment_basis", positionId: "p-spl" },
    { symbol: "ODD", quantity: 1, markKVnd: 9, valuation: "something_else", positionId: "p-odd" },
  ];

  it("an estimate is read for the position it was made for", () => {
    expect(snapshotEstimate(holdings, "p-spl")).toEqual({ markKvnd: 105, valuation: "pre_adjustment_basis" });
  });

  it("a new position in the same symbol does not inherit it", () => {
    // The estimated SPL position was closed and the portfolio bought SPL again
    // before the next snapshot: the new position has another id.
    expect(snapshotEstimate(holdings, "p-spl-bought-again")).toBeNull();
  });

  it("an ordinary holding, an unknown valuation and a column that is not a list are no estimate", () => {
    expect(snapshotEstimate(holdings, "FPT")).toBeNull();
    expect(snapshotEstimate(holdings, "p-odd")).toBeNull();
    expect(snapshotEstimate(null, "p-spl")).toBeNull();
    expect(snapshotEstimate({ positionId: "p-spl" }, "p-spl")).toBeNull();
  });

  it("the mark to carry forward: the position's own entry, else the symbol's ordinary one", () => {
    expect(snapshotMark(holdings, { id: "p-spl", symbol: "SPL" })).toBe(105);
    expect(snapshotMark(holdings, { id: "p-fpt", symbol: "FPT" })).toBe(104.5);
    // Another position's estimate in the same symbol is not this position's mark.
    expect(snapshotMark(holdings, { id: "p-spl-bought-again", symbol: "SPL" })).toBeNull();
    expect(snapshotMark(holdings, { id: "x", symbol: "HPG" })).toBeNull();
    expect(snapshotMark(null, { id: "x", symbol: "FPT" })).toBeNull();
  });
});

/** A portfolio of two positions and the snapshots written for it. */
function fakeDb(previousHoldings: unknown = null) {
  const positions = [
    { id: "p-spl", symbol: "SPL", portfolioId: "pf", quantity: 1000, avgEntryKvnd: 100, riskAmountVnd: BigInt(5_000_000), status: "OPEN" },
    { id: "p-fpt", symbol: "FPT", portfolioId: "pf", quantity: 500, avgEntryKvnd: 90, riskAmountVnd: BigInt(2_000_000), status: "OPEN" },
  ];
  const written: { navVnd: bigint; holdingsJson: unknown }[] = [];
  const reads: string[] = [];
  const prisma = {
    paperPortfolio: {
      findUniqueOrThrow: async () => ({ id: "pf", agentId: "a1", cashVnd: BigInt(300_000_000), agent: {}, positions }),
      findMany: async () => [{ id: "pf" }],
    },
    paperPosition: {
      findMany: async (args: { where: { id?: { in: string[] } } }) => {
        reads.push("positions");
        return args.where.id ? positions.filter((p) => args.where.id!.in.includes(p.id)) : positions;
      },
    },
    portfolioSnapshot: {
      findFirst: async () => {
        reads.push("previous snapshot");
        return previousHoldings == null ? null : { holdingsJson: previousHoldings };
      },
      upsert: async ({ create }: { create: { navVnd: bigint; holdingsJson: unknown } }) => {
        written.push({ navVnd: create.navVnd, holdingsJson: create.holdingsJson });
      },
    },
  } as unknown as PrismaClient;
  return { prisma, written, reads };
}

describe("the portfolio's NAV and snapshot", () => {
  const exDateClose = new Map([["SPL", 52.5], ["FPT", 95]]);

  it("without estimates (every scanner session, every ordinary position): the figures and the stored holdings are as before", async () => {
    const { prisma, written } = fakeDb();
    const state = await computePortfolioState(prisma, "pf", exDateClose);
    // cash + 52.5 × 1,000 + 95 × 500
    expect(state.navVnd).toBe(300_000_000 + 52_500_000 + 47_500_000);
    await snapshotAllPortfolios(prisma, DAY, exDateClose);
    expect(written[0]!.navVnd).toBe(BigInt(400_000_000));
    // Exactly the four keys a holding has always had: no `valuation`.
    expect(written[0]!.holdingsJson).toEqual([
      { symbol: "SPL", quantity: 1000, markKVnd: 52.5, unrealizedPnlVnd: -47_500_000 },
      { symbol: "FPT", quantity: 500, markKVnd: 95, unrealizedPnlVnd: 2_500_000 },
    ]);
    // An empty set of estimates is the same thing.
    expect((await computePortfolioState(prisma, "pf", exDateClose, new Map())).navVnd).toBe(400_000_000);
  });

  it("with the split position estimated: the NAV holds, the holding is named an estimate, the other one is untouched", async () => {
    const { prisma, written } = fakeDb();
    const overrides = await loadUnadjustedMarks(prisma, DAY, [{ positionId: "p-spl", factor: 0.5, why: "position_kept_changing" }], exDateClose);
    expect(overrides).toEqual(new Map([["p-spl", { markKvnd: 105, valuation: "pre_adjustment_basis" }]]));

    const state = await computePortfolioState(prisma, "pf", exDateClose, overrides);
    expect(state.navVnd).toBe(300_000_000 + 105_000_000 + 47_500_000);
    await snapshotAllPortfolios(prisma, DAY, exDateClose, overrides);
    // The snapshot and the state (which the performance row takes its NAV from) agree.
    expect(written[0]!.navVnd).toBe(BigInt(state.navVnd));
    expect(written[0]!.holdingsJson).toEqual([
      { symbol: "SPL", quantity: 1000, markKVnd: 105, unrealizedPnlVnd: 5_000_000, valuation: "pre_adjustment_basis", positionId: "p-spl" },
      { symbol: "FPT", quantity: 500, markKVnd: 95, unrealizedPnlVnd: 2_500_000 },
    ]);
  });
});

describe("loadUnadjustedMarks", () => {
  const close = new Map([["SPL", 52.5]]);

  it("reads nothing when no position is unadjusted", async () => {
    const { prisma, reads } = fakeDb();
    expect((await loadUnadjustedMarks(prisma, DAY, [], close)).size).toBe(0);
    expect(reads).toEqual([]);
  });

  it("carries forward the mark of the portfolio's snapshot before the session, also one that was itself an estimate", async () => {
    const previous = [{ symbol: "SPL", quantity: 1000, markKVnd: 104, unrealizedPnlVnd: 4_000_000, valuation: "carried_forward", positionId: "p-spl" }];
    const { prisma, reads } = fakeDb(previous);
    const got = await loadUnadjustedMarks(prisma, DAY, [{ positionId: "p-spl", factor: null, why: "adjustment_unknown" }], close);
    expect(got.get("p-spl")).toEqual({ markKvnd: 104, valuation: "carried_forward" });
    expect(reads).toEqual(["positions", "previous snapshot"]);
  });

  it("with no snapshot before the session, carries the cost; a position that is gone gets no estimate", async () => {
    const { prisma } = fakeDb(null);
    const got = await loadUnadjustedMarks(
      prisma,
      DAY,
      [
        { positionId: "p-spl", factor: 0.01, why: "factor_out_of_range" },
        { positionId: "gone", factor: 0.5, why: "position_kept_changing" },
      ],
      close
    );
    expect(got).toEqual(new Map([["p-spl", { markKvnd: 100, valuation: "carried_forward" }]]));
  });
});

describe("a held symbol with no bar on the session", () => {
  const close = new Map([["FPT", 95]]); // SPL did not trade
  const before = [
    { symbol: "SPL", quantity: 1000, markKVnd: 130, unrealizedPnlVnd: 30_000_000 },
    { symbol: "FPT", quantity: 500, markKVnd: 94, unrealizedPnlVnd: 2_000_000 },
  ];

  it("keeps the mark of the session before, not its entry price: the NAV does not lose the gain", async () => {
    const { prisma, written } = fakeDb(before);
    const overrides = await loadMarksWithoutClose(prisma, DAY, close);
    expect(overrides).toEqual(new Map([["p-spl", { markKvnd: 130, valuation: "carried_forward" }]]));
    await snapshotAllPortfolios(prisma, DAY, close, overrides);
    expect(written[0]!.navVnd).toBe(BigInt(300_000_000 + 130_000_000 + 47_500_000));
    expect(written[0]!.holdingsJson).toEqual([
      { symbol: "SPL", quantity: 1000, markKVnd: 130, unrealizedPnlVnd: 30_000_000, valuation: "carried_forward", positionId: "p-spl" },
      { symbol: "FPT", quantity: 500, markKVnd: 95, unrealizedPnlVnd: 2_500_000 },
    ]);
    // The next session without a bar carries the same mark on.
    const next = await loadMarksWithoutClose(fakeDb(written[0]!.holdingsJson).prisma, DAY, close);
    expect(next.get("p-spl")?.markKvnd).toBe(130);
  });

  it("the entry price only when the position has never been in a snapshot", async () => {
    expect((await loadMarksWithoutClose(fakeDb(null).prisma, DAY, close)).get("p-spl")).toEqual({ markKvnd: 100, valuation: "carried_forward" });
  });

  it("leaves an estimate already made alone, and makes none when every symbol has a close", async () => {
    const estimates = new Map([["p-spl", { markKvnd: 105, valuation: "pre_adjustment_basis" as const }]]);
    expect(await loadMarksWithoutClose(fakeDb(before).prisma, DAY, close, estimates)).toEqual(estimates);
    const all = new Map([["SPL", 131], ["FPT", 95]]);
    expect((await loadMarksWithoutClose(fakeDb(before).prisma, DAY, all)).size).toBe(0);
  });
});
