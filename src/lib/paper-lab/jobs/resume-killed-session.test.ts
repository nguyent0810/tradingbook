import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  START_CASH,
  freshPaperState,
  makeFakePaperPrisma,
  matches,
  type Row,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";
import type { AgentDecisionOutput } from "@/lib/paper-lab/types/agent-decision.schema";
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";

/**
 * A session killed part-way is run again by the next invocation. This pins what
 * that second run does for one agent: it decides on exactly the symbols the
 * first run did not get to, and every decision is executed exactly once.
 *
 * The rules themselves are not under test: the evaluator is replaced by "buy
 * 1,000 at 20", and the portfolio figures the validator reads are fixed.
 */
vi.mock("@/lib/paper-lab/dna/manager-state", () => ({ buildManagerStateSnapshot: async () => ({}) }));
vi.mock("@/lib/paper-lab/dna/market-memory-store", () => ({ loadMarketMemory: async () => null }));
vi.mock("@/lib/paper-lab/dna/rotation", () => ({ evaluateRotation: () => ({ kind: "none" }) }));
vi.mock("@/lib/paper-lab/dna/evaluate-manager", () => ({
  evaluateManager: ({ bundle }: { bundle: { symbol: string } }) => buy(bundle.symbol),
}));
vi.mock("@/lib/paper-lab/portfolio/portfolio-service", () => ({
  computePortfolioState: async () => ({ navVnd: 500_000_000, cashVnd: 100_000_000, investedVnd: 0, openPositionCount: 0 }),
  snapshotAllPortfolios: async () => undefined,
}));

import { runMockAgentsForSession } from "@/lib/paper-lab/agents/agent-runner";
import {
  executeAgentDecisions,
  hasBegunExecuting,
  MAX_DECISION_WRITE_FAILURES,
  mayExecute,
  readDecisionWriteGate,
  recordGivingUp,
  stopForUnwrittenDecisions,
  unwrittenDecisionsVerdict,
} from "@/lib/paper-lab/jobs/run-paper-lab-daily-job";

const SESSION = new Date("2026-12-21T00:00:00.000Z");
const SYMBOLS = ["AAA", "BBB", "CCC"];
const AGENT = { id: "agent-1", slug: "swing_trader", portfolio: { id: "pf-1" } };

function buy(symbol: string): AgentDecisionOutput {
  return {
    agent_id: "swing_trader",
    agent_version: "1.0.0",
    // One id per (agent, session, symbol), as the evaluator makes them.
    decision_id: `00000000-0000-4000-8000-0000000000${SYMBOLS.indexOf(symbol).toString().padStart(2, "0")}`,
    date: "2026-12-21",
    symbol,
    action: "BUY",
    entry_price: 20,
    stop_loss: 19,
    take_profit: 23,
    position_size_vnd: 20_000_000,
    quantity: 1000,
    risk_amount_vnd: 1_000_000,
    risk_reward_ratio: 3,
    confidence: 0.7,
    time_horizon: "SWING_20D",
    reasoning: "Resume test decision with enough text to pass validation.",
    invalidation_conditions: ["Daily close below 19.0 k VND"],
    supporting_signals: [],
    opposing_signals: [],
    market_regime_assumption: "PASS",
    metadata: { prompt_version: "test" },
  } as AgentDecisionOutput;
}

const bundles = SYMBOLS.map(
  (symbol) =>
    ({
      symbol,
      marketRegime: { regimeDimensions: null },
      agentMemoryRecall: null,
      portfolioState: { navVnd: 500_000_000 },
      liquidity: { tradable: true },
      price: { prevCloseKVnd: 19.8 },
    }) as unknown as MarketContextBundle
);
const bars = new Map(SYMBOLS.map((s) => [s, { low: 19.6, high: 20.4, close: 20 }]));
const closeMarks = new Map(SYMBOLS.map((s) => [s, 20]));

class Killed extends Error {}

