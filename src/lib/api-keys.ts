import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/**
 * Personal API keys let the command-line client act as one user without a
 * browser session. A key is 32 random bytes, so a plain SHA-256 is enough to
 * store it safely; the key itself is returned once and never kept.
 */
export const API_KEY_PREFIX = "tlk_";
export const MAX_API_KEYS_PER_USER = 5;
const SHOWN_CHARS = API_KEY_PREFIX.length + 6;

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function generateApiKey(): { key: string; prefix: string; keyHash: string } {
  const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, SHOWN_CHARS), keyHash: hashApiKey(key) };
}

/** Whether the request presents any credential in the Authorization header. */
export function hasAuthorization(request: Request): boolean {
  return request.headers.has("authorization");
}

/** Reads `Authorization: Bearer tlk_…`; anything else is not an API key. */
export function bearerApiKey(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match || !match[1].startsWith(API_KEY_PREFIX)) return null;
  return match[1];
}

export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export async function listApiKeys(userId: string): Promise<ApiKeyView[]> {
  const rows = await prisma.apiKey.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
  }));
}

/** Creates a key, or returns null when the user already holds the maximum. */
export async function createApiKey(userId: string, name: string): Promise<string | null> {
  const { key, prefix, keyHash } = generateApiKey();
  const created = await prisma.$transaction(async (tx) => {
    // Lock the user's row so two concurrent creations cannot both pass the count.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if ((await tx.apiKey.count({ where: { userId } })) >= MAX_API_KEYS_PER_USER) return false;
    await tx.apiKey.create({ data: { userId, name, prefix, keyHash } });
    return true;
  });
  return created ? key : null;
}

export async function revokeApiKey(userId: string, id: string): Promise<void> {
  await prisma.apiKey.deleteMany({ where: { id, userId } });
}

/** Resolves an API key to its owner. Records use at most once a minute. */
export async function userIdForApiKey(key: string): Promise<string | null> {
  const row = await prisma.apiKey.findUnique({
    where: { keyHash: hashApiKey(key) },
    select: { id: true, userId: true, lastUsedAt: true },
  });
  if (!row) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await prisma.apiKey
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
  }
  return row.userId;
}

/**
 * Who is making this request: the signed-in browser session, or the owner of
 * the API key in the Authorization header. A request that sends an
 * Authorization header is judged by it alone, so a bad or malformed key never
 * falls back to whatever cookie happens to be present.
 */
export async function requestUserId(request: Request): Promise<string | null> {
  if (hasAuthorization(request)) {
    const key = bearerApiKey(request);
    return key ? userIdForApiKey(key) : null;
  }
  const session = await getSession();
  return session?.userId ?? null;
}
