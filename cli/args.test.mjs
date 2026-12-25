import { describe, expect, it } from "vitest";
import { safeName as webSafeName } from "../src/lib/tiktok/post-rules.ts";
import { consentLine, creatorConflicts, keyWasAccepted, parsePost, postMayHaveGoneThrough, safeName, UsageError, videoType } from "./args.mjs";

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

  it("never makes a name the server refuses, and the web form makes the same one", () => {
    expect(safeName("My clip...final..mp4")).toBe("My-clip.final.mp4");
    for (const name of ["My clip...final..mp4", "..", "../../x.mp4", "video của tôi (1).mp4", "???", "a.mp4"]) {
      expect(safeName(name), name).not.toContain("..");
      expect(webSafeName(name), name).toBe(safeName(name));
    }
  });

  it("a key is good when the server knew it, whatever it then said about TikTok", () => {
    expect(keyWasAccepted({ status: 409, code: "not_connected" })).toBe(true);
    expect(keyWasAccepted({ status: 409, code: "reconnect_required" })).toBe(true);
    expect(keyWasAccepted({ status: 502, code: "tiktok_unreachable" })).toBe(true);
    expect(keyWasAccepted({ status: 401, code: "unauthorized" })).toBe(false);
    // Not an answer of TradeLog's: a gateway page, or no answer at all.
    expect(keyWasAccepted({ status: 502, code: null })).toBe(false);
    expect(keyWasAccepted({ status: 0, code: null })).toBe(false);
  });

  it("a post is only a failure when TradeLog itself says it was not made", () => {
    expect(postMayHaveGoneThrough({ status: 502, code: "spam_risk", outcome: "not_posted" })).toBe(false);
    expect(postMayHaveGoneThrough({ status: 422, code: "invalid_post", outcome: null })).toBe(false);
    expect(postMayHaveGoneThrough({ status: 502, code: "tiktok_unreachable", outcome: "unknown" })).toBe(true);
    // A gateway's own JSON error, whatever is in it.
    expect(postMayHaveGoneThrough({ status: 504, code: "FUNCTION_INVOCATION_TIMEOUT", outcome: null })).toBe(true);
    expect(postMayHaveGoneThrough({ status: 0, code: null, outcome: null })).toBe(true);
  });
});
