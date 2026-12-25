import { TIKTOK_REQUEST_TIMEOUT_MS, tiktokApiBase } from "./config";

/** Privacy levels TikTok may offer; the per-creator subset comes from creator_info. */
export const PRIVACY_LEVELS = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
] as const;
export type PrivacyLevel = (typeof PRIVACY_LEVELS)[number];

export type CreatorInfo = {
  avatarUrl: string | null;
  username: string;
  nickname: string;
  privacyLevelOptions: PrivacyLevel[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
};

export type PostStatus = {
  status: "PROCESSING_UPLOAD" | "PROCESSING_DOWNLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED";
  failReason: string | null;
};

export class TikTokApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus: number
  ) {
    super(message);
    this.name = "TikTokApiError";
  }
}

type Envelope<T> = { data?: T; error?: { code?: string; message?: string } };

async function call<T>(accessToken: string, path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<T> {
  const res = await fetch(`${tiktokApiBase()}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: init.method === "POST" ? JSON.stringify(init.body ?? {}) : undefined,
    cache: "no-store",
    // Running out of time is not a TikTokApiError: TikTok may have acted on the request.
    signal: AbortSignal.timeout(TIKTOK_REQUEST_TIMEOUT_MS),
  });
  let json: Envelope<T> = {};
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    throw new TikTokApiError("invalid_response", `TikTok returned HTTP ${res.status}`, res.status);
  }
  // Some failures come back as HTTP 200 with a body error code — always check it.
  const code = json.error?.code;
  if (!res.ok || (code && code !== "ok")) {
    throw new TikTokApiError(code || `http_${res.status}`, json.error?.message || `HTTP ${res.status}`, res.status);
  }
  return (json.data ?? {}) as T;
}

function isPrivacyLevel(v: unknown): v is PrivacyLevel {
  return typeof v === "string" && (PRIVACY_LEVELS as readonly string[]).includes(v);
}

export async function queryCreatorInfo(accessToken: string): Promise<CreatorInfo> {
  const d = await call<Record<string, unknown>>(accessToken, "/v2/post/publish/creator_info/query/", {
    method: "POST",
  });
  return {
    avatarUrl: typeof d.creator_avatar_url === "string" ? d.creator_avatar_url : null,
    username: typeof d.creator_username === "string" ? d.creator_username : "",
    nickname: typeof d.creator_nickname === "string" ? d.creator_nickname : "",
    privacyLevelOptions: Array.isArray(d.privacy_level_options)
      ? d.privacy_level_options.filter(isPrivacyLevel)
      : [],
    commentDisabled: d.comment_disabled === true,
    duetDisabled: d.duet_disabled === true,
    stitchDisabled: d.stitch_disabled === true,
    maxVideoPostDurationSec:
      typeof d.max_video_post_duration_sec === "number" ? d.max_video_post_duration_sec : 0,
  };
}

export type DirectPostInput = {
  title: string;
  privacyLevel: PrivacyLevel;
  disableComment: boolean;
  disableDuet: boolean;
  disableStitch: boolean;
  /** "Your brand" — promotes the creator's own business. */
  brandOrganic: boolean;
  /** "Branded content" — paid partnership with a third party. */
  brandedContent: boolean;
  videoUrl: string;
};

export async function initDirectPost(accessToken: string, input: DirectPostInput): Promise<{ publishId: string }> {
  const d = await call<{ publish_id?: string }>(accessToken, "/v2/post/publish/video/init/", {
    method: "POST",
    body: {
      post_info: {
        title: input.title,
        privacy_level: input.privacyLevel,
        disable_comment: input.disableComment,
        disable_duet: input.disableDuet,
        disable_stitch: input.disableStitch,
        brand_organic_toggle: input.brandOrganic,
        brand_content_toggle: input.brandedContent,
      },
      source_info: { source: "PULL_FROM_URL", video_url: input.videoUrl },
    },
  });
  if (!d.publish_id) throw new TikTokApiError("invalid_response", "TikTok did not return a publish_id", 200);
  return { publishId: d.publish_id };
}

export async function fetchPostStatus(accessToken: string, publishId: string): Promise<PostStatus> {
  const d = await call<{ status?: PostStatus["status"]; fail_reason?: string }>(
    accessToken,
    "/v2/post/publish/status/fetch/",
    { method: "POST", body: { publish_id: publishId } }
  );
  if (!d.status) throw new TikTokApiError("invalid_response", "TikTok did not return a status", 200);
  return { status: d.status, failReason: d.fail_reason || null };
}

/** Display name for the connected-account card (user.info.basic). Best effort. */
export async function fetchDisplayName(accessToken: string): Promise<string | null> {
  const d = await call<{ user?: { display_name?: string } }>(
    accessToken,
    "/v2/user/info/?fields=open_id,display_name",
    { method: "GET" }
  );
  return d.user?.display_name?.trim() || null;
}
