import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { MAX_DECISION_WRITE_FAILURES } from "@/lib/paper-lab/jobs/run-paper-lab-daily-job";
import {
  latestSessionStatus,
  loadPaperLabSessionStatus,
  parseDecisionRefs,
  realizedSplit,
  waitingSessionStatus,
} from "./load-session-status";

const NAMES = new Map([
  ["momentum", "Momentum"],
  ["mean_reversion", "Mean Reversion"],
]);
const DAY = new Date("2026-12-23T00:00:00.000Z");
const DONE = new Date("2026-12-23T15:04:10.000Z");

describe("parseDecisionRefs", () => {
  it("splits '<slug>: <symbol>' and puts the agent's name on it; null, not the slug, for an agent that is gone", () => {
    expect(parseDecisionRefs(["momentum: FPT", "ghost: HPG"], NAMES)).toEqual([
      { agentSlug: "momentum", agentName: "Momentum", symbol: "FPT" },
      { agentSlug: "ghost", agentName: null, symbol: "HPG" },
    ]);
  });

  it("drops what is not of that shape, and is null when the field is not a list", () => {
    expect(parseDecisionRefs(["momentum", ": FPT", "momentum: ", 7, null], NAMES)).toEqual([]);
    expect(parseDecisionRefs(undefined, NAMES)).toBeNull();
    expect(parseDecisionRefs("momentum: FPT", NAMES)).toBeNull();
  });
});

describe("latestSessionStatus", () => {
  it("a summary from before these fields: every one of them is null, none is 0 or []", () => {
    const old = { sessionDate: "2026-12-01", bundlesBuilt: 12, decisionsCreated: 30, errors: [] };
    expect(latestSessionStatus({ sessionDate: DAY, finishedAt: DONE, summaryJson: old }, NAMES)).toEqual({
      sessionDate: "2026-12-23",
      finishedAt: "2026-12-23T15:04:10.000Z",
      universeMode: null,
      decisionsNotWritten: null,
      decisionWriteFailures: null,
      gaveUp: null,
      positionsNotAdjusted: null,
      corporateActionsApplied: null,
    });
    // No summary at all reads the same.
    expect(latestSessionStatus({ sessionDate: DAY, finishedAt: null, summaryJson: null }, NAMES)).toMatchObject({
      finishedAt: null,
      universeMode: null,
      decisionWriteFailures: null,
    });
  });

  it("an ordinary scan session: nothing unwritten is [] and 0; the corporate-action fields stay null", () => {
    const summary = { universeMode: "scan", decisionsNotWritten: [], decisionWriteFailures: 0 };
    expect(latestSessionStatus({ sessionDate: DAY, finishedAt: DONE, summaryJson: summary }, NAMES)).toMatchObject({
      universeMode: "scan",
      decisionsNotWritten: [],
      decisionWriteFailures: 0,
      gaveUp: false,
      positionsNotAdjusted: null,
      corporateActionsApplied: null,
    });
  });

  it("a free session that gave up, with one position adjusted and one not", () => {
    const summary = {
      universeMode: "free",
      decisionsNotWritten: ["momentum: FPT"],
      decisionWriteFailures: 3,
      freeUniverse: {
        corporateActionsApplied: [
          {
            agentSlug: "momentum",
            symbol: "EXD",
            positionId: "p1",
            factor: 0.8,
            source: "adjusted_prices",
            quantityBefore: 1000,
            quantityAfter: 1249,
            cashVnd: 12_345,
            fractionRealizedVnd: 0,
          },
          // A summary from before fractionRealizedVnd was recorded.
          { agentSlug: "momentum", symbol: "OLD", positionId: "p0", factor: 0.5, source: "reference_price", quantityBefore: 100, quantityAfter: 200, cashVnd: 0 },
          { agentSlug: "momentum", symbol: "BAD", positionId: "p9", factor: 0.5, source: "somewhere_else", quantityBefore: 1, quantityAfter: 2, cashVnd: 0 },
        ],
        positionsNotAdjusted: [
          { agentSlug: "mean_reversion", symbol: "REF", positionId: "p2", factor: null, why: "adjustment_unknown" },
          { agentSlug: "momentum", symbol: "SPL", positionId: "p4", factor: 0.5, why: "position_kept_changing", valuation: "pre_adjustment_basis", markKvnd: 100 },
          { agentSlug: "mean_reversion", symbol: "XXX", positionId: "p3", factor: 0.01, why: "not_a_reason" },
        ],
      },
    };
    const got = latestSessionStatus({ sessionDate: DAY, finishedAt: DONE, summaryJson: summary }, NAMES);
    expect(got.gaveUp).toBe(true);
    expect(got.decisionsNotWritten).toEqual([{ agentSlug: "momentum", agentName: "Momentum", symbol: "FPT" }]);
    expect(got.decisionWriteFailures).toBe(3);
    expect(got.corporateActionsApplied).toEqual([
      { agentSlug: "momentum", agentName: "Momentum", symbol: "EXD", positionId: "p1", factor: 0.8, source: "adjusted_prices", quantityBefore: 1000, quantityAfter: 1249, cashVnd: 12_345, fractionRealizedVnd: 0 },
      { agentSlug: "momentum", agentName: "Momentum", symbol: "OLD", positionId: "p0", factor: 0.5, source: "reference_price", quantityBefore: 100, quantityAfter: 200, cashVnd: 0, fractionRealizedVnd: null },
    ]);
    expect(got.positionsNotAdjusted).toEqual([
      { agentSlug: "mean_reversion", agentName: "Mean Reversion", symbol: "REF", positionId: "p2", factor: null, why: "adjustment_unknown", valuation: null, markKvnd: null },
      { agentSlug: "momentum", agentName: "Momentum", symbol: "SPL", positionId: "p4", factor: 0.5, why: "position_kept_changing", valuation: "pre_adjustment_basis", markKvnd: 100 },
    ]);
  });

  it("a free session with no corporate action carries empty lists, not null", () => {
    const summary = { universeMode: "free", decisionsNotWritten: [], decisionWriteFailures: 0, freeUniverse: { corporateActionsApplied: [], positionsNotAdjusted: [] } };
    expect(latestSessionStatus({ sessionDate: DAY, finishedAt: DONE, summaryJson: summary }, NAMES)).toMatchObject({
      positionsNotAdjusted: [],
      corporateActionsApplied: [],
    });
  });
});

