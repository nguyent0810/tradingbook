import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/api-keys", () => ({ requestUserId: async () => "u1" }));
const { POST } = await import("./route");

beforeEach(() => vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_abc123_secret"));

const ask = (pathname: string) =>
  POST(
    new Request("https://app.example/api/tiktok/upload", {
      method: "POST",
      body: JSON.stringify({ type: "blob.generate-client-token", payload: { pathname, multipart: false, clientPayload: null } }),
    })
  );

it("gives no upload token for a path the post would refuse afterwards", async () => {
  expect((await ask("tiktok/u1/clip.mp4")).status).toBe(200);
  for (const path of ["tiktok/u1/clip..mp4", "tiktok/u1/../u2/clip.mp4"]) {
    const res = await ask(path);
    expect(res.status, path).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_media" });
  }
  expect(await (await ask("tiktok/u2/clip.mp4")).json()).toEqual({ error: "forbidden_path" });
});
