import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { ClaudeProvider, type MessagesClient } from "./claude-provider";
import type { ProviderAttempt } from "./provider";
import {
  runSessionCommentary,
  runSessionCommentaryFromEnv,
  startOfVnDay,
  type CommentaryRow,
  type CommentaryStore,
} from "./run-session-commentary";
import { readDailyCallBudget, selectAiProvider } from "./select-provider";
import { NOW, rawFacts } from "./test-fixtures";

class MemoryStore implements CommentaryStore {
  rows = new Map<string, CommentaryRow>();
  calls: Array<{ at: Date; attempt: ProviderAttempt }> = [];
  constructor(private readonly clock: () => Date) {}
  async findSource(d: Date) {
    return this.rows.get(d.toISOString())?.source ?? null;
  }
  async countAiCallsSince(since: Date) {
    return this.calls.filter((c) => c.at >= since).length;
  }
  async recordAiCalls(_d: Date, _m: string, attempts: ProviderAttempt[]) {
    for (const attempt of attempts) this.calls.push({ at: this.clock(), attempt });
  }
  async upsert(row: CommentaryRow) {
    this.rows.set(row.sessionDate.toISOString(), row);
  }
  only(): CommentaryRow {
    expect(this.rows.size).toBe(1);
    return [...this.rows.values()][0]!;
  }
}

function aiMessage(text: string): Anthropic.Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text, citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 400, output_tokens: 90 },
  } as Anthropic.Message;
}

/** Real ClaudeProvider over a mocked SDK client. */
function claudeWith(impl: () => Promise<Anthropic.Message>) {
  const create = vi.fn(impl);
  const provider = new ClaudeProvider(
    { apiKey: "sk-test", model: "claude-opus-5-5", maxTokens: 800, timeoutMs: 60_000 },
    { client: { messages: { create } } as unknown as MessagesClient, sleep: async () => {} }
  );
  return { provider, create };
}

const GOOD_AI_TEXT =
  "VN-Index tăng 0,83% lên 1.250,35 điểm, cao hơn MA20 nhưng còn dưới MA50. Khối lượng cao hơn trung bình 20 phiên. Độ rộng nghiêng về phía tăng.";

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore(() => NOW);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const run = (ai: ClaudeProvider | null, over: { budget?: number; facts?: ReturnType<typeof rawFacts> } = {}) =>
  runSessionCommentary({
    store,
    loadFacts: async () => over.facts ?? rawFacts(),
    ai,
    dailyBudget: over.budget ?? 5,
    now: NOW,
  });

describe("selectAiProvider / budget env", () => {
  it("no key → no AI provider", () => {
    expect(selectAiProvider({})).toBeNull();
  });
  it("key → ClaudeProvider with CLAUDE_MODEL", () => {
    const p = selectAiProvider({ ANTHROPIC_API_KEY: "k", CLAUDE_MODEL: "claude-sonnet-5-5" });
    expect(p).toBeInstanceOf(ClaudeProvider);
    expect(p!.model).toBe("claude-sonnet-5-5");
  });
  it("CLAUDE_DAILY_CALL_BUDGET defaults to 5", () => {
    expect(readDailyCallBudget({})).toBe(5);
    expect(readDailyCallBudget({ CLAUDE_DAILY_CALL_BUDGET: "2" })).toBe(2);
    expect(readDailyCallBudget({ CLAUDE_DAILY_CALL_BUDGET: "0" })).toBe(0);
    expect(readDailyCallBudget({ CLAUDE_DAILY_CALL_BUDGET: "abc" })).toBe(5);
  });
  it("startOfVnDay is 17:00 UTC of the previous day", () => {
    expect(startOfVnDay(NOW).toISOString()).toBe("2026-12-13T17:00:00.000Z");
  });
});

