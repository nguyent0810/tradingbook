import Anthropic from "@anthropic-ai/sdk";
import type {
  AnalysisProvider,
  CommentaryInput,
  GenerateOptions,
  ProviderAttempt,
  ProviderResult,
} from "./provider";

/**
 * SERVER-ONLY, CRON-ONLY. Only `run-session-commentary.ts` (called from
 * `/api/cron/*`) may import this file. A guard test fails if any page, layout,
 * component or non-cron route reaches it through its imports.
 */

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
export const DEFAULT_MAX_TOKENS = 800;
export const DEFAULT_TIMEOUT_MS = 60_000;
/** 1 call + at most 2 retries. */
export const MAX_ATTEMPTS = 3;
const RETRYABLE_STATUS = new Set([429, 500, 529]);
/** Do not start an attempt with less time than this before the deadline. */
const MIN_ATTEMPT_MS = 5_000;

export const COMMENTARY_SYSTEM_PROMPT = [
  "Bạn viết một đoạn nhận định ngắn bằng tiếng Việt về phiên giao dịch vừa đóng cửa của thị trường chứng khoán Việt Nam, chỉ dựa trên số liệu JSON được cung cấp.",
  "Yêu cầu:",
  "- Chỉ mô tả những gì số liệu cho thấy: diễn biến VN-Index, vị trí so với MA20/MA50, khối lượng so với trung bình, độ rộng thị trường, dòng tiền khối ngoại, mức Cổng 1. Không đưa số liệu nào không có trong JSON. Trường nào null thì bỏ qua.",
  "- Đây là mô tả, không phải lời khuyên. Không đưa tín hiệu mua/bán, không khuyến nghị, không dự báo giá, không dùng câu mệnh lệnh hay lời thúc giục. Không dùng các từ: hãy, nên, cần phải, khuyến nghị, khuyên, mua ngay, bán ngay, vào lệnh, đặt lệnh, chốt lời, cắt lỗ, buy, sell. Không viết các chữ MUA hoặc BÁN viết hoa.",
  "- Trường structure (nếu có) mô tả cấu trúc bên dưới chỉ số: tỷ lệ cổ phiếu nằm trên MA50/MA200 của chính nó, số mã lập đỉnh/đáy 52 tuần, số mã đóng cửa ở giá sàn (limitDown) và trong đó số mã sàn từ hai phiên liên tiếp (limitDownTwoPlus), và relative so sánh mức thay đổi bình quân của các cổ phiếu (equalWeightPct) với VN-Index (indexPct) qua số phiên sessions. regime là nhãn phân loại nội bộ: không chép nguyên nhãn tiếng Anh, chỉ diễn đạt bằng số liệu đi kèm.",
  "- 3 đến 5 câu, tối đa khoảng 120 từ, văn xuôi thuần, không tiêu đề, không gạch đầu dòng, không markdown.",
  "- Dùng dấu phẩy thập phân kiểu Việt Nam (ví dụ 1.250,35 điểm; 0,85%). Giá trị khối ngoại tính bằng tỷ đồng.",
].join("\n");

export type ClaudeProviderConfig = {
  apiKey: string;
  model: string;
  maxTokens: number;
  timeoutMs: number;
};

/** Minimal surface used here, so tests can pass a fake client. */
export type MessagesClient = {
  messages: {
    create(
      body: Anthropic.MessageCreateParamsNonStreaming,
      options?: { timeout?: number }
    ): Promise<Anthropic.Message>;
  };
};

export type ClaudeProviderDeps = {
  client?: MessagesClient;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** `process.env` or a plain object in tests. */
export type EnvVars = Readonly<Record<string, string | undefined>>;

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Reads config from env. `null` when `ANTHROPIC_API_KEY` is unset (AI off). */
export function readClaudeConfig(env: EnvVars = process.env): ClaudeProviderConfig | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    model: env.CLAUDE_MODEL?.trim() || DEFAULT_CLAUDE_MODEL,
    maxTokens: positiveInt(env.CLAUDE_MAX_TOKENS, DEFAULT_MAX_TOKENS),
    timeoutMs: positiveInt(env.CLAUDE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  };
}

export function buildUserMessage(input: CommentaryInput): string {
  return `Số liệu phiên (JSON):\n<data>\n${JSON.stringify(input)}\n</data>`;
}

function backoffMs(attemptIndex: number, err: Anthropic.APIError): number {
  const base = 1_000 * 2 ** attemptIndex; // 1s, 2s
  const retryAfter = Number(err.headers?.get?.("retry-after"));
  const fromHeader = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1_000 : 0;
  return Math.min(Math.max(base, fromHeader), 10_000);
}

