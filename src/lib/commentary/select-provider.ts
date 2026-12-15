import { ClaudeProvider, readClaudeConfig, type EnvVars } from "./claude-provider";
import { checkCommentaryCopy } from "./copy-guard";
import type { AnalysisProvider, CommentaryInput, ProviderAttempt } from "./provider";
import { RuleBasedProvider } from "./rule-based-provider";

export const DEFAULT_DAILY_CALL_BUDGET = 5;

export type AiProvider = AnalysisProvider & { readonly model: string };

/** `CLAUDE_DAILY_CALL_BUDGET`: non-negative integer, default 5. 0 turns AI calls off. */
export function readDailyCallBudget(env: EnvVars = process.env): number {
  const raw = env.CLAUDE_DAILY_CALL_BUDGET?.trim();
  if (!raw) return DEFAULT_DAILY_CALL_BUDGET;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_DAILY_CALL_BUDGET;
}

/** AI provider when `ANTHROPIC_API_KEY` is set, else null (algorithm only). */
export function selectAiProvider(env: EnvVars = process.env): AiProvider | null {
  const config = readClaudeConfig(env);
  return config ? new ClaudeProvider(config) : null;
}

export type GeneratedCommentary = {
  text: string;
  source: "ai" | "algorithm";
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Why the AI text was not used; null when AI was used or never configured. */
  fallbackReason: string | null;
  /** HTTP attempts made against the AI provider (for the budget ledger). */
  aiAttempts: ProviderAttempt[];
};

/**
 * Try AI (when given and within budget), else the rule-based text. The AI text
 * must pass the same copy guard as everything else; a violation is discarded and
 * logged. Never throws for provider failures. Returns null only if even the
 * rule-based text fails the guard (a bug, logged by the caller).
 */
export async function generateCommentary(params: {
  input: CommentaryInput;
  ai: AiProvider | null;
  /** AI calls still allowed today. */
  budgetRemaining: number;
  deadlineMs?: number;
}): Promise<GeneratedCommentary | null> {
  const { input, ai } = params;
  let fallbackReason: string | null = null;
  let aiAttempts: ProviderAttempt[] = [];

  if (ai) {
    if (params.budgetRemaining <= 0) {
      fallbackReason = "budget_exhausted";
    } else {
      try {
        const res = await ai.generate(input, {
          maxAttempts: params.budgetRemaining,
          deadlineMs: params.deadlineMs,
        });
        aiAttempts = res.attempts;
        if (res.ok) {
          const check = checkCommentaryCopy(res.text);
          if (check.ok) {
            return {
              text: res.text.trim(),
              source: "ai",
              model: res.model ?? ai.model,
              inputTokens: res.usage?.inputTokens ?? null,
              outputTokens: res.usage?.outputTokens ?? null,
              fallbackReason: null,
              aiAttempts,
            };
          }
          fallbackReason = check.reason;
          console.warn("[commentary] AI text rejected by copy guard; using algorithm", {
            reason: check.reason,
            matches: check.matches,
          });
        } else {
          fallbackReason = res.reason;
        }
      } catch (e) {
        fallbackReason = "provider_threw";
        console.error("[commentary] AI provider threw; using algorithm", String(e));
      }
    }
    if (fallbackReason) {
      console.warn("[commentary] falling back to algorithm", { reason: fallbackReason });
    }
  }

  const rule = await new RuleBasedProvider().generate(input);
  if (!rule.ok) return null;
  const check = checkCommentaryCopy(rule.text);
  if (!check.ok) {
    console.error("[commentary] rule-based text failed copy guard", check);
    return null;
  }
  return {
    text: rule.text,
    source: "algorithm",
    model: null,
    inputTokens: null,
    outputTokens: null,
    fallbackReason,
    aiAttempts,
  };
}
