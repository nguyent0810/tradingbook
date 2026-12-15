/**
 * Nhận định phiên (#31): the provider seam.
 *
 * A provider turns a sanitized, numbers-only `CommentaryInput` into one short
 * descriptive paragraph. Two implementations:
 *  - `RuleBasedProvider` (default, deterministic, never fails on valid input);
 *  - `ClaudeProvider` (optional; only built by the cron path when
 *    `ANTHROPIC_API_KEY` is set). Pages and public routes must never import it.
 *
 * Content rule (ADR 0003, audit F08): text describes, never urges. Every text,
 * AI or not, passes `BANNED_IMPERATIVE_PATTERNS` before it is stored, and the UI
 * always labels it "Chưa kiểm chứng" (ADR 0001).
 */

export type Gate1LevelValue = "PASS" | "WARNING" | "FAIL";

/** Sanitized numeric input. No free text: the only strings are an ISO date and an enum. */
export type CommentaryInput = {
  /** YYYY-MM-DD, the VNINDEX session the commentary describes. */
  sessionDate: string;
  vnindex: {
    close: number;
    prevClose: number | null;
    changePct: number | null;
    ma20: number | null;
    ma50: number | null;
    /** (close / MA − 1) × 100. */
    closeVsMa20Pct: number | null;
    closeVsMa50Pct: number | null;
    volRatioMa20: number | null;
  };
  gate1: { level: Gate1LevelValue | null };
  /** Net foreign value in billions of VND (tỷ đồng). */
  foreign: {
    net1dBn: number | null;
    net5dBn: number | null;
    net10dBn: number | null;
    coveragePct: number | null;
  };
  /** Advance/decline over stocks with a bar on both this and the previous session. */
  breadth: {
    advancers: number;
    decliners: number;
    unchanged: number;
    total: number;
    pctAdvancing: number;
  } | null;
};

export type ProviderUsage = { inputTokens: number; outputTokens: number };

/** One HTTP attempt, for the daily budget ledger. */
export type ProviderAttempt = {
  outcome: string;
  httpStatus: number | null;
  requestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
};

export type ProviderResult =
  | {
      ok: true;
      text: string;
      model: string | null;
      usage: ProviderUsage | null;
      attempts: ProviderAttempt[];
    }
  | {
      ok: false;
      /** Short machine reason, stored as `fallbackReason` (never contains the key). */
      reason: string;
      attempts: ProviderAttempt[];
    };

export type GenerateOptions = {
  /** Most HTTP attempts this call may make (daily budget remaining, capped at 3). */
  maxAttempts?: number;
  /** Absolute epoch-ms after which no new attempt starts (host function time limit). */
  deadlineMs?: number;
};

export interface AnalysisProvider {
  readonly source: "ai" | "algorithm";
  generate(input: CommentaryInput, options?: GenerateOptions): Promise<ProviderResult>;
}
