/**
 * TikTok integration config. Everything here is read from env at call time so a
 * deployment without TikTok credentials still builds and runs — the feature
 * just reports itself as not configured.
 */

export const TIKTOK_AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TIKTOK_API_ORIGIN = "https://open.tiktokapis.com";

/**
 * TikTok's API origin. Outside production it can be pointed at a local stand-in
 * (TIKTOK_API_BASE_URL) to exercise the flow without real credentials; a
 * production build always talks to TikTok.
 */
export function tiktokApiBase(): string {
  const override = process.env.TIKTOK_API_BASE_URL?.trim().replace(/\/+$/, "");
  return process.env.NODE_ENV !== "production" && override ? override : TIKTOK_API_ORIGIN;
}

/**
 * How long one request to TikTok may take, answer included. A refresh runs inside
 * a database transaction and must leave it time to store the new tokens: change
 * its limit together with REFRESH_TX_TIMEOUT_MS (account.ts).
 */
export const TIKTOK_REQUEST_TIMEOUT_MS = 15_000;
export const TIKTOK_TOKEN_TIMEOUT_MS = 15_000;

/** Only what the product uses: account identity and Direct Post. */
export const TIKTOK_SCOPES = ["user.info.basic", "video.publish"] as const;

export const TIKTOK_CALLBACK_PATH = "/api/tiktok/callback";

/** Public path TikTok pulls media from; rewritten to app storage in next.config.ts. */
export const TIKTOK_MEDIA_PATH = "/tiktok-media";
/** Folder inside the blob store; the path under it is `<userId>/<file>`. */
export const TIKTOK_BLOB_FOLDER = "tiktok";

export type TikTokConfig = {
  clientKey: string;
  clientSecret: string;
  siteUrl: string;
  redirectUri: string;
};

function siteUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

/** Null when any required piece is missing; callers show "chưa cấu hình". */
export function getTikTokConfig(): TikTokConfig | null {
  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim();
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET?.trim();
  const site = siteUrl();
  if (!clientKey || !clientSecret || !site) return null;
  if (!process.env.TIKTOK_TOKEN_ENC_KEY?.trim()) return null;
  return {
    clientKey,
    clientSecret,
    siteUrl: site,
    redirectUri: `${site}${TIKTOK_CALLBACK_PATH}`,
  };
}

export function isUploadStorageConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}
