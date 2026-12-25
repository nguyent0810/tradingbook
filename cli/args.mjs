// Pure helpers for the `tradelog` command: argument parsing and the rules that
// do not need the network. Kept apart from tradelog.mjs so they can be tested.
import { parseArgs } from "node:util";

export const PRIVACY_LEVELS = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
];

export const PRIVACY_LABEL = {
  PUBLIC_TO_EVERYONE: "Mọi người",
  MUTUAL_FOLLOW_FRIENDS: "Bạn bè (theo dõi lẫn nhau)",
  FOLLOWER_OF_CREATOR: "Người theo dõi",
  SELF_ONLY: "Chỉ mình tôi",
};

const VIDEO_TYPES = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" };

export class UsageError extends Error {}

/** MIME type TradeLog accepts for this file name, or null. */
export function videoType(fileName) {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) return null;
  return VIDEO_TYPES[fileName.slice(dot).toLowerCase()] ?? null;
}

/** Same rule as the web form, so both write to the same kind of path. */
export function safeName(name) {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^-+|-+$/g, "");
  return /[a-zA-Z0-9]/.test(cleaned) ? cleaned : "video";
}

/*
 * What an error from the server means. `status` is 0 when no answer came;
 * `code` is null when the answer was not TradeLog's own (a gateway's page).
 * `outcome` comes from the post route: "not_posted", or "unknown".
 */

/** The server checks the key before it asks TikTok, so these answers prove the key is good. */
export function keyWasAccepted({ status, code }) {
  return code != null && (status === 409 || status === 502);
}

/** After sending a post: true unless it is certain that TikTok did not take it. */
export function postMayHaveGoneThrough({ status, outcome }) {
  if (outcome === "not_posted") return false;
  return status === 0 || status >= 500 || outcome === "unknown";
}

/** No answer from TikTok was ever stored for it: it may be up, or not. */
export function isUnconfirmed(post) {
  return post.status === "INITIALIZING" || (post.status === "FAILED" && post.failReason === "unconfirmed");
}

const POST_OPTIONS = {
  title: { type: "string", default: "" },
  privacy: { type: "string" },
  comment: { type: "boolean", default: false },
  duet: { type: "boolean", default: false },
  stitch: { type: "boolean", default: false },
  "your-brand": { type: "boolean", default: false },
  "branded-content": { type: "boolean", default: false },
  yes: { type: "boolean", default: false },
  "no-wait": { type: "boolean", default: false },
};

/**
 * Turns `post` arguments into the file to send and the post settings.
 * `--privacy` has no default on purpose: who can see a video is always the
 * user's own choice, exactly as on the web form.
 */
export function parsePost(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: POST_OPTIONS, allowPositionals: true });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) throw new UsageError("Cần đúng một tệp video: tradelog post <tệp> --privacy <chế độ>");
  if (!values.privacy) {
    throw new UsageError(`Thiếu --privacy. Chọn một trong: ${PRIVACY_LEVELS.join(", ")}`);
  }
  const privacyLevel = values.privacy.toUpperCase();
  if (!PRIVACY_LEVELS.includes(privacyLevel)) {
    throw new UsageError(`--privacy không hợp lệ. Chọn một trong: ${PRIVACY_LEVELS.join(", ")}`);
  }
  const yourBrand = values["your-brand"];
  const brandedContent = values["branded-content"];
  if (brandedContent && privacyLevel === "SELF_ONLY") {
    throw new UsageError("Branded content không thể đăng ở chế độ SELF_ONLY.");
  }
  return {
    file: positionals[0],
    yes: values.yes,
    wait: !values["no-wait"],
    draft: {
      title: values.title,
      privacyLevel,
      allowComment: values.comment,
      allowDuet: values.duet,
      allowStitch: values.stitch,
      disclose: yourBrand || brandedContent,
      yourBrand,
      brandedContent,
    },
  };
}

/** What the user is about to agree to, shown before anything is sent. */
export function consentLine(draft) {
  return draft.brandedContent
    ? "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation."
    : "By posting, you agree to TikTok's Music Usage Confirmation.";
}

export function disclosureLine(draft) {
  if (!draft.disclose) return null;
  if (draft.brandedContent) return "Your video will be labeled as 'Paid partnership'.";
  return "Your video will be labeled as 'Promotional content'.";
}

/**
 * What the creator's TikTok account does not currently allow.
 * @param durationSec length of the video, null when the file does not say
 */
export function creatorConflicts(draft, creator, durationSec = null) {
  const out = [];
  const longest = creator.maxVideoPostDurationSec;
  if (durationSec != null && longest > 0 && durationSec > longest) {
    out.push(`Video dài ${Math.ceil(durationSec)} giây, vượt giới hạn ${longest} giây của tài khoản TikTok này.`);
  }
  if (!creator.privacyLevelOptions.includes(draft.privacyLevel)) {
    out.push(`Tài khoản này không có chế độ ${draft.privacyLevel}. Có: ${creator.privacyLevelOptions.join(", ")}`);
  }
  if (draft.allowComment && creator.commentDisabled) out.push("Bình luận đang tắt trong cài đặt TikTok của bạn.");
  if (draft.allowDuet && creator.duetDisabled) out.push("Duet đang tắt trong cài đặt TikTok của bạn.");
  if (draft.allowStitch && creator.stitchDisabled) out.push("Stitch đang tắt trong cài đặt TikTok của bạn.");
  return out;
}
