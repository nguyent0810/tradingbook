import type { NextConfig } from "next";

/**
 * TikTok only pulls video from a domain verified for the app, so uploaded files
 * (kept in the blob store under `tiktok/`) are served from this site's own
 * `/tiktok-media/` path. Keep in sync with src/lib/tiktok/media.ts.
 */
function tiktokMediaOrigin(): string | null {
  const explicit = process.env.TIKTOK_MEDIA_BLOB_ORIGIN?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  const storeId = process.env.BLOB_READ_WRITE_TOKEN?.trim().split("_")[3];
  return storeId ? `https://${storeId.toLowerCase()}.public.blob.vercel-storage.com` : null;
}

const nextConfig: NextConfig = {
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  cacheComponents: true,
  async rewrites() {
    const origin = tiktokMediaOrigin();
    if (!origin) return [];
    return [{ source: "/tiktok-media/:path*", destination: `${origin}/tiktok/:path*` }];
  },
};

export default nextConfig;
