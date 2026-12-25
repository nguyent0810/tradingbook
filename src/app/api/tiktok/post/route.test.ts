import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
const deleted = vi.hoisted(() => vi.fn());
const getAccess = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@vercel/blob", () => ({ del: deleted }));
vi.mock("@/lib/prisma", () => ({ prisma: { tikTokPost: db } }));
vi.mock("@/lib/api-keys", () => ({ requestUserId: async () => "u1" }));
vi.mock("@/lib/tiktok/account", () => ({ getAccess }));

const { POST } = await import("./route");

const BLOB = "https://abc.public.blob.vercel-storage.com/tiktok/u1/clip-x9.mp4";
const post = (blobUrl = BLOB) =>
  POST(
    new Request("http://localhost/api/tiktok/post", {
      method: "POST",
      body: JSON.stringify({
        blobUrl, title: "", privacyLevel: "SELF_ONLY", allowComment: false, allowDuet: false, allowStitch: false,
        disclose: false, yourBrand: false, brandedContent: false, consent: true,
      }),
    })
  );

/** TikTok's answers; `init` is what it says to the post itself. */
function tiktok(init: () => Promise<Response>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url);
    if (url.includes("creator_info")) {
      return Response.json({ data: { privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 60 }, error: { code: "ok" } });
    }
    return init();
  });
  return calls;
}
const accepted = async () => Response.json({ data: { publish_id: "pub-1" }, error: { code: "ok" } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TIKTOK_MEDIA_BLOB_ORIGIN", "");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  getAccess.mockResolvedValue({ ok: true, accessToken: "t", config: { siteUrl: "https://app.example" } });
  db.create.mockResolvedValue({ id: "post-1" });
  db.update.mockResolvedValue({});
});

describe("POST /api/tiktok/post", () => {
  it("TikTok accepted and the first save failed: it is saved on another try", async () => {
    tiktok(accepted);
    db.update.mockRejectedValueOnce(new Error("connection lost"));
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "post-1" });
    expect(db.update).toHaveBeenLastCalledWith({
      where: { id: "post-1" },
      data: { publishId: "pub-1", status: "PROCESSING_DOWNLOAD" },
    });
    expect(deleted).not.toHaveBeenCalled();
  });

  it("TikTok accepted and nothing can be saved: still told as accepted, and the publish id is in the log", async () => {
    tiktok(accepted);
    db.update.mockRejectedValue(new Error("connection lost"));
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "post-1" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("pub-1");
  });

  it("the attempt could not be recorded: TikTok is not asked and the file is removed", async () => {
    const calls = tiktok(accepted);
    db.create.mockRejectedValue(new Error("connection lost"));
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    expect(calls.some((u) => u.includes("video/init"))).toBe(false);
    expect(deleted).toHaveBeenCalledWith(BLOB);
  });

  it("no usable TikTok access: the uploaded file does not stay behind", async () => {
    getAccess.mockResolvedValue({ ok: false, reason: "reconnect_required" });
    expect((await post()).status).toBe(409);
    expect(deleted).toHaveBeenCalledWith(BLOB);
    // Someone else's file is never removed on this user's word.
    deleted.mockClear();
    await post(BLOB.replace("/u1/", "/u2/"));
    expect(deleted).not.toHaveBeenCalled();
  });

  it("says so when TikTok may have accepted the post, and not when it refused", async () => {
    tiktok(async () => {
      throw new TypeError("fetch failed");
    });
    const lost = await post();
    expect(lost.status).toBe(502);
    expect(await lost.json()).toEqual({ error: "tiktok_unreachable", outcome: "unknown", id: "post-1" });
    expect(deleted).not.toHaveBeenCalled();

    tiktok(async () => Response.json({ error: { code: "spam_risk_too_many_posts" } }, { status: 403 }));
    const refused = await post();
    expect(await refused.json()).toEqual({ error: "spam_risk_too_many_posts" });
    expect(deleted).toHaveBeenCalledWith(BLOB);
  });
});