/**
 * The paper tables of the engine's fake, plus the decision tables. `kill()`
 * arms it: the n-th write from then on, and every call after it, throws, the
 * way a function instance that is shut down stops mid-statement.
 */
function fakeDb() {
  const state = freshPaperState();
  const inputs = new Map<string, Row>();
  const outputs = new Map<string, Row>();
  const client = makeFakePaperPrisma(state) as unknown as Record<string, Record<string, (args: never) => Promise<unknown>>> & {
    $transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
  };

  let writesLeft = Number.POSITIVE_INFINITY;
  let dead = false;
  const alive = () => {
    if (dead) throw new Killed("the run was killed");
  };
  let failAt = -1;
  const write = () => {
    alive();
    if (failAt === 0) {
      failAt = -1;
      throw new Error("connection reset");
    }
    if (failAt > 0) failAt -= 1;
    writesLeft -= 1;
    if (writesLeft < 0) {
      dead = true;
      throw new Killed("the run was killed");
    }
  };

  const decisionRow = (id: string) => {
    const row = state.decisions.get(id)!;
    const order = state.orders.find((o) => o.decisionId === id) ?? null;
    return { ...row, id, output: outputs.has(id) ? { id: `out-${id}`, payload: outputs.get(id) } : null, order };
  };

  Object.assign(client.agentDecision!, {
    create: async ({ data }: { data: Row }) => {
      write();
      if (state.decisions.has(data.id as string)) throw new Error(`Unique constraint failed: agent_decisions.id ${data.id}`);
      state.decisions.set(data.id as string, { ...data, createdAt: new Date(state.decisions.size) });
      return { ...data };
    },
    findMany: async ({ where }: { where: Row }) => {
      alive();
      return [...state.decisions.keys()].map(decisionRow).filter((r) => matches(r, where));
    },
    deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
      write();
      for (const id of where.id.in) {
        state.decisions.delete(id);
        inputs.delete(id);
        outputs.delete(id);
      }
      return { count: where.id.in.length };
    },
  });
  client.agentDecisionInput = {
    create: async ({ data }: { data: Row }) => {
      write();
      inputs.set(data.decisionId as string, data.payload as Row);
      return data;
    },
  };
  client.agentDecisionOutput = {
    create: async ({ data }: { data: Row }) => {
      write();
      outputs.set(data.decisionId as string, data.payload as Row);
      return data;
    },
  };
  client.paperAgent = { findMany: async () => (alive(), [{ id: AGENT.id, slug: AGENT.slug }]) };
  client.agentError = { create: async () => (write(), {}) };
  client.paperOrder!.count = async ({ where }: { where: Row }) => (alive(), state.orders.filter((o) => matches(o, where)).length);

  // Every write of the paper tables goes through the same switch.
  for (const [table, methods] of [
    ["paperOrder", ["create"]],
    ["paperPosition", ["create", "update", "updateMany"]],
    ["paperPortfolio", ["update", "updateMany"]],
  ] as const) {
    for (const method of methods) {
      const real = client[table]![method]!.bind(client[table]);
      client[table]![method] = async (args: never) => (write(), real(args));
    }
  }

  // A transaction that throws takes the decision tables back with it too.
  const paperTransaction = client.$transaction.bind(client);
  client.$transaction = async (fn) => {
    const before = { inputs: new Map(inputs), outputs: new Map(outputs) };
    try {
      return await paperTransaction(fn);
    } catch (error) {
      for (const [map, saved] of [[inputs, before.inputs], [outputs, before.outputs]] as const) {
        map.clear();
        for (const [k, v] of saved) map.set(k, v);
      }
      throw error;
    }
  };

  return {
    prisma: client as unknown as PrismaClient,
    state,
    outputs,
    /** Dies on the write after the next `n`. */
    kill: (afterWrites: number) => {
      writesLeft = afterWrites;
    },
    /** The write after the next `n` fails, once; the database is fine before and after. */
    failOnce: (afterWrites: number) => {
      failAt = afterWrites;
    },
    /** A new invocation: the database is reachable again. */
    restart: () => {
      dead = false;
      writesLeft = Number.POSITIVE_INFINITY;
    },
  };
}

