import type { PrismaClient } from "@/generated/prisma/client";
import { buildCommentaryInput, loadCommentaryRawFacts, type CommentaryRawFacts } from "./commentary-input";
import type { CommentaryInput, ProviderAttempt } from "./provider";
import {
  generateCommentary,
  readDailyCallBudget,
  selectAiProvider,
  type AiProvider,
} from "./select-provider";

/**
 * CRON-ONLY entry point for Nhận định phiên (#31). Reaches the Claude provider,
 * so only `/api/cron/*` routes may import it (guard test enforces this).
 */

export type CommentaryRow = {
  sessionDate: Date;
  text: string;
  source: "ai" | "algorithm";
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  fallbackReason: string | null;
  inputJson: CommentaryInput;
};

export type CommentaryStore = {
  findSource(sessionDate: Date): Promise<"ai" | "algorithm" | null>;
  countAiCallsSince(since: Date): Promise<number>;
  recordAiCalls(sessionDate: Date, model: string, attempts: ProviderAttempt[]): Promise<void>;
  upsert(row: CommentaryRow): Promise<void>;
};

export type CommentaryRunResult =
  | { status: "skipped"; reason: string; sessionDate: string | null }
  | {
      status: "written";
      source: "ai" | "algorithm";
      sessionDate: string;
      fallbackReason: string | null;
      aiCalls: number;
    }
  | { status: "error"; error: string };

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Start of the current Vietnam calendar day, as a UTC instant. */
export function startOfVnDay(now: Date): Date {
  const vnDay = new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(new Date(`${vnDay}T00:00:00.000Z`).getTime() - VN_OFFSET_MS);
}

export function prismaCommentaryStore(prisma: PrismaClient): CommentaryStore {
  return {
    async findSource(sessionDate) {
      const row = await prisma.sessionCommentary.findUnique({
        where: { sessionDate },
        select: { source: true },
      });
      return row?.source ?? null;
    },
    countAiCallsSince(since) {
      return prisma.sessionCommentaryAiCall.count({ where: { calledAt: { gte: since } } });
    },
    async recordAiCalls(sessionDate, model, attempts) {
      if (attempts.length === 0) return;
      await prisma.sessionCommentaryAiCall.createMany({
        data: attempts.map((a) => ({ sessionDate, model, ...a })),
      });
    },
    async upsert(row) {
      const data = {
        text: row.text,
        source: row.source,
        generatedAt: new Date(),
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        fallbackReason: row.fallbackReason,
        inputJson: row.inputJson,
      };
      if (row.source === "ai") {
        await prisma.sessionCommentary.upsert({
          where: { sessionDate: row.sessionDate },
          create: { sessionDate: row.sessionDate, ...data },
          update: data,
        });
        return;
      }
      // Algorithm text never replaces an AI row, even if one was written by an
      // overlapping run after findSource() looked.
      const updated = await prisma.sessionCommentary.updateMany({
        where: { sessionDate: row.sessionDate, source: "algorithm" },
        data,
      });
      if (updated.count > 0) return;
      try {
        await prisma.sessionCommentary.create({ data: { sessionDate: row.sessionDate, ...data } });
      } catch (e) {
        if ((e as { code?: unknown }).code !== "P2002") throw e;
      }
    },
  };
}

export async function runSessionCommentary(deps: {
  store: CommentaryStore;
  loadFacts: () => Promise<CommentaryRawFacts>;
  ai: AiProvider | null;
  dailyBudget: number;
  now: Date;
  deadlineMs?: number;
}): Promise<CommentaryRunResult> {
  const built = buildCommentaryInput(await deps.loadFacts(), deps.now);
  if (!built.ok) {
    console.info("[commentary] skipped: invalid input, nothing written", {
      reason: built.reason,
      sessionDate: built.sessionDate,
    });
    return { status: "skipped", reason: built.reason, sessionDate: built.sessionDate };
  }
  const input = built.input;
  const sessionDate = new Date(`${input.sessionDate}T00:00:00.000Z`);

  const existing = await deps.store.findSource(sessionDate);
  if (existing === "ai") {
    return { status: "skipped", reason: "already_ai", sessionDate: input.sessionDate };
  }
  if (existing === "algorithm" && !deps.ai) {
    return { status: "skipped", reason: "already_algorithm", sessionDate: input.sessionDate };
  }

  let budgetRemaining = 0;
  if (deps.ai) {
    const used = await deps.store.countAiCallsSince(startOfVnDay(deps.now));
    budgetRemaining = Math.max(0, deps.dailyBudget - used);
    // An algorithm row already exists and no AI call is left: keep it as is.
    if (existing === "algorithm" && budgetRemaining === 0) {
      return { status: "skipped", reason: "budget_exhausted", sessionDate: input.sessionDate };
    }
  }

  const generated = await generateCommentary({
    input,
    ai: deps.ai,
    budgetRemaining,
    deadlineMs: deps.deadlineMs,
  });

  if (deps.ai && generated && generated.aiAttempts.length > 0) {
    try {
      await deps.store.recordAiCalls(sessionDate, deps.ai.model, generated.aiAttempts);
    } catch (e) {
      console.error("[commentary] failed to record AI call ledger", String(e));
    }
  }

  if (!generated) {
    return { status: "skipped", reason: "copy_guard_failed", sessionDate: input.sessionDate };
  }

  await deps.store.upsert({
    sessionDate,
    text: generated.text,
    source: generated.source,
    model: generated.model,
    inputTokens: generated.inputTokens,
    outputTokens: generated.outputTokens,
    fallbackReason: generated.fallbackReason,
    inputJson: input,
  });
  console.info("[commentary] written", {
    sessionDate: input.sessionDate,
    source: generated.source,
    fallbackReason: generated.fallbackReason,
    aiCalls: generated.aiAttempts.length,
  });
  return {
    status: "written",
    source: generated.source,
    sessionDate: input.sessionDate,
    fallbackReason: generated.fallbackReason,
    aiCalls: generated.aiAttempts.length,
  };
}

/**
 * Production wiring from env. Never throws: any failure becomes
 * `{ status: "error" }` so callers (daily-scan) are unaffected.
 */
export async function runSessionCommentaryFromEnv(
  prisma: PrismaClient,
  options: { deadlineMs?: number; now?: Date } = {}
): Promise<CommentaryRunResult> {
  try {
    return await runSessionCommentary({
      store: prismaCommentaryStore(prisma),
      loadFacts: () => loadCommentaryRawFacts(prisma),
      ai: selectAiProvider(),
      dailyBudget: readDailyCallBudget(),
      now: options.now ?? new Date(),
      deadlineMs: options.deadlineMs,
    });
  } catch (e) {
    console.error("[commentary] run failed", String(e));
    return { status: "error", error: String(e) };
  }
}
