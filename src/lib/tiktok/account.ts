import "server-only";
import { prisma } from "@/lib/prisma";
import { getTikTokConfig, TIKTOK_TOKEN_TIMEOUT_MS, type TikTokConfig } from "./config";
import { refreshTokens, revokeToken, TikTokOAuthError, type TikTokTokenSet } from "./oauth";
import { decryptToken, encryptToken } from "./token-crypto";

/** Refresh this long before expiry so a request never starts with a dying token. */
const REFRESH_MARGIN_MS = 10 * 60 * 1000;

/** The refresh transaction: waiting for the row, asking TikTok, storing the answer. */
const REFRESH_TX_TIMEOUT_MS = 30_000;
/** Kept back for storing the new tokens. */
const REFRESH_SAVE_MS = 3_000;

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

function isFresh(accessExpiresAt: Date, now: Date): boolean {
  return accessExpiresAt.getTime() - now.getTime() > REFRESH_MARGIN_MS;
}

/**
 * A usable access token for the user, refreshing it when it is about to expire.
 *
 * TikTok returns another refresh token on every refresh and stops taking the old
 * one (its documentation does not say how soon), so two requests refreshing at the same time would leave one of them
 * holding a dead token. The refresh therefore runs under a row lock: the second
 * request waits, re-reads the row, and finds the token the first one stored.
 * A refresh TikTok rejects means the user must connect again.
 *
 * A transaction that ran out of time could not store what TikTok just rotated,
 * and the connection would be lost. So TikTok is only asked while there is time
 * left for the longest wait and for storing the answer; otherwise this throws
 * before asking, and the next request tries again.
 *
 * What is left: TikTok may rotate the token and answer after our time limit. The
 * new one is then lost and the user may have to connect again. That is why the
 * limit is long.
 */
export async function getAccess(userId: string): Promise<AccessResult> {
  const config = getTikTokConfig();
  if (!config) return { ok: false, reason: "not_configured" };
  const account = await prisma.tikTokAccount.findUnique({ where: { userId } });
  if (!account) return { ok: false, reason: "not_connected" };
  if (isFresh(account.accessExpiresAt, new Date())) {
    return { ok: true, accessToken: decryptToken(account.accessTokenEnc), config };
  }

  return prisma.$transaction(
    async (tx): Promise<AccessResult> => {
      const started = Date.now();
      await tx.$queryRaw`SELECT id FROM tiktok_accounts WHERE user_id = ${userId} FOR UPDATE`;
      const locked = await tx.tikTokAccount.findUnique({ where: { userId } });
      if (!locked) return { ok: false, reason: "not_connected" };

      const now = new Date();
      if (isFresh(locked.accessExpiresAt, now)) {
        return { ok: true, accessToken: decryptToken(locked.accessTokenEnc), config };
      }
      if (locked.refreshExpiresAt <= now) return { ok: false, reason: "reconnect_required" };
      if (now.getTime() - started > REFRESH_TX_TIMEOUT_MS - TIKTOK_TOKEN_TIMEOUT_MS - REFRESH_SAVE_MS) {
        throw new Error("TikTok token refresh: waited too long for the row lock");
      }

      try {
        const fresh = await refreshTokens(config, decryptToken(locked.refreshTokenEnc));
        await tx.tikTokAccount.update({ where: { userId }, data: tokenColumns(fresh, now) });
        return { ok: true, accessToken: fresh.accessToken, config };
      } catch (err) {
        if (err instanceof TikTokOAuthError) return { ok: false, reason: "reconnect_required" };
        throw err;
      }
    },
    { maxWait: 10_000, timeout: REFRESH_TX_TIMEOUT_MS }
  );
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
