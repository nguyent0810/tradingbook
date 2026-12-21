import { TIKTOK_BLOB_FOLDER, TIKTOK_MEDIA_PATH } from "./config";

/**
 * Uploaded videos live in the blob store under `tiktok/<userId>/…`. TikTok may
 * only pull from a domain verified for the app, so the file is exposed at
 * `<site>/tiktok-media/<userId>/…`, which next.config.ts rewrites to the store.
 */

const BLOB_HOST_SUFFIX = ".public.blob.vercel-storage.com";

/** Origin of the public blob store, from env or derived from the store token. */
export function blobPublicOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const explicit = env.TIKTOK_MEDIA_BLOB_ORIGIN?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  // Token shape: vercel_blob_rw_<storeId>_<secret>
  const storeId = env.BLOB_READ_WRITE_TOKEN?.trim().split("_")[3];
  return storeId ? `https://${storeId.toLowerCase()}${BLOB_HOST_SUFFIX}` : null;
}

export function userBlobPrefix(userId: string): string {
  return `${TIKTOK_BLOB_FOLDER}/${userId}/`;
}

/**
 * Turns a blob URL reported by the browser into the public URL TikTok pulls.
 * Returns null unless the URL is in our store and inside this user's folder —
 * the browser's word alone must never choose what gets posted.
 */
export function publicMediaUrl(blobUrl: string, userId: string, siteUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(blobUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(BLOB_HOST_SUFFIX)) return null;
  const expectedOrigin = blobPublicOrigin();
  if (expectedOrigin && url.origin !== expectedOrigin) return null;
  const prefix = `/${userBlobPrefix(userId)}`;
  if (!url.pathname.startsWith(prefix) || url.pathname.includes("..")) return null;
  const rest = url.pathname.slice(`/${TIKTOK_BLOB_FOLDER}`.length);
  return `${siteUrl}${TIKTOK_MEDIA_PATH}${rest}`;
}
