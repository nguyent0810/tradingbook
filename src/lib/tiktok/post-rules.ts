import type { PrivacyLevel } from "./api";

/**
 * Rules of the "Post to TikTok" form, shared by the browser form and the server
 * route. They implement TikTok's Content Sharing Guidelines: no defaults for
 * privacy or interactions, commercial disclosure needs an explicit choice, and
 * branded content can never be private.
 */

export const TITLE_MAX_UTF16 = 2200;

export const ACCEPTED_VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
/** TikTok's hard ceiling is 4 GB; the app keeps uploads to a size a browser handles well. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/**
 * The name an upload is stored under. No two dots in a row: the server refuses
 * any path with ".." (media.ts), and "clip..mp4" would be uploaded for nothing.
 * The CLI has the same rule (cli/args.mjs); a test keeps the two alike.
 */
export function safeName(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^-+|-+$/g, "");
  return /[a-zA-Z0-9]/.test(cleaned) ? cleaned : "video";
}

export type PostDraft = {
  title: string;
  /** Empty string = the user has not chosen yet (there is no default). */
  privacyLevel: PrivacyLevel | "";
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  disclose: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  consent: boolean;
};

export type CreatorLimits = {
  privacyLevelOptions: readonly PrivacyLevel[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
};

export type VideoFacts = { durationSec: number | null; sizeBytes: number; type: string };

export const EMPTY_DRAFT: PostDraft = {
  title: "",
  privacyLevel: "",
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  disclose: false,
  yourBrand: false,
  brandedContent: false,
  consent: false,
};

/** Label TikTok will attach to the post, or null when nothing is disclosed. */
export function disclosureLabel(d: Pick<PostDraft, "disclose" | "yourBrand" | "brandedContent">): string | null {
  if (!d.disclose) return null;
  if (d.brandedContent) return "Your video will be labeled as 'Paid partnership'.";
  if (d.yourBrand) return "Your video will be labeled as 'Promotional content'.";
  return null;
}

/** Which policies the user agrees to by posting. */
export function consentPolicies(d: Pick<PostDraft, "disclose" | "brandedContent">): ("branded" | "music")[] {
  return d.disclose && d.brandedContent ? ["branded", "music"] : ["music"];
}

/** Branded content cannot be posted as "only me". */
export function isPrivacyOptionDisabled(option: PrivacyLevel, d: Pick<PostDraft, "disclose" | "brandedContent">): boolean {
  return option === "SELF_ONLY" && d.disclose && d.brandedContent;
}

export function validateVideo(video: VideoFacts, limits: Pick<CreatorLimits, "maxVideoPostDurationSec">): string[] {
  const errors: string[] = [];
  if (!(ACCEPTED_VIDEO_TYPES as readonly string[]).includes(video.type)) {
    errors.push("Định dạng không được hỗ trợ. Hãy dùng MP4, MOV hoặc WebM.");
  }
  if (video.sizeBytes <= 0) errors.push("Tệp video trống.");
  if (video.sizeBytes > MAX_VIDEO_BYTES) {
    errors.push(`Video vượt quá ${Math.round(MAX_VIDEO_BYTES / 1024 / 1024)} MB.`);
  }
  if (
    video.durationSec !== null &&
    limits.maxVideoPostDurationSec > 0 &&
    video.durationSec > limits.maxVideoPostDurationSec
  ) {
    errors.push(
      `Video dài ${Math.ceil(video.durationSec)} giây, vượt giới hạn ${limits.maxVideoPostDurationSec} giây của tài khoản TikTok này.`
    );
  }
  return errors;
}

/** Empty array means the draft may be published. */
export function validateDraft(d: PostDraft, limits: CreatorLimits): string[] {
  const errors: string[] = [];
  if (d.title.length > TITLE_MAX_UTF16) errors.push(`Tiêu đề tối đa ${TITLE_MAX_UTF16} ký tự.`);
  if (d.privacyLevel === "") {
    errors.push("Hãy chọn ai được xem video.");
  } else if (!limits.privacyLevelOptions.includes(d.privacyLevel)) {
    errors.push("Chế độ hiển thị này không khả dụng với tài khoản TikTok của bạn.");
  }
  if (d.allowComment && limits.commentDisabled) errors.push("Tài khoản TikTok này đã tắt bình luận.");
  if (d.allowDuet && limits.duetDisabled) errors.push("Tài khoản TikTok này đã tắt Duet.");
  if (d.allowStitch && limits.stitchDisabled) errors.push("Tài khoản TikTok này đã tắt Stitch.");
  if (d.disclose && !d.yourBrand && !d.brandedContent) {
    errors.push("You need to indicate if your content promotes yourself, a third party, or both.");
  }
  if (d.disclose && d.brandedContent && d.privacyLevel === "SELF_ONLY") {
    errors.push("Branded content visibility cannot be set to private.");
  }
  if (!d.consent) errors.push("Bạn cần đồng ý với điều khoản của TikTok trước khi đăng.");
  return errors;
}
