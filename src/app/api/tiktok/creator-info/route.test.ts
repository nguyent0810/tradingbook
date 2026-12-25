import { expect, it, vi } from "vitest";
import { keyWasAccepted } from "../../../../../cli/args.mjs";

const getAccess = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-keys", () => ({ requestUserId: async () => "u1" }));
vi.mock("@/lib/tiktok/account", () => ({ getAccess }));
const { GET } = await import("./route");

it("a token refresh that failed is an answer with a code, so the CLI keeps the key", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  getAccess.mockRejectedValue(new DOMException("timed out", "TimeoutError"));
  const res = await GET(new Request("http://localhost/api/tiktok/creator-info"));
  const { error: code } = await res.json();
  expect({ status: res.status, code }).toEqual({ status: 502, code: "tiktok_unreachable" });
  expect(keyWasAccepted({ status: res.status, code })).toBe(true);
});
