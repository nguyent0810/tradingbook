import { describe, expect, it } from "vitest";
import { buildAuthorizeUrl, parseTokenResponse, TikTokOAuthError } from "./oauth";
import { decryptToken, encryptToken } from "./token-crypto";
import { blobPublicOrigin, publicMediaUrl } from "./media";
import {
  EMPTY_DRAFT,
  consentPolicies,
  disclosureLabel,
  isPrivacyOptionDisabled,
  validateDraft,
  validateVideo,
  type CreatorLimits,
  type PostDraft,
} from "./post-rules";

const config = {
  clientKey: "ck",
  clientSecret: "cs",
  siteUrl: "https://app.example",
  redirectUri: "https://app.example/api/tiktok/callback",
};

describe("oauth", () => {
  it("builds the v2 authorize URL with comma-separated scopes", () => {
    const url = new URL(buildAuthorizeUrl(config, "st4te"));
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(url.searchParams.get("client_key")).toBe("ck");
    expect(url.searchParams.get("scope")).toBe("user.info.basic,video.publish");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    expect(url.searchParams.get("state")).toBe("st4te");
  });

  it("parses a token response using the returned lifetimes", () => {
    const t = parseTokenResponse({
      access_token: "a",
      refresh_token: "r",
      open_id: "o",
      scope: "user.info.basic,video.publish",
      expires_in: 86400,
      refresh_expires_in: 31536000,
    });
    expect(t).toMatchObject({ accessToken: "a", refreshToken: "r", openId: "o", expiresIn: 86400 });
  });

  it("surfaces TikTok's error body and rejects incomplete responses", () => {
    expect(() => parseTokenResponse({ error: "invalid_grant", error_description: "expired" })).toThrow(
      TikTokOAuthError
    );
    expect(() => parseTokenResponse({ access_token: "a" })).toThrow(/missing fields/);
  });
});

describe("token crypto", () => {
  it("round-trips and never stores the plaintext", () => {
    const stored = encryptToken("act.secret-token", "k1");
    expect(stored).not.toContain("secret-token");
    expect(decryptToken(stored, "k1")).toBe("act.secret-token");
  });

  it("uses a fresh IV each time and rejects the wrong key or a tampered value", () => {
    const a = encryptToken("same", "k1");
    expect(encryptToken("same", "k1")).not.toBe(a);
    expect(() => decryptToken(a, "k2")).toThrow();
    const parts = a.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptToken(parts.join("."), "k1")).toThrow();
    expect(() => decryptToken("garbage", "k1")).toThrow();
  });
});

