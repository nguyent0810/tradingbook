import type { PrismaClient } from "@/generated/prisma/client";
import type { PaperAgentAction } from "@/generated/prisma/client";
import type { AgentDecisionOutput } from "@/lib/paper-lab/types/agent-decision.schema";
import { AgentDecisionOutputSchema } from "@/lib/paper-lab/types/agent-decision.schema";
import { getMockAgent, MOCK_AGENTS } from "@/lib/paper-lab/agents/mock-rule-agents";
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";
import { createHash } from "node:crypto";
import { PAPER_INITIAL_CAPITAL_VND } from "@/lib/paper-lab/constants";
import { isDnaEngineEnabled } from "@/lib/paper-lab/dna/dna-engine-flag";
import { getManagerDna } from "@/lib/paper-lab/dna/manager-configs";
import { buildManagerStateSnapshot } from "@/lib/paper-lab/dna/manager-state";
import { evaluateManager } from "@/lib/paper-lab/dna/evaluate-manager";
import { evaluateRotation } from "@/lib/paper-lab/dna/rotation";
import { loadMarketMemory } from "@/lib/paper-lab/dna/market-memory-store";

function hashInput(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function toPrismaAction(action: AgentDecisionOutput["action"]): PaperAgentAction {
  return action as PaperAgentAction;
}

/**
 * One decision is three rows: the decision, what it was shown (input) and what
 * it said (output). They are written in ONE transaction. Written apart, a run
 * killed between them left a decision with no output: it counted as "this agent
 * has decided" and could never be executed, because execution reads the output.
 */
export async function persistAgentDecisions(
  prisma: PrismaClient,
  params: {
    agentDbId: string;
    agentVersion: string;
    sessionDate: Date;
    decisions: AgentDecisionOutput[];
    inputBundle?: MarketContextBundle;
    experimentRunId?: string;
    regimeSnapshotSessionDate?: Date | null;
    memorySnapshot?: object | null;
    promptVersionId?: string | null;
  }
): Promise<string[]> {
  const ids: string[] = [];

  for (const raw of params.decisions) {
    const parsed = AgentDecisionOutputSchema.safeParse(raw);
    const validationStatus = parsed.success ? "VALID" : "INVALID";
    const validationErrors = parsed.success ? undefined : parsed.error.flatten();

    const decisionId = await prisma.$transaction(async (tx) => {
    const decision = await tx.agentDecision.create({
      data: {
        id: raw.decision_id,
        agentId: params.agentDbId,
        agentVersion: params.agentVersion,
        sessionDate: params.sessionDate,
        symbol: raw.symbol,
        action: toPrismaAction(raw.action),
        confidence: raw.confidence,
        validationStatus: parsed.success ? validationStatus : "INVALID",
        validationErrors: validationErrors ?? undefined,
        inputHash: params.inputBundle ? hashInput(params.inputBundle) : null,
        experimentRunId: params.experimentRunId,
        reasoningSummary: raw.reasoning.slice(0, 500),
        regimeSnapshotSessionDate: params.regimeSnapshotSessionDate ?? null,
        memorySnapshotJson: params.memorySnapshot ?? undefined,
        promptVersionId: params.promptVersionId ?? null,
      },
    });

    if (params.inputBundle) {
      await tx.agentDecisionInput.create({
        data: { decisionId: decision.id, payload: params.inputBundle as object },
      });
    }

    await tx.agentDecisionOutput.create({
      data: { decisionId: decision.id, payload: raw as object },
    });

    return decision.id;
    });

    ids.push(decisionId);
  }

  return ids;
}

/**
 * The symbols this agent already has a COMPLETE decision for on the session.
 *
 * A session that was killed part-way is run again. The agent then decides only
 * on the symbols it has not decided yet. (It used to be skipped whole as soon
 * as one decision of the session existed, so a run killed after the first
 * decision lost all the others and the session was still marked completed.)
 *
 * A decision with no output row is what a killed run left before the three
 * rows were one transaction. It was never executed (execution needs the
 * output), so it is removed here and the symbol is decided again.
 */
export type UnwrittenDecision = { agentSlug: string; symbol: string; message: string };

export type AgentRunResult = {
  decisionsCreated: number;
  errors: string[];
  /**
   * Decisions that were made and could not be stored. One failed write does not
   * stop the symbols after it. The session they belong to is not finished: the
   * caller must leave it to be resumed (a resumed session decides again on
   * exactly the symbols with no stored decision).
   */
  decisionsNotWritten: UnwrittenDecision[];
};

/** Records one decision that could not be stored, and goes on. */
async function noteUnwritten(
  prisma: PrismaClient,
  agent: { id: string; slug: string },
  symbol: string,
  jobName: string,
  error: unknown,
  out: { errors: string[]; decisionsNotWritten: UnwrittenDecision[] }
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  out.decisionsNotWritten.push({ agentSlug: agent.slug, symbol, message });
  out.errors.push(`${agent.slug}: decision on ${symbol} not written: ${message}`);
  // Best effort: the database may be the thing that is failing.
  await prisma.agentError
    .create({ data: { agentId: agent.id, jobName, message: `decision on ${symbol} not written: ${message}` } })
    .catch(() => undefined);
}

export async function decidedSymbols(
  prisma: PrismaClient,
  agentId: string,
  sessionDate: Date
): Promise<Set<string>> {
  const rows = await prisma.agentDecision.findMany({
    where: { agentId, sessionDate },
    select: { id: true, symbol: true, output: { select: { id: true } }, order: { select: { id: true } } },
  });
  const unfinished = rows.filter((r) => r.output == null && r.order == null);
  if (unfinished.length > 0) {
    await prisma.agentDecision.deleteMany({ where: { id: { in: unfinished.map((r) => r.id) } } });
  }
  const gone = new Set(unfinished.map((r) => r.id));
  return new Set(rows.filter((r) => !gone.has(r.id)).map((r) => r.symbol));
}

export async function runMockAgentsForSession(
  prisma: PrismaClient,
  sessionDate: Date,
  bundles: MarketContextBundle[],
  agentSlugs?: string[]
): Promise<AgentRunResult> {
  // Phase 2: when the DNA engine flag is ON, decision generation is produced by
  // the deterministic Fund Manager evaluator instead of the legacy predicates.
  // When OFF (default), the legacy path below runs completely unchanged.
  if (isDnaEngineEnabled()) {
    return runDnaManagersForSession(prisma, sessionDate, bundles, agentSlugs);
  }

  const agents = await prisma.paperAgent.findMany({
    where: {
      active: true,
      slug: { not: "cio" },
      ...(agentSlugs?.length ? { slug: { in: agentSlugs } } : {}),
    },
  });

  let decisionsCreated = 0;
  const errors: string[] = [];
  const decisionsNotWritten: UnwrittenDecision[] = [];

  for (const agent of agents) {
    const decided = await decidedSymbols(prisma, agent.id, sessionDate);
    if (bundles.length > 0 && bundles.every((b) => decided.has(b.symbol))) continue;
    if (bundles.length === 0 && decided.size > 0) continue;

    const runner = getMockAgent(agent.slug);
    if (!runner) {
      errors.push(`No runner for ${agent.slug}`);
      continue;
    }

    try {
      const sessionKey = sessionDate.toISOString().slice(0, 10);
      const decisions = await runner.run({ bundles, sessionDate: sessionKey });
      for (const bundle of bundles) {
        if (decided.has(bundle.symbol)) continue;
        const symbolDecisions = decisions.filter((d) => d.symbol === bundle.symbol);
        if (symbolDecisions.length === 0) continue;
        try {
          const ids = await persistAgentDecisions(prisma, {
            agentDbId: agent.id,
            agentVersion: "1.0.0",
            sessionDate,
            decisions: symbolDecisions,
            inputBundle: bundle,
            regimeSnapshotSessionDate: bundle.marketRegime.regimeDimensions
              ? sessionDate
              : null,
            memorySnapshot: bundle.agentMemoryRecall ?? null,
          });
          decisionsCreated += ids.length;
        } catch (err) {
          await noteUnwritten(prisma, agent, bundle.symbol, "run-mock-agents", err, { errors, decisionsNotWritten });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${agent.slug}: ${msg}`);
      await prisma.agentError.create({
        data: {
          agentId: agent.id,
          jobName: "run-mock-agents",
          message: msg,
        },
      });
    }
  }

  return { decisionsCreated, errors, decisionsNotWritten };
}

/**
 * Phase 2 — DNA evaluator path (used only when PAPER_LAB_DNA_ENGINE=true).
 * Mirrors the legacy runner's persistence/dedupe structure; decisions come from
 * the deterministic `evaluateManager` instead of the mock predicates.
 */
export async function runDnaManagersForSession(
  prisma: PrismaClient,
  sessionDate: Date,
  bundles: MarketContextBundle[],
  agentSlugs?: string[]
): Promise<AgentRunResult> {
  const agents = await prisma.paperAgent.findMany({
    where: {
      active: true,
      slug: { not: "cio" },
      ...(agentSlugs?.length ? { slug: { in: agentSlugs } } : {}),
    },
  });

  let decisionsCreated = 0;
  const errors: string[] = [];
  const decisionsNotWritten: UnwrittenDecision[] = [];
  const sessionKey = sessionDate.toISOString().slice(0, 10);
  // Market memory dated <= S-1 (loaded once; same for all managers). No lookahead.
  const memory = (await loadMarketMemory(prisma, sessionDate)) ?? undefined;

  for (const agent of agents) {
    const dna = getManagerDna(agent.slug);
    if (!dna) {
      errors.push(`No DNA for ${agent.slug}`);
      continue;
    }

    // Resumed session: only what this agent has not decided yet. The portfolio
    // is what it was when the first run decided (decisions are executed after
    // all of an agent's decisions are written), so the same rules give the
    // decisions the first run would have gone on to write.
    const decided = await decidedSymbols(prisma, agent.id, sessionDate);
    if (bundles.every((b) => decided.has(b.symbol))) continue;

    try {
      const navFallback = bundles[0]?.portfolioState.navVnd ?? PAPER_INITIAL_CAPITAL_VND;
      const state = await buildManagerStateSnapshot(prisma, agent.id, sessionDate, navFallback);

      // Rotation pass first: if the manager is capacity/cash-blocked on a strong
      // candidate, it may reduce/exit its weakest holding to fund it. The laggard
      // decision is queued before the candidate BUY so it executes first.
      const rotated = new Set<string>();
      const toPersist: { bundle: MarketContextBundle; decision: ReturnType<typeof evaluateManager> }[] = [];

      if (dna.rotation.enabled) {
        const plan = evaluateRotation({ dna, state, sessionDate: sessionKey, bundles, rotationsToday: 0 });
        if (plan.kind === "rotate") {
          for (const item of plan.items) {
            toPersist.push({ bundle: item.bundle, decision: item.decision });
            rotated.add(item.symbol);
          }
        } else if (plan.kind === "blocked") {
          const b = bundles.find((x) => x.symbol === plan.candidateSymbol);
          if (b) {
            const base = evaluateManager({ bundle: b, dna, state, sessionDate: sessionKey, memory });
            toPersist.push({ bundle: b, decision: { ...base, action: "HOLD", reason_codes: [plan.reason] } });
            rotated.add(plan.candidateSymbol);
          }
        }
      }

      for (const bundle of bundles) {
        if (rotated.has(bundle.symbol)) continue;
        toPersist.push({ bundle, decision: evaluateManager({ bundle, dna, state, sessionDate: sessionKey, memory }) });
      }

      for (const { bundle, decision } of toPersist) {
        if (decided.has(bundle.symbol)) continue;
        try {
          const ids = await persistAgentDecisions(prisma, {
            agentDbId: agent.id,
            agentVersion: dna.versioning.dnaVersion,
            sessionDate,
            decisions: [decision],
            inputBundle: bundle,
            regimeSnapshotSessionDate: bundle.marketRegime.regimeDimensions ? sessionDate : null,
            memorySnapshot: bundle.agentMemoryRecall ?? null,
          });
          decisionsCreated += ids.length;
        } catch (err) {
          // The symbols after this one are still written.
          await noteUnwritten(prisma, agent, bundle.symbol, "run-dna-managers", err, { errors, decisionsNotWritten });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${agent.slug}: ${msg}`);
      await prisma.agentError.create({
        data: { agentId: agent.id, jobName: "run-dna-managers", message: msg },
      });
    }
  }

  return { decisionsCreated, errors, decisionsNotWritten };
}

export { MOCK_AGENTS };