describe("waitingSessionStatus", () => {
  const row = (summaryJson: unknown, attempts = 2) => ({ sessionDate: DAY, startedAt: DONE, attempts, summaryJson });

  it("a session whose run died, or is still going: not waiting on decisions", () => {
    expect(waitingSessionStatus(row(null, 1), NAMES)).toEqual({
      sessionDate: "2026-12-23",
      startedAt: "2026-12-23T15:04:10.000Z",
      attempts: 1,
      decisionWriteFailures: null,
      maxDecisionWriteFailures: MAX_DECISION_WRITE_FAILURES,
      decisionsWaiting: null,
      gaveUp: false,
    });
  });

  it("a session waiting on decisions that could not be stored: the count so far", () => {
    expect(waitingSessionStatus(row({ decisionWriteFailures: 2 }, 3), NAMES)).toMatchObject({
      attempts: 3,
      decisionWriteFailures: 2,
      maxDecisionWriteFailures: 3,
      decisionsWaiting: [],
      gaveUp: false,
    });
  });

  it("gave up, and the row carries no count: the count is null, not 0", () => {
    const kept = { gaveUp: true, decisionsNotWritten: ["momentum: FPT"] };
    expect(waitingSessionStatus(row(kept, 3), NAMES)).toMatchObject({
      decisionWriteFailures: null,
      decisionsWaiting: [{ agentSlug: "momentum", agentName: "Momentum", symbol: "FPT" }],
      gaveUp: true,
    });
  });

  it("the last run gave up and died before closing the session", () => {
    const kept = { decisionWriteFailures: 2, gaveUp: true, decisionsNotWritten: ["momentum: FPT"] };
    expect(waitingSessionStatus(row(kept, 4), NAMES)).toMatchObject({
      decisionWriteFailures: 2,
      decisionsWaiting: [{ agentSlug: "momentum", agentName: "Momentum", symbol: "FPT" }],
      gaveUp: true,
    });
  });
});

describe("realizedSplit", () => {
  it("keeps the total and shows what the trades alone realized", () => {
    expect(realizedSplit(1_500_000, 12_000)).toEqual({ fractionRealizedVnd: 12_000, realizedPnlVnd: 1_500_000, realizedFromTradesVnd: 1_488_000 });
    expect(realizedSplit(-200_000, 0)).toEqual({ fractionRealizedVnd: 0, realizedPnlVnd: -200_000, realizedFromTradesVnd: -200_000 });
  });

  it("fraction money booked on a session after the performance row: what the trades realized is not known", () => {
    const perf = new Date("2026-12-22T00:00:00.000Z");
    const next = new Date("2026-12-23T00:00:00.000Z");
    // The session of the 23rd paid 12,000 for a fraction and died before its
    // performance row: the total of the 22nd does not contain that money.
    expect(realizedSplit(1_500_000, 12_000, { fractionAsOf: next, performanceSession: perf })).toEqual({
      fractionRealizedVnd: 12_000,
      realizedPnlVnd: 1_500_000,
      realizedFromTradesVnd: null,
    });
    // Booked on the row's own session, or before it: the two are of the same moment.
    expect(realizedSplit(1_500_000, 12_000, { fractionAsOf: perf, performanceSession: perf }).realizedFromTradesVnd).toBe(1_488_000);
    expect(realizedSplit(1_500_000, 12_000, { fractionAsOf: perf, performanceSession: next }).realizedFromTradesVnd).toBe(1_488_000);
    expect(realizedSplit(1_500_000, 0, { fractionAsOf: null, performanceSession: perf }).realizedFromTradesVnd).toBe(1_500_000);
  });

  it("an agent with no performance row: the realized figures are null, not 0", () => {
    expect(realizedSplit(null, 0)).toEqual({ fractionRealizedVnd: 0, realizedPnlVnd: null, realizedFromTradesVnd: null });
  });
});

