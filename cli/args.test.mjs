import { describe, expect, it } from "vitest";
import { consentLine, creatorConflicts, parsePost, safeName, UsageError, videoType } from "./args.mjs";

describe("tradelog post arguments", () => {
  it("has no default privacy level", () => {
    expect(() => parsePost(["a.mp4"])).toThrow(UsageError);
  });

  it("leaves every interaction off unless asked for", () => {
    const { draft, yes, wait } = parsePost(["a.mp4", "--privacy", "self_only"]);
    expect(draft).toEqual({
      title: "",
      privacyLevel: "SELF_ONLY",
      allowComment: false,
      allowDuet: false,
      allowStitch: false,
      disclose: false,
      yourBrand: false,
      brandedContent: false,
    });
    expect(yes).toBe(false);
    expect(wait).toBe(true);
  });

  it("turns disclosure on when either brand flag is given", () => {
    const { draft } = parsePost(["a.mp4", "--privacy", "PUBLIC_TO_EVERYONE", "--branded-content"]);
    expect(draft.disclose).toBe(true);
    expect(consentLine(draft)).toContain("Branded Content Policy");
  });

  it("refuses branded content that is private", () => {
    expect(() => parsePost(["a.mp4", "--privacy", "SELF_ONLY", "--branded-content"])).toThrow(UsageError);
  });

  it("rejects unknown privacy levels, unknown flags and extra files", () => {
    expect(() => parsePost(["a.mp4", "--privacy", "EVERYONE"])).toThrow(UsageError);
    expect(() => parsePost(["a.mp4", "--privacy", "SELF_ONLY", "--public"])).toThrow(UsageError);
    expect(() => parsePost(["a.mp4", "b.mp4", "--privacy", "SELF_ONLY"])).toThrow(UsageError);
  });

  it("flags settings the TikTok account does not allow", () => {
    const { draft } = parsePost(["a.mp4", "--privacy", "PUBLIC_TO_EVERYONE", "--duet"]);
    const conflicts = creatorConflicts(draft, {
      privacyLevelOptions: ["SELF_ONLY"],
      commentDisabled: false,
      duetDisabled: true,
      stitchDisabled: true,
    });
    expect(conflicts).toHaveLength(2);
  });
});

describe("tradelog file helpers", () => {
  it("accepts only the video types the server accepts", () => {
    expect(videoType("clip.MP4")).toBe("video/mp4");
    expect(videoType("clip.mov")).toBe("video/quicktime");
    expect(videoType("clip.avi")).toBeNull();
    expect(videoType("clip")).toBeNull();
  });

  it("makes a storage-safe name", () => {
    expect(safeName("video của tôi (1).mp4")).toBe("video-c-a-t-i-1-.mp4");
    expect(safeName("???")).toBe("video");
  });
});
