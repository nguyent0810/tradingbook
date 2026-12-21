import "server-only";
import { prisma } from "@/lib/prisma";
import { getTikTokConfig, type TikTokConfig } from "./config";
import { refreshTokens, revokeToken, TikTokOAuthError, type TikTokTokenSet } from "./oauth";
import { decryptToken, encryptToken } from "./token-crypto";

/** Refresh this long before expiry so a request never starts with a dying token. */
const REFRESH_MARGIN_MS = 10 * 60 * 1000;

function tokenColumns(t: TikTokTokenSet, now: Date) {
  return {
    openId: t.openId,
    scope: t.scope,
    accessTokenEnc: encryptToken(t.accessToken),
    refreshTokenEnc: encryptToken(t.refreshToken),
    accessExpiresAt: new Date(now.getTime() + t.expiresIn * 1000),
    refreshExpiresAt: new Date(now.getTime() + t.refreshExpiresIn * 1000),
  };
}

export async function saveConnection(userId: string, tokens: TikTokTokenSet, displayName: string | null) {
  const cols = tokenColumns(tokens, new Date());
  await prisma.tikTokAccount.upsert({
    where: { userId },
    create: { userId, displayName, ...cols },
    update: { displayName, ...cols },
  });
}

export type AccessResult =
  | { ok: true; accessToken: string; config: TikTokConfig }
  | { ok: false; reason: "not_configured" | "not_connected" | "reconnect_required" };

/**
 * A usable access token for the user, refreshing it when it is about to expire.
 * TikTok rotates the refresh token on every refresh, so the new pair is always
 * persisted. A refresh TikTok rejects means the user must connect again.
 */
export async function getAccess(userId: string): Promise<AccessResult> {
  const config = getTikTokConfig();
  if (!config) return { ok: false, reason: "not_configured" };
  const account = await prisma.tikTokAccount.findUnique({ where: { userId } });
  if (!account) return { ok: false, reason: "not_connected" };

  const now = new Date();
  if (account.accessExpiresAt.getTime() - now.getTime() > REFRESH_MARGIN_MS) {
    return { ok: true, accessToken: decryptToken(account.accessTokenEnc), config };
  }
  if (account.refreshExpiresAt <= now) return { ok: false, reason: "reconnect_required" };

  try {
    const fresh = await refreshTokens(config, decryptToken(account.refreshTokenEnc));
    await prisma.tikTokAccount.update({ where: { userId }, data: tokenColumns(fresh, now) });
    return { ok: true, accessToken: fresh.accessToken, config };
  } catch (err) {
    if (err instanceof TikTokOAuthError) return { ok: false, reason: "reconnect_required" };
    throw err;
  }
}

/** Revokes at TikTok (best effort) and forgets the tokens locally (always). */
export async function disconnect(userId: string): Promise<void> {
  const account = await prisma.tikTokAccount.findUnique({ where: { userId } });
  if (!account) return;
  const config = getTikTokConfig();
  if (config) {
    try {
      await revokeToken(config, decryptToken(account.accessTokenEnc));
    } catch {
      // The local copy is deleted regardless; the user can also remove the app in TikTok.
    }
  }
  await prisma.tikTokAccount.delete({ where: { userId } });
}