const decide = (prisma: PrismaClient) => runMockAgentsForSession(prisma, SESSION, bundles, [AGENT.slug]);
const execute = (prisma: PrismaClient) =>
  executeAgentDecisions(prisma, { agent: AGENT, sessionDate: SESSION, bundles, barMarks: bars, closeMarks });

/** One buy of 1,000 at 20, fees included, as the first fill recorded it. */
const costOfOne = (db: ReturnType<typeof fakeDb>) => (START_CASH - db.state.portfolios.get("pf-1")!.cashVnd) / BigInt(db.state.orders.length);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a session killed part-way and run again", () => {
  it("killed after the first decision: the second run decides on the rest, and every decision is executed once", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "true");
    const db = fakeDb();

    // A decision is three writes (decision, input, output). The run dies on the fifth:
    // AAA is whole, BBB has its decision and input rows and no output.
    db.kill(4);
    // In the fake the database stays unreachable instead of the process ending:
    // every write after the fifth fails too, and each is reported.
    const first = await decide(db.prisma);
    expect(first.decisionsCreated).toBe(1);
    expect(first.decisionsNotWritten.map((n) => n.symbol)).toEqual(["BBB", "CCC"]);
    // The half-written decision went with its transaction.
    expect([...db.state.decisions.values()].map((d) => d.symbol)).toEqual(["AAA"]);
    expect([...db.outputs.keys()]).toHaveLength(1);

    // Second invocation: the agent is not passed over because it "has decided".
    db.restart();
    const second = await decide(db.prisma);
    expect(second).toEqual({ decisionsCreated: 2, errors: [], decisionsNotWritten: [] });
    expect([...db.state.decisions.values()].map((d) => d.symbol).sort()).toEqual(SYMBOLS);
    expect(db.outputs.size).toBe(3);

    await execute(db.prisma);
    expect(db.state.orders.map((o) => [o.symbol, o.status])).toEqual([["AAA", "FILLED"], ["BBB", "FILLED"], ["CCC", "FILLED"]]);
    expect(db.state.positions.map((p) => [p.symbol, p.quantity])).toEqual([["AAA", 1000], ["BBB", 1000], ["CCC", 1000]]);
    const cashAfter = db.state.portfolios.get("pf-1")!.cashVnd;

    // A third run of the same session changes nothing.
    expect(await decide(db.prisma)).toEqual({ decisionsCreated: 0, errors: [], decisionsNotWritten: [] });
    await execute(db.prisma);
    expect(db.state.orders).toHaveLength(3);
    expect(db.state.positions).toHaveLength(3);
    expect(db.state.portfolios.get("pf-1")!.cashVnd).toBe(cashAfter);
  });

  it("killed while executing: the fill in progress leaves nothing behind, and the next run fills what is left once", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "true");
    const db = fakeDb();
    await decide(db.prisma);

    // AAA fills (cash debit, order, position: three writes; its decision's status is
    // not counted). The run dies inside BBB's fill, after its cash debit.
    db.kill(4);
    await expect(execute(db.prisma)).rejects.toThrow(Killed);
    expect(db.state.orders.map((o) => o.symbol)).toEqual(["AAA"]);
    expect(db.state.positions.map((p) => p.symbol)).toEqual(["AAA"]);
    const one = costOfOne(db);
    // BBB's debit was rolled back with its transaction.
    expect(db.state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH - one);

    db.restart();
    expect(await decide(db.prisma)).toEqual({ decisionsCreated: 0, errors: [], decisionsNotWritten: [] });
    await execute(db.prisma);
    expect(db.state.orders.map((o) => [o.symbol, o.status])).toEqual([["AAA", "FILLED"], ["BBB", "FILLED"], ["CCC", "FILLED"]]);
    expect(db.state.positions).toHaveLength(3);
    expect(db.state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH - one * BigInt(3));
    // One order per decision.
    expect(new Set(db.state.orders.map((o) => o.decisionId)).size).toBe(3);
  });

  it("one decision cannot be stored: the symbols after it are stored, NOTHING of the agent is executed, and the next run stores the rest and executes all of it once", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "true");
    const db = fakeDb();
    const gate = { failuresBefore: 0, lastTry: false };

    // AAA is three writes. BBB's first write fails; nothing is wrong after that.
    db.failOnce(3);
    const first = await decide(db.prisma);
    expect(first.decisionsCreated).toBe(2);
    expect(first.decisionsNotWritten).toEqual([{ agentSlug: AGENT.slug, symbol: "BBB", message: "connection reset" }]);
    expect(first.errors).toEqual([`${AGENT.slug}: decision on BBB not written: connection reset`]);
    // CCC, after the failure, is stored whole.
    expect([...db.state.decisions.values()].map((d) => d.symbol)).toEqual(["AAA", "CCC"]);
    expect(db.outputs.size).toBe(2);

    // The job's rule: with a decision missing, the agent executes nothing. Had AAA
    // and CCC been filled here, the next run would build the agent's view from a
    // portfolio that holds them, and BBB might not be in that view at all.
    expect(mayExecute(first, gate)).toBe(false);
    expect(db.state.orders).toHaveLength(0);
    expect(db.state.positions).toHaveLength(0);
    expect(db.state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
    expect(await hasBegunExecuting(db.prisma, "pf-1", SESSION)).toBe(false);

    // The resumed run: same portfolio, so the same view; BBB is decided now.
    const second = await decide(db.prisma);
    expect(second).toEqual({ decisionsCreated: 1, errors: [], decisionsNotWritten: [] });
    expect(mayExecute(second, gate)).toBe(true);
    await execute(db.prisma);
    expect(db.state.orders.map((o) => [o.symbol, o.status]).sort()).toEqual([["AAA", "FILLED"], ["BBB", "FILLED"], ["CCC", "FILLED"]]);
    expect(new Set(db.state.orders.map((o) => o.decisionId)).size).toBe(3);
    expect(db.state.positions).toHaveLength(3);

    // From here on the agent decides nothing more for the session.
    expect(await hasBegunExecuting(db.prisma, "pf-1", SESSION)).toBe(true);
  });

  it("the run that gives up executes what there is, because it completes the session", () => {
    const run = { decisionsNotWritten: [{ agentSlug: AGENT.slug, symbol: "BBB", message: "x" }] };
    expect(mayExecute(run, { lastTry: false })).toBe(false);
    expect(mayExecute(run, { lastTry: true })).toBe(true);
    expect(mayExecute({ decisionsNotWritten: [] }, { lastTry: false })).toBe(true);
  });

  it("failures to store a decision are counted on their own, on the session's ledger row", async () => {
    const row: { status: string; summaryJson: unknown } = { status: "STARTED", summaryJson: null };
    const prisma = { paperLabSessionRun: { findUnique: async () => row } } as unknown as PrismaClient;

    // A session started five times for other reasons has had no such failure.
    expect(await readDecisionWriteGate(prisma, SESSION)).toEqual({ failuresBefore: 0, lastTry: false, givenUp: [], claimAttempts: null });
    row.summaryJson = { decisionWriteFailures: 1, decisionsNotWritten: ["x: BBB"] };
    expect(await readDecisionWriteGate(prisma, SESSION)).toEqual({ failuresBefore: 1, lastTry: false, givenUp: [], claimAttempts: null });
    row.summaryJson = { decisionWriteFailures: 2 };
    expect(await readDecisionWriteGate(prisma, SESSION)).toEqual({ failuresBefore: 2, lastTry: true, givenUp: [], claimAttempts: null });
    // A completed session's summary is not that counter.
    row.status = "COMPLETED";
    expect(await readDecisionWriteGate(prisma, SESSION)).toEqual({ failuresBefore: 0, lastTry: false, givenUp: [], claimAttempts: null });

    expect(unwrittenDecisionsVerdict(1, 0)).toBe("none");
    expect(unwrittenDecisionsVerdict(1, 1)).toBe("resume");
    expect(unwrittenDecisionsVerdict(2, 4)).toBe("resume");
    expect(unwrittenDecisionsVerdict(MAX_DECISION_WRITE_FAILURES, 1)).toBe("give_up");
  });

  it("giving up is on the ledger row before anything is executed, so a run that dies in between does not lose it", async () => {
    // The session's row, as two failed runs left it.
    const row: { status: string; summaryJson: unknown } = { status: "STARTED", summaryJson: { decisionWriteFailures: 2 } };
    const ledger = {
      paperLabSessionRun: {
        findUnique: async () => row,
        updateMany: async (args: { data: { summaryJson: unknown } }) => {
          row.summaryJson = args.data.summaryJson;
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;
    const missing = [{ agentSlug: AGENT.slug, symbol: "BBB", message: "connection reset" }];

    // Third run: BBB cannot be stored again. This is the last try, so the agent
    // will execute what it has; the giving-up is recorded first.
    const third = await readDecisionWriteGate(ledger, SESSION);
    expect(third.lastTry).toBe(true);
    await recordGivingUp(ledger, SESSION, third, AGENT.slug, missing);
    expect(row.summaryJson).toEqual({ decisionWriteFailures: 2, gaveUp: true, decisionsNotWritten: [`${AGENT.slug}: BBB`] });
    // ... the agent executes, and the run dies before the session is closed out.

    // Fourth run: the agent has begun executing, so it decides nothing and this
    // run sees no decision fail. The list comes back from the row.
    const fourth = await readDecisionWriteGate(ledger, SESSION);
    expect(fourth).toEqual({ failuresBefore: 2, lastTry: true, givenUp: [`${AGENT.slug}: BBB`], claimAttempts: null });
    const errors: string[] = [];
    const end = await stopForUnwrittenDecisions(ledger, SESSION, [], fourth, errors);
    expect(end).toEqual({ decisionsNotWritten: [`${AGENT.slug}: BBB`], decisionWriteFailures: MAX_DECISION_WRITE_FAILURES });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^GAVE UP: 1 decision\(s\) could not be stored/);
  });

  it("an agent that decides again on the last try replaces its own entries; nothing is recorded before the last try", async () => {
    const writes: unknown[] = [];
    const ledger = {
      paperLabSessionRun: { updateMany: async (args: { data: { summaryJson: unknown } }) => (writes.push(args.data.summaryJson), { count: 1 }) },
    } as unknown as PrismaClient;

    // Not the last try: nothing is written, the session will simply be resumed.
    const early = { failuresBefore: 0, lastTry: false, givenUp: [] as string[], claimAttempts: 1 };
    await recordGivingUp(ledger, SESSION, early, AGENT.slug, [{ agentSlug: AGENT.slug, symbol: "BBB", message: "x" }]);
    expect(writes).toEqual([]);

    // Last try, resumed after a run that had given up on BBB and on another
    // agent's ZZZ but died before this agent executed: BBB is stored this time.
    const gate = { failuresBefore: 2, lastTry: true, givenUp: [`${AGENT.slug}: BBB`, "other_agent: ZZZ"], claimAttempts: 3 };
    await recordGivingUp(ledger, SESSION, gate, AGENT.slug, []);
    expect(gate.givenUp).toEqual(["other_agent: ZZZ"]);
    expect(writes).toEqual([{ decisionWriteFailures: 2, gaveUp: true, decisionsNotWritten: ["other_agent: ZZZ"] }]);

    // An agent with nothing missing and nothing recorded writes nothing.
    await recordGivingUp(ledger, SESSION, gate, "third_agent", []);
    expect(writes).toHaveLength(1);
  });

  it("a run that was taken over cannot overwrite what the run that took over recorded, and stops", async () => {
    // A ledger row that applies an update only when every condition matches.
    const row = { status: "STARTED", attempts: 3, summaryJson: { decisionWriteFailures: 2 } as unknown };
    const ledger = {
      paperLabSessionRun: {
        findUnique: async () => ({ ...row }),
        updateMany: async (args: { where: { status?: string; attempts?: number }; data: { summaryJson: unknown } }) => {
          if (args.where.status !== row.status) return { count: 0 };
          if (args.where.attempts !== undefined && args.where.attempts !== row.attempts) return { count: 0 };
          row.summaryJson = args.data.summaryJson;
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;

    // The slow run claimed the session at attempt 3 ...
    const slow = await readDecisionWriteGate(ledger, SESSION, 3);
    expect(slow.claimAttempts).toBe(3);
    // ... was taken over 15 minutes later (attempts 4), and the new run gave up on ZZZ.
    row.attempts = 4;
    const fresh = await readDecisionWriteGate(ledger, SESSION, 4);
    await recordGivingUp(ledger, SESSION, fresh, "other_agent", [{ agentSlug: "other_agent", symbol: "ZZZ", message: "x" }]);
    const recorded = { decisionWriteFailures: 2, gaveUp: true, decisionsNotWritten: ["other_agent: ZZZ"] };
    expect(row.summaryJson).toEqual(recorded);

    // The slow run is still going. Its write is refused, it throws, and the row is untouched.
    await expect(
      recordGivingUp(ledger, SESSION, slow, AGENT.slug, [{ agentSlug: AGENT.slug, symbol: "BBB", message: "x" }])
    ).rejects.toThrow(/no longer this run's/);
    expect(row.summaryJson).toEqual(recorded);
    // The same holds for the "wait and resume" write of a run that is not on its last try.
    const waiting = { failuresBefore: 0, lastTry: false, givenUp: [] as string[], claimAttempts: 3 };
    await expect(
      stopForUnwrittenDecisions(ledger, SESSION, [{ agentSlug: AGENT.slug, symbol: "BBB", message: "x" }], waiting, [])
    ).rejects.toThrow(/no longer this run's/);
    expect(row.summaryJson).toEqual(recorded);
  });

  it("the proof of ownership is the claim's own value, not what the row says when the gate is read", async () => {
    // Run A claimed at attempt 1 and was slow to reach the gate; run B took the
    // session over in between, so the row now says 2.
    const row = { status: "STARTED", attempts: 2, summaryJson: null as unknown };
    const ledger = { paperLabSessionRun: { findUnique: async () => ({ ...row }) } } as unknown as PrismaClient;

    // Reading the row's value here would hand A the number 2, B's proof, and
    // A's writes would pass. With its own claim's value, A is stopped at once.
    await expect(readDecisionWriteGate(ledger, SESSION, 1)).rejects.toThrow(/no longer this run's \(claimed at attempt 1, now at 2\)/);
    // B, with the value its own claim wrote, goes on.
    expect((await readDecisionWriteGate(ledger, SESSION, 2)).claimAttempts).toBe(2);
    // A caller that passes no claim is not conditional on anything.
    expect((await readDecisionWriteGate(ledger, SESSION)).claimAttempts).toBeNull();
  });

  it("a decision an older run left without its output is decided again, not kept as 'decided'", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "true");
    const db = fakeDb();
    // What the writes left behind before they were one transaction: the row, no output.
    db.state.decisions.set(buy("AAA").decision_id, { id: buy("AAA").decision_id, agentId: AGENT.id, sessionDate: SESSION, symbol: "AAA", createdAt: new Date(0) });

    expect(await decide(db.prisma)).toEqual({ decisionsCreated: 3, errors: [], decisionsNotWritten: [] });
    expect(db.outputs.size).toBe(3);
    await execute(db.prisma);
    expect(db.state.orders.filter((o) => o.status === "FILLED")).toHaveLength(3);
  });
});
