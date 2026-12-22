import { describe, expect, it, vi } from "vitest";
import {
  BAR_IMPORT_DEFAULT_REF,
  BAR_IMPORT_DEFAULT_REPO,
  dispatchBarImport,
  readBarImportDispatchConfig,
} from "./dispatch-bar-import";

const TOKEN = "ghp_test-SECRET-should-never-appear-in-errors";
const CONFIG = { token: TOKEN, repo: "owner/name", ref: "main" };

describe("readBarImportDispatchConfig", () => {
  it("refuses when the token is missing or blank", () => {
    expect(readBarImportDispatchConfig({}).ok).toBe(false);
    expect(readBarImportDispatchConfig({ GITHUB_DISPATCH_TOKEN: "   " }).ok).toBe(false);
  });

  it("defaults repo and ref, and trims the token", () => {
    const r = readBarImportDispatchConfig({ GITHUB_DISPATCH_TOKEN: ` ${TOKEN} ` });
    expect(r).toEqual({
      ok: true,
      config: { token: TOKEN, repo: BAR_IMPORT_DEFAULT_REPO, ref: BAR_IMPORT_DEFAULT_REF },
    });
  });

  it("accepts overrides and rejects a malformed repo slug", () => {
    const ok = readBarImportDispatchConfig({
      GITHUB_DISPATCH_TOKEN: TOKEN,
      GITHUB_DISPATCH_REPO: "someone/fork",
      GITHUB_DISPATCH_REF: "release",
    });
    expect(ok).toEqual({ ok: true, config: { token: TOKEN, repo: "someone/fork", ref: "release" } });

    const bad = readBarImportDispatchConfig({
      GITHUB_DISPATCH_TOKEN: TOKEN,
      GITHUB_DISPATCH_REPO: "https://github.com/owner/name",
    });
    expect(bad.ok).toBe(false);
  });
});

describe("dispatchBarImport", () => {
  it("POSTs the ref to the workflow dispatch endpoint with the bearer token", async () => {
    const fetchImpl = vi.fn(async () => ({ status: 204, text: async () => "" }));
    const result = await dispatchBarImport(CONFIG, fetchImpl);

    expect(result).toEqual({ ok: true, status: 204 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(url).toBe(
      "https://api.github.com/repos/owner/name/actions/workflows/production-bar-import.yml/dispatches"
    );
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(init.body)).toEqual({ ref: "main" });
  });

  it("reports GitHub's status and message without leaking the token", async () => {
    const fetchImpl = vi.fn(async () => ({
      status: 403,
      text: async () => '{"message":"Resource not accessible by personal access token"}',
    }));
    const result = await dispatchBarImport(CONFIG, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(403);
    expect(result.error).toContain("HTTP 403");
    expect(result.error).toContain("Resource not accessible");
    expect(result.error).not.toContain(TOKEN);
  });

  it("turns a thrown network error into a result, without the token", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error(`connect failed for Bearer ${TOKEN}`);
    });
    const result = await dispatchBarImport(CONFIG, fetchImpl);

    expect(result).toEqual({ ok: false, status: null, error: "GitHub request failed (Error)." });
  });
});