/** Machine reason for an API error. Never includes the key or the request body. */
function errorReason(err: unknown): string {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (err instanceof Anthropic.APIConnectionError) return "connection_error";
  if (err instanceof Anthropic.AuthenticationError) return "auth_error_401";
  if (err instanceof Anthropic.PermissionDeniedError) return "permission_denied_403";
  if (err instanceof Anthropic.APIError) {
    // Out-of-credit comes back as a 400 whose message mentions the credit balance.
    const msg = `${err.apiMessage ?? ""} ${err.message ?? ""}`.toLowerCase();
    const type = (err as { type?: unknown }).type;
    if (err.status === 402 || type === "billing_error") return `credit_exhausted_${err.status ?? "unknown"}`;
    if (err.status === 400 && msg.includes("credit balance")) return "credit_exhausted_400";
    return `api_error_${err.status ?? "unknown"}`;
  }
  return "unexpected_error";
}

export class ClaudeProvider implements AnalysisProvider {
  readonly source = "ai" as const;
  private readonly client: MessagesClient;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(
    private readonly config: ClaudeProviderConfig,
    deps: ClaudeProviderDeps = {}
  ) {
    // The SDK's own retry also covers connection errors and other codes; the
    // issue wants retries only for 429/500/529, so it is off and handled below.
    this.client =
      deps.client ??
      new Anthropic({ apiKey: config.apiKey, maxRetries: 0, timeout: config.timeoutMs });
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = deps.now ?? Date.now;
  }

  get model(): string {
    return this.config.model;
  }

  async generate(input: CommentaryInput, options: GenerateOptions = {}): Promise<ProviderResult> {
    const maxAttempts = Math.min(MAX_ATTEMPTS, Math.max(0, options.maxAttempts ?? MAX_ATTEMPTS));
    const attempts: ProviderAttempt[] = [];
    if (maxAttempts === 0) return { ok: false, reason: "budget_exhausted", attempts };

    let lastReason = "no_attempt";
    for (let i = 0; i < maxAttempts; i++) {
      let timeout = this.config.timeoutMs;
      if (options.deadlineMs != null) {
        const left = options.deadlineMs - this.now();
        if (left < MIN_ATTEMPT_MS) return { ok: false, reason: attempts.length ? lastReason : "deadline", attempts };
        timeout = Math.min(timeout, left);
      }

      let message: Anthropic.Message;
      try {
        // Opus 5.5: no `thinking`, no budget_tokens, no temperature/top_p.
        message = await this.client.messages.create(
          {
            model: this.config.model,
            max_tokens: this.config.maxTokens,
            system: COMMENTARY_SYSTEM_PROMPT,
            messages: [{ role: "user", content: buildUserMessage(input) }],
          },
          { timeout }
        );
      } catch (err) {
        const reason = errorReason(err);
        const apiErr = err instanceof Anthropic.APIError ? err : null;
        const status = apiErr && typeof apiErr.status === "number" ? apiErr.status : null;
        attempts.push({
          outcome: reason,
          httpStatus: status,
          requestId: apiErr?.requestID ?? null,
          inputTokens: null,
          outputTokens: null,
        });
        console.warn("[commentary] claude call failed", {
          attempt: i + 1,
          reason,
          status,
          requestId: apiErr?.requestID ?? null,
          errorType: apiErr?.type ?? null,
        });
        lastReason = reason;
        const retryable =
          apiErr != null &&
          status != null &&
          RETRYABLE_STATUS.has(status) &&
          !(apiErr instanceof Anthropic.APIConnectionError);
        if (!retryable || i === maxAttempts - 1) {
          return { ok: false, reason, attempts };
        }
        await this.sleep(backoffMs(i, apiErr));
        continue;
      }

      const usage = {
        inputTokens: message.usage?.input_tokens ?? 0,
        outputTokens: message.usage?.output_tokens ?? 0,
      };
      const requestId = (message as { _request_id?: string | null })._request_id ?? null;
      console.info("[commentary] claude usage", {
        model: message.model,
        stopReason: message.stop_reason,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        requestId,
      });

      // Check stop_reason before reading content.
      if (message.stop_reason !== "end_turn") {
        const reason =
          message.stop_reason === "refusal"
            ? "refusal"
            : message.stop_reason === "max_tokens"
              ? "max_tokens"
              : `stop_reason_${message.stop_reason ?? "null"}`;
        attempts.push({ outcome: reason, httpStatus: 200, requestId, ...usage });
        return { ok: false, reason, attempts };
      }

      const text = message.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
      attempts.push({ outcome: "ok", httpStatus: 200, requestId, ...usage });
      if (!text) return { ok: false, reason: "empty_output", attempts };
      return { ok: true, text, model: message.model ?? this.config.model, usage, attempts };
    }
    return { ok: false, reason: lastReason, attempts };
  }
}
