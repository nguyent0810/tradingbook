import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { wasJobCompletedForSession } from "@/lib/paper-lab/job-guards";
import { forgetProcessedSessions } from "./forget-sessions";
import { resetSimulation } from "./reset-simulation";
import { listPendingSessions, resolveFrontier } from "./session-ledger";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function fakeDb() {
  let clock = 0;
  const runs = [
    { sessionDate: d("2026-12-23"), status: "COMPLETED" },
    { sessionDate: d("2026-12-24"), status: "STARTED" },
  ];
  const logs: { jobName: string; level: string; contextJson: unknown; createdAt: Date }[] = [
    { jobName: "paper-lab-daily", level: "info", contextJson: { sessionDate: "2026-12-23" }, createdAt: new Date(clock) },
  ];
  type Where = { jobName: string; level?: string; createdAt?: { gt: Date } };
  const matching = (where: Where) =>
    logs
      .filter(
        (l) =>
          l.jobName === where.jobName &&
          (where.level == null || l.level === where.level) &&
          (where.createdAt == null || l.createdAt > where.createdAt.gt)
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const prisma = {
    paperLabSessionRun: {
      findFirst: async ({ where }: { where: { status: string | { in: string[] } } }) =>
        runs.find((r) => (typeof where.status === "string" ? r.status === where.status : where.status.in.includes(r.status))) ?? null,
      deleteMany: async () => ({ count: runs.splice(0).length }),
    },
    systemLog: {
      findMany: async ({ where }: { where: Where }) => matching(where),
      findFirst: async ({ where }: { where: Where }) => matching(where)[0] ?? null,
      create: async ({ data }: { data: { jobName: string; level: string; contextJson?: unknown } }) =>
        void logs.push({ contextJson: null, ...data, createdAt: new Date((clock += 1000)) }),
    },
    indexDailyBar: { findFirst: async () => ({ date: d("2026-12-25") }) },
  } as unknown as PrismaClient;
  return { prisma, logs };
}

describe("a reset and the sessions", () => {
  it("leaves no frontier and no session to resume: the next run takes the newest session only", async () => {
    const { prisma, logs } = fakeDb();
    expect(await resolveFrontier(prisma)).toBe("2026-12-23");
    expect(await forgetProcessedSessions(prisma)).toBe(2);
    // The old log row is still there, and no longer counts.
    expect(logs.some((l) => l.jobName === "paper-lab-daily")).toBe(true);
    expect(await resolveFrontier(prisma)).toBeNull();
    expect(await listPendingSessions(prisma)).toEqual(["2026-12-25"]);
  });

  it("the analytics of a session are done again after a reset", async () => {
    const { prisma } = fakeDb();
    const done = () => wasJobCompletedForSession(prisma, "lab-analytics-daily", d("2026-12-23"));
    const log = () =>
      prisma.systemLog.create({
        data: { jobName: "lab-analytics-daily", level: "info", message: "done", contextJson: { sessionDate: "2026-12-23" } },
      });
    await log();
    expect(await done()).toBe(true);
    await forgetProcessedSessions(prisma);
    expect(await done()).toBe(false);
    await log();
    expect(await done()).toBe(true);
  });

  it("a session logged after the reset counts again", async () => {
    const { prisma } = fakeDb();
    await forgetProcessedSessions(prisma);
    await prisma.systemLog.create({ data: { jobName: "paper-lab-daily", level: "info", message: "", contextJson: { sessionDate: "2026-12-25" } } });
    expect(await resolveFrontier(prisma)).toBe("2026-12-25");
  });

  it("both ways to reset do it", () => {
    for (const path of ["scripts/reset-paper-lab-simulation.ts", "src/app/api/paper-lab/reset-simulation/route.ts"]) {
      const source = readFileSync(path, "utf8");
      expect(source).toContain("await resetSimulation(prisma)");
      expect(source).not.toContain("deleteMany");
    }
  });

  /** Every table the reset touches outside the sessions; what is done only counts if the transaction ends well. */
  function resettable(options: { failOn?: string } = {}) {
    const committed: string[] = [];
    const outside: string[] = [];
    let limits: unknown;
    const client = (log: (op: string) => void) =>
      new Proxy({}, {
        get: (_t, table: string) => {
          const run = (op: string, result: unknown) => async () => {
            if (options.failOn === table) throw new Error("connection lost");
            log(`${table}.${op}`);
            return result;
          };
          return { deleteMany: run("deleteMany", { count: 2 }), updateMany: run("updateMany", { count: 10 }), create: run("create", {}) };
        },
      });
    const base = client((op) => outside.push(op)) as Record<string, unknown>;
    const prisma = new Proxy(base, {
      get: (t, key: string) =>
        key === "$transaction"
          ? async (fn: (tx: unknown) => Promise<unknown>, opts: unknown) => {
              limits = opts;
              const done: string[] = [];
              const result = await fn(client((op) => done.push(op)));
              committed.push(...done);
              return result;
            }
          : t[key],
    }) as unknown as PrismaClient;
    return { prisma, committed, outside, limits: () => limits as { timeout: number } };
  }

  it("the shared reset empties what later sessions would learn from or be measured against", async () => {
    const db = resettable();
    expect(await resetSimulation(db.prisma)).toEqual({ portfoliosReset: 10, sessionsForgotten: 2 });
    const tables = [
      "arenaBattle", "agentCalibrationDaily", "agentSetupMemory", "managerAttributionMonthly", "hallOfFameEntry",
      "paperTrade", "paperPosition", "agentDecision", "portfolioSnapshot", "paperLabSessionRun",
    ];
    expect(db.committed).toEqual(expect.arrayContaining(tables.map((t) => `${t}.deleteMany`)));
  });

  it("a reset is whole or not at all: everything, the marker and the cash included, is in one transaction", async () => {
    const db = resettable();
    await resetSimulation(db.prisma);
    expect(db.outside).toEqual([]);
    expect(db.committed).toEqual(expect.arrayContaining(["systemLog.create", "paperLabSessionRun.deleteMany", "paperPortfolio.updateMany"]));
    // Prisma's own limit is 5 seconds.
    expect(db.limits().timeout).toBeGreaterThanOrEqual(60_000);

    // The last step fails: nothing before it stays.
    const failing = resettable({ failOn: "paperPortfolio" });
    await expect(resetSimulation(failing.prisma)).rejects.toThrow("connection lost");
    expect([failing.committed, failing.outside]).toEqual([[], []]);
  });
});
