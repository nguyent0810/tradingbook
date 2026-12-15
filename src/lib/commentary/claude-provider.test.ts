import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ClaudeProvider,
  DEFAULT_CLAUDE_MODEL,
  readClaudeConfig,
  type ClaudeProviderConfig,
  type MessagesClient,
} from "./claude-provider";
import { INPUT } from "./test-fixtures";

const SECRET = "sk-ant-test-SECRET-should-never-be-logged";

const CONFIG: ClaudeProviderConfig = {
  apiKey: SECRET,
  model: "claude-opus-5-5",
  maxTokens: 800,
  timeoutMs: 60_000,
};

function message(over: Partial<Anthropic.Message> = {}): Anthropic.Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: "VN-Index tăng nhẹ.", citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 321, output_tokens: 87 },
    ...over,
  } as Anthropic.Message;
}

function apiError(status: number, msg = "boom", headers: Record<string, string> = {}) {
  return Anthropic.APIError.generate(
    status,
    { type: "error", error: { type: "api_error", message: msg } },
    msg,
    new Headers({ "request-id": `req_${status}`, ...headers })
  );
}

function fakeClient(...results: Array<Anthropic.Message | Error>) {
  const create = vi.fn(async () => {
    const next = results.shift();
    if (!next) throw new Error("no more fake results");
    if (next instanceof Error) throw next;
    return next;
  });
  return { client: { messages: { create } } as unknown as MessagesClient, create };
}

const noSleep = vi.fn(async () => {});

function allLogged(spies: Array<{ mock: { calls: unknown[][] } }>): string {
  return spies.flatMap((s) => s.mock.calls.map((c) => JSON.stringify(c))).join("\n");
}

afterEach(() => {
  vi.restoreAllMocks();
  noSleep.mockClear();
});

describe("readClaudeConfig", () => {
  it("is null without ANTHROPIC_API_KEY (AI off)", () => {
    expect(readClaudeConfig({})).toBeNull();
    expect(readClaudeConfig({ ANTHROPIC_API_KEY: "  " })).toBeNull();
  });

  it("reads model, max tokens and timeout from env with defaults", () => {
    expect(readClaudeConfig({ ANTHROPIC_API_KEY: "k" })).toEqual({
      apiKey: "k",
      model: DEFAULT_CLAUDE_MODEL,
      maxTokens: 800,
      timeoutMs: 60_000,
    });
    expect(
      readClaudeConfig({
        ANTHROPIC_API_KEY: "k",
        CLAUDE_MODEL: "claude-haiku-5-5",
        CLAUDE_MAX_TOKENS: "400",
        CLAUDE_TIMEOUT_MS: "30000",
      })
    ).toMatchObject({ model: "claude-haiku-5-5", maxTokens: 400, timeoutMs: 30_000 });
  });
});

describe("ClaudeProvider", () => {
  it("returns the text and logs usage on success", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { client, create } = fakeClient(message());
    const res = await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT);
    expect(res).toMatchObject({
      ok: true,
      text: "VN-Index tăng nhẹ.",
      model: "claude-opus-5-5",
      usage: { inputTokens: 321, outputTokens: 87 },
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(info.mock.calls.some((c) => String(c[0]).includes("claude usage"))).toBe(true);
    expect(JSON.stringify(info.mock.calls)).toContain("321");
  });

  it("sends only model, max_tokens, system and messages (no thinking/temperature/top_p)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client, create } = fakeClient(message());
    await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT);
    const [body, opts] = create.mock.calls[0] as unknown as [Record<string, unknown>, { timeout: number }];
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "system"]);
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.max_tokens).toBe(800);
    expect(opts.timeout).toBe(60_000);
    const content = (body.messages as Array<{ content: string }>)[0]!.content;
    expect(content).toContain(JSON.stringify(INPUT));
  });

  it.each([
    ["refusal", "refusal"],
    ["max_tokens", "max_tokens"],
  ] as const)("falls back on stop_reason %s without reading content", async (stop, reason) => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client } = fakeClient(message({ stop_reason: stop }));
    const res = await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT);
    expect(res).toMatchObject({ ok: false, reason });
    expect(res.attempts).toHaveLength(1);
  });

  it.each([
    ["401 invalid key", apiError(401, "invalid x-api-key"), "auth_error_401"],
    ["403", apiError(403, "forbidden"), "permission_denied_403"],
    [
      "400 out of credit",
      apiError(400, "Your credit balance is too low to access the Anthropic API."),
      "credit_exhausted_400",
    ],
    ["timeout", new Anthropic.APIConnectionTimeoutError(), "timeout"],
  ])("does not retry %s; logs reason without the key", async (_label, err, reason) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, create } = fakeClient(err);
    const res = await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT);
    expect(res).toMatchObject({ ok: false, reason });
    expect(create).toHaveBeenCalledTimes(1);
    expect(noSleep).not.toHaveBeenCalled();
    const logged = allLogged([warn, info, error]);
    expect(logged).toContain(reason);
    expect(logged).not.toContain(SECRET);
  });

  it("retries 429/500/529 at most twice with backoff", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { client, create } = fakeClient(apiError(429), apiError(529), apiError(500));
    const res = await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT);
    expect(res).toMatchObject({ ok: false, reason: "api_error_500" });
    expect(create).toHaveBeenCalledTimes(3);
    expect(noSleep.mock.calls.map((c) => (c as unknown as [number])[0])).toEqual([1_000, 2_000]);
    expect(res.attempts.map((a) => a.httpStatus)).toEqual([429, 529, 500]);
    expect(res.attempts[0]!.requestId).toBe("req_429");
  });

  it("recovers when a retry succeeds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client, create } = fakeClient(apiError(529), message());
    const res = await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT);
    expect(res.ok).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    expect(res.attempts.map((a) => a.outcome)).toEqual(["api_error_529", "ok"]);
  });

  it("never makes more attempts than the budget allows", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { client, create } = fakeClient(apiError(429), apiError(429), apiError(429));
    const res = await new ClaudeProvider(CONFIG, { client, sleep: noSleep }).generate(INPUT, {
      maxAttempts: 1,
    });
    expect(res.ok).toBe(false);
    expect(create).toHaveBeenCalledTimes(1);

    const zero = fakeClient(message());
    const none = await new ClaudeProvider(CONFIG, { client: zero.client }).generate(INPUT, {
      maxAttempts: 0,
    });
    expect(none).toMatchObject({ ok: false, reason: "budget_exhausted" });
    expect(zero.create).not.toHaveBeenCalled();
  });

  it("does not start an attempt past the deadline", async () => {
    const { client, create } = fakeClient(message());
    const res = await new ClaudeProvider(CONFIG, { client, now: () => 1_000_000 }).generate(INPUT, {
      deadlineMs: 1_002_000,
    });
    expect(res).toMatchObject({ ok: false, reason: "deadline" });
    expect(create).not.toHaveBeenCalled();
  });

  it("builds the SDK client with maxRetries 0 and a millisecond timeout", () => {
    const provider = new ClaudeProvider(CONFIG);
    const client = (provider as unknown as { client: Anthropic }).client;
    expect(client).toBeInstanceOf(Anthropic);
    expect(client.maxRetries).toBe(0);
    expect(client.timeout).toBe(60_000);
  });
});