describe("media URL", () => {
  const blob = "https://abc123.public.blob.vercel-storage.com/tiktok/user1/clip-x9.mp4";

  it("derives the store origin from the token, or takes the explicit override", () => {
    expect(blobPublicOrigin({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_AbC123_secret" })).toBe(
      "https://abc123.public.blob.vercel-storage.com"
    );
    expect(blobPublicOrigin({ TIKTOK_MEDIA_BLOB_ORIGIN: "https://x.example/" })).toBe("https://x.example");
    expect(blobPublicOrigin({})).toBeNull();
  });

  it("maps the user's own blob to the verified site path", () => {
    expect(publicMediaUrl(blob, "user1", "https://app.example")).toBe(
      "https://app.example/tiktok-media/user1/clip-x9.mp4"
    );
  });

  it("refuses other users' files, other hosts and non-https URLs", () => {
    expect(publicMediaUrl(blob, "user2", "https://app.example")).toBeNull();
    expect(publicMediaUrl("https://evil.example/tiktok/user1/a.mp4", "user1", "https://app.example")).toBeNull();
    expect(publicMediaUrl(blob.replace("https:", "http:"), "user1", "https://app.example")).toBeNull();
    expect(
      publicMediaUrl(
        "https://abc123.public.blob.vercel-storage.com/other/user1/a.mp4",
        "user1",
        "https://app.example"
      )
    ).toBeNull();
    expect(publicMediaUrl("not a url", "user1", "https://app.example")).toBeNull();
  });
});

describe("post rules", () => {
  const limits: CreatorLimits = {
    privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
    commentDisabled: false,
    duetDisabled: true,
    stitchDisabled: false,
    maxVideoPostDurationSec: 180,
  };
  const ok: PostDraft = { ...EMPTY_DRAFT, privacyLevel: "PUBLIC_TO_EVERYONE", consent: true };

  it("starts with nothing chosen: no privacy, no interactions, no disclosure", () => {
    expect(EMPTY_DRAFT.privacyLevel).toBe("");
    expect([EMPTY_DRAFT.allowComment, EMPTY_DRAFT.allowDuet, EMPTY_DRAFT.allowStitch, EMPTY_DRAFT.disclose]).toEqual(
      [false, false, false, false]
    );
    expect(validateDraft(EMPTY_DRAFT, limits)).toContain("Hãy chọn ai được xem video.");
  });

  it("accepts a complete draft and requires consent", () => {
    expect(validateDraft(ok, limits)).toEqual([]);
    expect(validateDraft({ ...ok, consent: false }, limits)).toHaveLength(1);
  });

  it("rejects a privacy level or interaction TikTok did not offer", () => {
    expect(validateDraft({ ...ok, privacyLevel: "FOLLOWER_OF_CREATOR" }, limits)).toHaveLength(1);
    expect(validateDraft({ ...ok, allowDuet: true }, limits)).toHaveLength(1);
  });

  it("requires a choice once disclosure is on, and labels it as TikTok specifies", () => {
    const on = { ...ok, disclose: true };
    expect(validateDraft(on, limits)).toEqual([
      "You need to indicate if your content promotes yourself, a third party, or both.",
    ]);
    expect(disclosureLabel(on)).toBeNull();
    expect(disclosureLabel({ ...on, yourBrand: true })).toMatch(/Promotional content/);
    expect(disclosureLabel({ ...on, brandedContent: true })).toMatch(/Paid partnership/);
    expect(disclosureLabel({ ...on, yourBrand: true, brandedContent: true })).toMatch(/Paid partnership/);
    expect(validateDraft({ ...on, yourBrand: true }, limits)).toEqual([]);
  });

  it("never lets branded content be private", () => {
    const branded = { ...ok, disclose: true, brandedContent: true };
    expect(isPrivacyOptionDisabled("SELF_ONLY", branded)).toBe(true);
    expect(isPrivacyOptionDisabled("PUBLIC_TO_EVERYONE", branded)).toBe(false);
    expect(isPrivacyOptionDisabled("SELF_ONLY", { disclose: false, brandedContent: true })).toBe(false);
    expect(validateDraft({ ...branded, privacyLevel: "SELF_ONLY" }, limits)).toEqual([
      "Branded content visibility cannot be set to private.",
    ]);
  });

  it("picks the policies the consent line must name", () => {
    expect(consentPolicies({ disclose: false, brandedContent: false })).toEqual(["music"]);
    expect(consentPolicies({ disclose: true, brandedContent: false })).toEqual(["music"]);
    expect(consentPolicies({ disclose: true, brandedContent: true })).toEqual(["branded", "music"]);
  });

  it("checks the video against the creator's duration limit and accepted formats", () => {
    expect(validateVideo({ durationSec: 60, sizeBytes: 1000, type: "video/mp4" }, limits)).toEqual([]);
    expect(validateVideo({ durationSec: 181, sizeBytes: 1000, type: "video/mp4" }, limits)).toHaveLength(1);
    expect(validateVideo({ durationSec: 10, sizeBytes: 1000, type: "video/x-msvideo" }, limits)).toHaveLength(1);
    expect(validateVideo({ durationSec: null, sizeBytes: 0, type: "video/webm" }, limits)).toHaveLength(1);
  });
});
