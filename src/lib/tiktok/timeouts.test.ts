/** TikTok not answering must end in an error of ours, in time to still save what it did answer. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const row = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
const tx = vi.hoisted(() => ({ options: null as { timeout: number; maxWait: number } | null, lockWaitMs: 0 }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => {
  const tikTokAccount = {
    findUnique: async () => row.current,
    update: async ({ data }: { data: object }) => void (row.current = { ...row.current, ...data }),
  };
  const client = { tikTokAccount, $queryRaw: async () => void vi.setSystemTime(Date.now() + tx.lockWaitMs) };
  return {
    prisma: {
      ...client,
      $transaction: async (fn: (t: unknown) => unknown, options: { timeout: number; maxWait: number }) => {
        tx.options = options;
        return fn(client);
      },
    },
  };
});

const { getAccess } = await import("./account");
const { refreshTokens } = await import("./oauth");
const { initDirectPost, TikTokApiError } = await import("./api");
const { encryptToken, decryptToken } = await import("./token-crypto");

/** How long the fetch was given, in ms, as asked of AbortSignal.timeout. */
let limits: number[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T03:00:00Z"));
  vi.stubEnv("TIKTOK_CLIENT_KEY", "ck");
  vi.stubEnv("TIKTOK_CLIENT_SECRET", "cs");
  vi.stubEnv("TIKTOK_TOKEN_ENC_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.example");
  tx.lockWaitMs = 0;
  limits = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push(ms);
    return AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
  });
  // A TikTok that never answers: only the signal ends the request.
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (!init.signal) throw new Error("would hang for ever");
    init.signal.throwIfAborted();
  });
  row.current = {
    accessTokenEnc: encryptToken("old"), refreshTokenEnc: encryptToken("refresh-1"),
    accessExpiresAt: new Date(Date.now() - 1000), refreshExpiresAt: new Date(Date.now() + 86_400_000),
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const config = { clientKey: "ck", clientSecret: "cs", siteUrl: "https://app.example", redirectUri: "https://app.example/cb" };

describe("TikTok requests have a time limit", () => {
  it("a post that timed out is not reported as refused", async () => {
    const error = await initDirectPost("t", {
      title: "", privacyLevel: "SELF_ONLY", disableComment: true, disableDuet: true, disableStitch: true,
      brandOrganic: false, brandedContent: false, videoUrl: "https://app.example/v.mp4",
    }).catch((e) => e);
    expect(error.name).toBe("TimeoutError");
    expect(error).not.toBeInstanceOf(TikTokApiError);
  });

  it("a refresh ends well before its transaction does", async () => {
    await expect(refreshTokens(config, "r")).rejects.toThrow("timed out");
    await expect(getAccess("u1")).rejects.toThrow("timed out");
    expect(Math.max(...limits)).toBeLessThanOrEqual(tx.options!.timeout / 2);
  });

  it("with too little of the transaction left to save the new token, TikTok is not asked for one", async () => {
    // TikTok would answer at once here, and the old refresh token would be dead.
    const asked = vi.fn(async () =>
      Response.json({ access_token: "a2", refresh_token: "refresh-2", open_id: "o", expires_in: 86400, refresh_expires_in: 1e6 })
    );
    vi.stubGlobal("fetch", asked);
    tx.lockWaitMs = 15_000;
    await expect(getAccess("u1")).rejects.toThrow(/lock/);
    expect(asked).not.toHaveBeenCalled();
    expect(decryptToken(row.current!.refreshTokenEnc as string)).toBe("refresh-1");

    tx.lockWaitMs = 0;
    expect(await getAccess("u1")).toMatchObject({ ok: true, accessToken: "a2" });
    expect(decryptToken(row.current!.refreshTokenEnc as string)).toBe("refresh-2");
  });
});
