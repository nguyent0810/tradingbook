import { tiktokApiBase, TIKTOK_AUTHORIZE_URL, TIKTOK_SCOPES, TIKTOK_TOKEN_TIMEOUT_MS, type TikTokConfig } from "./config";

export type TikTokTokenSet = {
  accessToken: string;
  refreshToken: string;
  openId: string;
  scope: string;
  /** Seconds, as returned by TikTok — never assume a fixed lifetime. */
  expiresIn: number;
  refreshExpiresIn: number;
};

export class TikTokOAuthError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "TikTokOAuthError";
  }
}

export function buildAuthorizeUrl(config: TikTokConfig, state: string): string {
  const url = new URL(TIKTOK_AUTHORIZE_URL);
  url.searchParams.set("client_key", config.clientKey);
  url.searchParams.set("scope", TIKTOK_SCOPES.join(","));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

type RawToken = {
  access_token?: unknown;
  refresh_token?: unknown;
  open_id?: unknown;
  scope?: unknown;
  expires_in?: unknown;
  refresh_expires_in?: unknown;
  error?: unknown;
  error_description?: unknown;
};

export function parseTokenResponse(raw: RawToken): TikTokTokenSet {
  if (typeof raw.error === "string" && raw.error) {
    throw new TikTokOAuthError(
      raw.error,
      typeof raw.error_description === "string" ? raw.error_description : raw.error
    );
  }
  const { access_token, refresh_token, open_id, scope, expires_in, refresh_expires_in } = raw;
  if (
    typeof access_token !== "string" ||
    typeof refresh_token !== "string" ||
    typeof open_id !== "string" ||
    typeof expires_in !== "number" ||
    typeof refresh_expires_in !== "number"
  ) {
    throw new TikTokOAuthError("invalid_response", "TikTok token response is missing fields");
  }
  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    openId: open_id,
    scope: typeof scope === "string" ? scope : "",
    expiresIn: expires_in,
    refreshExpiresIn: refresh_expires_in,
  };
}

async function postForm(path: string, fields: Record<string, string>): Promise<RawToken> {
  const res = await fetch(`${tiktokApiBase()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body: new URLSearchParams(fields),
    cache: "no-store",
    signal: AbortSignal.timeout(TIKTOK_TOKEN_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as RawToken;
  } catch {
    throw new TikTokOAuthError("invalid_response", `TikTok returned HTTP ${res.status}`);
  }
}

export async function exchangeCode(config: TikTokConfig, code: string): Promise<TikTokTokenSet> {
  return parseTokenResponse(
    await postForm("/v2/oauth/token/", {
      client_key: config.clientKey,
      client_secret: config.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: config.redirectUri,
    })
  );
}

export async function refreshTokens(config: TikTokConfig, refreshToken: string): Promise<TikTokTokenSet> {
  return parseTokenResponse(
    await postForm("/v2/oauth/token/", {
      client_key: config.clientKey,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    })
  );
}

/** Removes the app from the user's connected apps on TikTok. */
export async function revokeToken(config: TikTokConfig, accessToken: string): Promise<void> {
  const raw = await postForm("/v2/oauth/revoke/", {
    client_key: config.clientKey,
    client_secret: config.clientSecret,
    token: accessToken,
  });
  if (typeof raw.error === "string" && raw.error) {
    throw new TikTokOAuthError(raw.error, String(raw.error_description ?? raw.error));
  }
}
