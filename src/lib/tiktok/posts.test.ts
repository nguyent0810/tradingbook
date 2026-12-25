import { beforeEach, describe, expect, it, vi } from "vitest";
import { failReasonLabel } from "@/components/light/tiktok/labels";

const update = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@vercel/blob", () => ({ del: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { tikTokPost: { update } } }));
vi.mock("./account", () => ({ getAccess: vi.fn() }));

const { settlePost } = await import("./posts");

const row = (ageMinutes: number) => ({
  id: "p", userId: "u1", publishId: null, mediaUrl: "https://x/clip.mp4", title: "", privacyLevel: "SELF_ONLY",
  status: "INITIALIZING", failReason: null, createdAt: new Date(Date.now() - ageMinutes * 60_000),
});

beforeEach(() => {
  update.mockImplementation(async ({ data }) => ({ ...row(61), ...data }));
});

describe("a post TikTok never gave an id for", () => {
  it("is not called an internal error of TikTok's after an hour: it may be up", async () => {
    expect(await settlePost(row(61))).toMatchObject({ status: "FAILED", failReason: "unconfirmed" });
    const label = failReasonLabel("unconfirmed")!;
    expect(label).toMatch(/có thể đã/i);
    expect(label).toMatch(/kiểm tra trên TikTok/i);
    expect(label).not.toMatch(/thử lại/i);
  });

  it("is left as it is before that", async () => {
    expect(await settlePost(row(59))).toMatchObject({ status: "INITIALIZING", failReason: null });
  });
});
