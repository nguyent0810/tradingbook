import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requestUserId } from "@/lib/api-keys";
import { isUploadStorageConfigured } from "@/lib/tiktok/config";
import { userBlobPrefix } from "@/lib/tiktok/media";
import { ACCEPTED_VIDEO_TYPES, MAX_VIDEO_BYTES } from "@/lib/tiktok/post-rules";

/**
 * Issues a short-lived token so the browser can send the video straight to app
 * storage (request bodies through the server are capped far below video size).
 * A token is only issued to a signed-in user or API key owner, for their own folder.
 */
export async function POST(request: Request) {
  if (!isUploadStorageConfigured()) {
    return NextResponse.json({ error: "storage_not_configured" }, { status: 503 });
  }
  const body = (await request.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        const userId = await requestUserId(request);
        if (!userId) throw new Error("unauthorized");
        if (!pathname.startsWith(userBlobPrefix(userId))) throw new Error("forbidden_path");
        // The post would refuse it (publicMediaUrl): say so before the upload, not after.
        if (pathname.includes("..")) throw new Error("invalid_media");
        return {
          allowedContentTypes: [...ACCEPTED_VIDEO_TYPES],
          maximumSizeInBytes: MAX_VIDEO_BYTES,
          addRandomSuffix: true,
        };
      },
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "upload_failed" }, { status: 400 });
  }
}
