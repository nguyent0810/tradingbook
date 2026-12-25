/** The two manual routes never put a wrong valuation over the daily job's. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const DAY = new Date("2026-12-25T00:00:00.000Z");
const state = vi.hoisted(() => ({
  mode: "free" as "free" | "scan",
  blocked: null as string | null,
  snapshots: [] as { portfolioId: string; navVnd: bigint }[],
  writes: [] as string[],
  navs: [] as [string, number][],
}));

vi.mock("@/lib/session", () => ({ getSession: async () => ({ user: "u" }) }));
vi.mock("@/lib/scanner/expected-session", () => ({ getExpectedLatestSessionFromIndexBars: async () => DAY }));
vi.mock("@/lib/paper-lab/jobs/session-ledger", () => ({ manualMarkBlocker: async () => state.blocked }));
vi.mock("@/lib/paper-lab/engine/paper-trading-engine", () => ({
  markPositionsAndDetectExits: async () => (state.writes.push("exits"), 0),
}));
vi.mock("@/lib/paper-lab/portfolio/portfolio-service", () => ({
  snapshotAllPortfolios: async () => void state.writes.push("snapshot"),
}));
vi.mock("@/lib/paper-lab/performance/metrics", () => ({
  computeAgentPerformance: async (_p: unknown, agentId: string, _d: Date, nav: number) => (state.navs.push([agentId, nav]), { agentId }),
  persistAgentPerformanceDaily: async () => void state.writes.push("performance"),
  computeAndPersistRankings: async () => void state.writes.push("rankings"),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    paperLabSessionRun: {
      findUnique: async () => ({ status: "COMPLETED", contextSchemaVersion: null, summaryJson: { universeMode: state.mode } }),
    },
    paperPosition: { findMany: async () => [] },
    portfolioSnapshot: { findMany: async () => state.snapshots, findFirst: async () => null },
    paperAgent: {
      findMany: async () => [
        { id: "a1", slug: "one", portfolio: { id: "p1" } },
        { id: "a2", slug: "two", portfolio: { id: "p2" } },
      ],
    },
  },
}));

import { POST as mark } from "./mark-to-market/route";
import { POST as recalculate } from "./recalculate-performance/route";

beforeEach(() => Object.assign(state, { mode: "free", blocked: null, snapshots: [], writes: [], navs: [] }));

describe("mark-to-market", () => {
  it("refuses a free-universe session and writes nothing", async () => {
    const res = await mark();
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("paper_lab_free_universe_session");
    expect(state.writes).toEqual([]);
  });

  it("still marks a scanner session", async () => {
    state.mode = "scan";
    expect((await mark()).status).toBe(200);
    expect(state.writes).toEqual(["exits", "snapshot"]);
  });
});

describe("recalculate-performance", () => {
  it("takes each NAV from the session's snapshot, in either universe, and leaves out who has none", async () => {
    for (const mode of ["free", "scan"] as const) {
      Object.assign(state, { mode, navs: [], writes: [], snapshots: [{ portfolioId: "p1", navVnd: BigInt(512_345_678) }] });
      const res = await recalculate();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ updated: 1, skipped: ["two"] });
      expect(state.navs).toEqual([["a1", 512_345_678]]);
    }
  });

  it("refuses a session that has no snapshot, or that the job has not finished, and writes nothing", async () => {
    expect((await recalculate()).status).toBe(409);
    Object.assign(state, { blocked: "started", snapshots: [{ portfolioId: "p1", navVnd: BigInt(1) }] });
    expect((await recalculate()).status).toBe(409);
    expect(state.writes).toEqual([]);
  });
});
