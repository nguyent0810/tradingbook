import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for TikTok tokens at rest. Format: `v1.<iv>.<tag>.<ciphertext>`,
 * each part base64url. The key is SHA-256 of TIKTOK_TOKEN_ENC_KEY so any
 * sufficiently long random string works as the secret.
 */

function key(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

function secretFromEnv(): string {
  const s = process.env.TIKTOK_TOKEN_ENC_KEY?.trim();
  if (!s) throw new Error("TIKTOK_TOKEN_ENC_KEY is not set");
  return s;
}

export function encryptToken(plain: string, secret: string = secretFromEnv()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), body.toString("base64url")].join(".");
}

export function decryptToken(stored: string, secret: string = secretFromEnv()): string {
  const [version, iv, tag, body] = stored.split(".");
  if (version !== "v1" || !iv || !tag || body === undefined) {
    throw new Error("Unrecognised token ciphertext");
  }
  const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}
