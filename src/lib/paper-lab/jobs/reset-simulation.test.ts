import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { resetSimulation } from "./reset-simulation";

/** Tables of the Paper Lab and the Arena a reset leaves alone, and why. */
const KEPT: Record<string, string> = {
  paperAgent: "the agents themselves",
  paperAgentVersion: "what an agent is, not what it did",
  paperPortfolio: "kept, with its cash restored",
  promptVersion: "written by people",
  promptExperiment: "set up by people",
  promptExperimentArm: "set up by people; its results, measured on the simulation, are cleared",
  promptPromotionEvent: "the history of the prompts",
  experimentRun: "set up by people",
  experimentPortfolio: "links an experiment to a portfolio, which is kept",
  backtestRun: "not the live simulation",
  marketMemoryDaily: "about the market, not about the agents",
  systemLog: "history; a marker says where the new simulation starts",
};

/** Deleted by the database with the row they belong to. */
const CASCADES = ["tradeAttribution"];

/** Everything that is not the Paper Lab or the Arena. */
const ELSEWHERE = `
  user userTradingSettings trade tradeHealthLog tradeStopChange riskLockEvent haltReview capitalEvent apiKey
  indexDailyBar stockSymbol tacticalSymbol stockDailyBar marketDailyBar foreignTradeDaily marketBreadthDaily
  marketContextDaily symbolMarketContextDaily dailyScanRun setupCandidate setupOutcome setupWatchItem
  rsNearMissSnapshot rsWatchlistSnapshotRun rsWatchlistSnapshotRow
  sessionCommentary sessionCommentaryAiCall tikTokAccount tikTokPost
`.trim().split(/\s+/);

/** A database that notes what was done, and keeps it only when the transaction ends well. */
function fakeDb(options: { failOn?: string } = {}) {
  const committed: string[] = [];
  const outside: string[] = [];
  const updates: Record<string, unknown> = {};
  let limits: unknown;
  const client = (log: (op: string) => void) =>
    new Proxy({} as Record<string, unknown>, {
      get: (_t, table: string) => {
        const run = (op: string, result: unknown) => async (args: { data?: unknown }) => {
          if (options.failOn === table) throw new Error("connection lost");
          log(`${table}.${op}`);
          if (op === "updateMany") updates[table] = args.data;
          return result;
        };
        return { deleteMany: run("deleteMany", { count: 2 }), updateMany: run("updateMany", { count: 10 }), create: run("create", {}) };
      },
    });
  const base = client((op) => outside.push(op));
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
  return { prisma, committed, outside, updates, limits: () => limits as { timeout: number } };
}

it("every table of the schema is emptied by the reset, or is known not to be", async () => {
  const db = fakeDb();
  expect(await resetSimulation(db.prisma)).toEqual({ portfoliosReset: 10, sessionsForgotten: 2 });
  const emptied = db.committed.filter((op) => op.endsWith(".deleteMany")).map((op) => op.split(".")[0]!);
  const inSchema = [...readFileSync("prisma/schema.prisma", "utf8").matchAll(/^model (\w+)/gm)].map(
    ([, name]) => name![0]!.toLowerCase() + name!.slice(1)
  );
  // A new table fails here: put it in the reset, or in one of the lists above.
  expect([...emptied, ...CASCADES, ...Object.keys(KEPT), ...ELSEWHERE].sort()).toEqual(inSchema.sort());
});

it("an experiment stays, without what its arms scored in the deleted simulation", async () => {
  const db = fakeDb();
  await resetSimulation(db.prisma);
  expect(db.committed).toContain("promptExperimentArm.updateMany");
  expect(db.updates.promptExperimentArm).toEqual({ metricsJson: Prisma.DbNull });
});

it("a reset is whole or not at all: everything, the marker and the cash included, is in one transaction", async () => {
  const db = fakeDb();
  await resetSimulation(db.prisma);
  expect(db.outside).toEqual([]);
  expect(db.committed).toEqual(expect.arrayContaining(["systemLog.create", "paperLabSessionRun.deleteMany", "paperPortfolio.updateMany"]));
  // Prisma's own limit is 5 seconds.
  expect(db.limits().timeout).toBeGreaterThanOrEqual(60_000);

  // The last step fails: nothing before it stays.
  const failing = fakeDb({ failOn: "paperPortfolio" });
  await expect(resetSimulation(failing.prisma)).rejects.toThrow("connection lost");
  expect([failing.committed, failing.outside]).toEqual([[], []]);
});