describe("runSessionCommentary (acceptance criteria #31)", () => {
  it("no key: writes an algorithm commentary", async () => {
    const r = await run(null);
    expect(r).toMatchObject({ status: "written", source: "algorithm", fallbackReason: null });
    const row = store.only();
    expect(row.source).toBe("algorithm");
    expect(row.text).toContain("VN-Index đóng cửa 1.250,35 điểm");
    expect(row.inputJson.sessionDate).toBe("2026-12-14");
  });

  it("valid key: writes an AI commentary with usage and logs usage", async () => {
    const { provider, create } = claudeWith(async () => aiMessage(GOOD_AI_TEXT));
    const r = await run(provider);
    expect(r).toMatchObject({ status: "written", source: "ai", aiCalls: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(store.only()).toMatchObject({
      source: "ai",
      text: GOOD_AI_TEXT,
      model: "claude-opus-5-5",
      inputTokens: 400,
      outputTokens: 90,
      fallbackReason: null,
    });
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).toContain("claude usage");
  });

  it.each([
    ["wrong key", () => Anthropic.APIError.generate(401, undefined, "invalid x-api-key", new Headers()), "auth_error_401"],
    [
      "out of credit",
      () => Anthropic.APIError.generate(400, undefined, "Your credit balance is too low", new Headers()),
      "credit_exhausted_400",
    ],
    ["timeout", () => new Anthropic.APIConnectionTimeoutError(), "timeout"],
  ])("%s: falls back to algorithm, logs the reason, no crash", async (_l, makeErr, reason) => {
    const { provider } = claudeWith(async () => {
      throw makeErr();
    });
    const r = await run(provider);
    expect(r).toMatchObject({ status: "written", source: "algorithm", fallbackReason: reason });
    expect(store.only()).toMatchObject({ source: "algorithm", fallbackReason: reason });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).toContain(reason);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("sk-test");
  });

  it("two runs on the same day call the API once", async () => {
    const { provider, create } = claudeWith(async () => aiMessage(GOOD_AI_TEXT));
    await run(provider);
    const second = await run(provider);
    expect(second).toMatchObject({ status: "skipped", reason: "already_ai" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("over the daily budget: no API call, algorithm commentary", async () => {
    for (let i = 0; i < 5; i++) {
      store.calls.push({
        at: NOW,
        attempt: { outcome: "ok", httpStatus: 200, requestId: null, inputTokens: 1, outputTokens: 1 },
      });
    }
    const { provider, create } = claudeWith(async () => aiMessage(GOOD_AI_TEXT));
    const r = await run(provider, { budget: 5 });
    expect(create).not.toHaveBeenCalled();
    expect(r).toMatchObject({ status: "written", source: "algorithm", fallbackReason: "budget_exhausted" });

    // A later run that day, with the algorithm row already there, changes nothing.
    const again = await run(provider, { budget: 5 });
    expect(again).toMatchObject({ status: "skipped", reason: "budget_exhausted" });
    expect(create).not.toHaveBeenCalled();
  });

  it("calls from a previous Vietnam day do not count against today's budget", async () => {
    store.calls.push({
      at: new Date("2026-12-13T16:59:00.000Z"),
      attempt: { outcome: "ok", httpStatus: 200, requestId: null, inputTokens: 1, outputTokens: 1 },
    });
    const { provider, create } = claudeWith(async () => aiMessage(GOOD_AI_TEXT));
    await run(provider, { budget: 1 });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("retries are charged to the budget (one ledger row per HTTP attempt)", async () => {
    let n = 0;
    const { provider, create } = claudeWith(async () => {
      n++;
      if (n === 1) throw Anthropic.APIError.generate(529, undefined, "overloaded", new Headers());
      return aiMessage(GOOD_AI_TEXT);
    });
    const r = await run(provider, { budget: 5 });
    expect(r).toMatchObject({ source: "ai", aiCalls: 2 });
    expect(create).toHaveBeenCalledTimes(2);
    expect(store.calls).toHaveLength(2);
  });

  it("AI output with an imperative sentence is discarded for the algorithm", async () => {
    const { provider } = claudeWith(async () =>
      aiMessage("VN-Index tăng 0,83%. Nhà đầu tư nên mua thêm cổ phiếu ngân hàng.")
    );
    const r = await run(provider);
    expect(r).toMatchObject({ status: "written", source: "algorithm", fallbackReason: "banned_imperative" });
    expect(store.only().text).not.toContain("nên mua");
  });

  it("upgrades an existing algorithm row to AI when the key becomes available", async () => {
    await run(null);
    const { provider, create } = claudeWith(async () => aiMessage(GOOD_AI_TEXT));
    const r = await run(provider);
    expect(r).toMatchObject({ status: "written", source: "ai" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(store.only().source).toBe("ai");
  });

  it("an algorithm row is not rewritten when no key is configured", async () => {
    await run(null);
    const r = await run(null);
    expect(r).toMatchObject({ status: "skipped", reason: "already_algorithm" });
  });

  it.each([
    ["stale data", rawFacts({ sessionDate: new Date("2026-12-04T00:00:00.000Z") }), "stale_data"],
    ["zero price", rawFacts({ indexClose: 0 }), "invalid_close"],
    ["missing session", rawFacts({ sessionDate: null }), "no_session"],
  ])("invalid input (%s): no API call and nothing written or overwritten", async (_l, facts, reason) => {
    const prior: CommentaryRow = {
      sessionDate: new Date("2026-12-04T00:00:00.000Z"),
      text: "bản cũ",
      source: "ai",
      model: "claude-opus-5-5",
      inputTokens: 1,
      outputTokens: 1,
      fallbackReason: null,
      inputJson: {} as CommentaryRow["inputJson"],
    };
    await store.upsert(prior);
    const { provider, create } = claudeWith(async () => aiMessage(GOOD_AI_TEXT));
    const r = await run(provider, { facts });
    expect(r).toMatchObject({ status: "skipped", reason });
    expect(create).not.toHaveBeenCalled();
    expect(store.only()).toEqual(prior);
  });
});

describe("runSessionCommentaryFromEnv", () => {
  it("never throws: a broken database becomes status error", async () => {
    const broken = {
      indexDailyBar: {
        findMany: async () => {
          throw new Error("db down");
        },
      },
    } as unknown as PrismaClient;
    await expect(runSessionCommentaryFromEnv(broken, { now: NOW })).resolves.toMatchObject({
      status: "error",
    });
  });
});