describe("loadPaperLabSessionStatus", () => {
  function fake(p: { latest?: unknown; waiting?: unknown; fractions?: unknown[] }) {
    const calls: string[] = [];
    const prisma = {
      paperAgent: {
        findMany: async () => [
          { id: "a1", slug: "mean_reversion", displayName: "Mean Reversion", active: true, portfolio: { id: "pf1" } },
          { id: "a2", slug: "momentum", displayName: "Momentum", active: true, portfolio: { id: "pf2" } },
          { id: "a3", slug: "newcomer", displayName: "Newcomer", active: true, portfolio: null },
          { id: "a0", slug: "retired", displayName: "Retired", active: false, portfolio: { id: "pf0" } },
        ],
      },
      paperLabSessionRun: {
        findFirst: async ({ where }: { where: { status: string } }) => {
          calls.push(where.status);
          return where.status === "COMPLETED" ? (p.latest ?? null) : (p.waiting ?? null);
        },
      },
      paperPosition: {
        // Two positions of one portfolio; the later adjustment is on the performance row's session.
        findMany: async () =>
          p.fractions ?? [
            { portfolioId: "pf2", fractionRealizedVnd: BigInt(7_000), corporateActionSession: new Date("2026-12-01T00:00:00.000Z") },
            { portfolioId: "pf2", fractionRealizedVnd: BigInt(5_000), corporateActionSession: DAY },
          ],
      },
      agentPerformanceDaily: {
        findMany: async () => [
          { agentId: "a1", sessionDate: DAY, realizedPnlVnd: BigInt(-200_000) },
          { agentId: "a2", sessionDate: DAY, realizedPnlVnd: BigInt(1_500_000) },
        ],
      },
    } as unknown as PrismaClient;
    return { prisma, calls };
  }

  it("nothing completed and nothing waiting: both null; every active agent is listed", async () => {
    const { prisma, calls } = fake({});
    const got = await loadPaperLabSessionStatus(prisma);
    expect(calls.sort()).toEqual(["COMPLETED", "STARTED"]);
    expect(got.latest).toBeNull();
    expect(got.waiting).toBeNull();
    expect(got.agents).toEqual([
      { agentSlug: "mean_reversion", agentName: "Mean Reversion", fractionRealizedVnd: 0, realizedPnlVnd: -200_000, realizedFromTradesVnd: -200_000, performanceSession: "2026-12-23" },
      { agentSlug: "momentum", agentName: "Momentum", fractionRealizedVnd: 12_000, realizedPnlVnd: 1_500_000, realizedFromTradesVnd: 1_488_000, performanceSession: "2026-12-23" },
      { agentSlug: "newcomer", agentName: "Newcomer", fractionRealizedVnd: 0, realizedPnlVnd: null, realizedFromTradesVnd: null, performanceSession: null },
    ]);
  });

  it("an agent whose fraction money is newer than its performance row: the trades figure is null, the others stand", async () => {
    const { prisma } = fake({
      fractions: [
        { portfolioId: "pf2", fractionRealizedVnd: BigInt(7_000), corporateActionSession: new Date("2026-12-01T00:00:00.000Z") },
        { portfolioId: "pf2", fractionRealizedVnd: BigInt(5_000), corporateActionSession: new Date("2026-12-24T00:00:00.000Z") },
      ],
    });
    const got = await loadPaperLabSessionStatus(prisma);
    expect(got.agents.find((a) => a.agentSlug === "momentum")).toEqual({
      agentSlug: "momentum", agentName: "Momentum", fractionRealizedVnd: 12_000, realizedPnlVnd: 1_500_000, realizedFromTradesVnd: null, performanceSession: "2026-12-23",
    });
    expect(got.agents.find((a) => a.agentSlug === "mean_reversion")!.realizedFromTradesVnd).toBe(-200_000);
  });

  it("reads the newest completed session and the one left started, with the agents' names", async () => {
    const { prisma } = fake({
      latest: { sessionDate: new Date("2026-12-22T00:00:00.000Z"), finishedAt: DONE, summaryJson: { universeMode: "scan", decisionsNotWritten: ["retired: FPT", "deleted: HPG"], decisionWriteFailures: 3 } },
      waiting: { sessionDate: DAY, startedAt: DONE, attempts: 2, summaryJson: { decisionWriteFailures: 1 } },
    });
    const got = await loadPaperLabSessionStatus(prisma);
    expect(got.latest).toMatchObject({ sessionDate: "2026-12-22", universeMode: "scan", decisionWriteFailures: 3, gaveUp: true });
    // An agent that was switched off keeps its name and is not listed; one that is gone has none.
    expect(got.latest!.decisionsNotWritten).toEqual([
      { agentSlug: "retired", agentName: "Retired", symbol: "FPT" },
      { agentSlug: "deleted", agentName: null, symbol: "HPG" },
    ]);
    expect(got.agents.map((a) => a.agentSlug)).toEqual(["mean_reversion", "momentum", "newcomer"]);
    expect(got.waiting).toMatchObject({ sessionDate: "2026-12-23", attempts: 2, decisionWriteFailures: 1 });
  });
});
