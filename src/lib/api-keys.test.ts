import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/session", () => ({ getSession: async () => ({ userId: "cookie-user" }) }));

import { API_KEY_PREFIX, bearerApiKey, generateApiKey, hashApiKey, requestUserId } from "./api-keys";

function withAuth(value?: string): Request {
  return new Request("https://example.test/api", { headers: value ? { authorization: value } : {} });
}

describe("api keys", () => {
  it("generates distinct keys and stores only a hash and a short prefix", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.key).not.toBe(b.key);
    expect(a.key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(a.key.length).toBeGreaterThan(40);
    expect(a.keyHash).toBe(hashApiKey(a.key));
    expect(a.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.keyHash).not.toContain(a.key);
    expect(a.key.startsWith(a.prefix)).toBe(true);
    expect(a.prefix.length).toBeLessThan(12);
  });

  it("reads a bearer key from the Authorization header", () => {
    expect(bearerApiKey(withAuth("Bearer tlk_abc"))).toBe("tlk_abc");
    expect(bearerApiKey(withAuth("bearer   tlk_abc"))).toBe("tlk_abc");
  });

  it("ignores missing, malformed and foreign credentials", () => {
    expect(bearerApiKey(withAuth())).toBeNull();
    expect(bearerApiKey(withAuth("tlk_abc"))).toBeNull();
    expect(bearerApiKey(withAuth("Basic dGxrXw=="))).toBeNull();
    expect(bearerApiKey(withAuth("Bearer someone-elses-token"))).toBeNull();
    expect(bearerApiKey(withAuth("Bearer tlk_abc extra"))).toBeNull();
  });

  it("uses the cookie session only when no Authorization header is sent", async () => {
    expect(await requestUserId(withAuth())).toBe("cookie-user");
    expect(await requestUserId(withAuth("Bearer invalid"))).toBeNull();
    expect(await requestUserId(withAuth("Basic dGxrXw=="))).toBeNull();
  });
});
