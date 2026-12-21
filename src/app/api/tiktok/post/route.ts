import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { getAccess } from "@/lib/tiktok/account";
import { initDirectPost, PRIVACY_LEVELS, queryCreatorInfo, TikTokApiError } from "@/lib/tiktok/api";
import { publicMediaUrl } from "@/lib/tiktok/media";
import { deleteMedia } from "@/lib/tiktok/posts";
import { validateDraft } from "@/lib/tiktok/post-rules";

const Body = z.object({
  blobUrl: z.string().url(),
  title: z.string(),
  privacyLevel: z.enum(PRIVACY_LEVELS),
  allowComment: z.boolean(),
  allowDuet: z.boolean(),
  allowStitch: z.boolean(),
  disclose: z.boolean(),
  yourBrand: z.boolean(),
  brandedContent: z.boolean(),
  /** The user ticked nothing for us: this is their explicit agreement to post. */
  consent: z.literal(true),
});

/**
 * Publishes one video the user just uploaded. Runs only on an explicit click
 * with consent given; the form is re-validated here against TikTok's current
 * creator info, so the browser cannot post with settings TikTok did not offer.
 */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const draft = parsed.data;

  const access = await getAccess(session.userId);
  if (!access.ok) return NextResponse.json({ error: access.reason }, { status: 409 });

  const videoUrl = publicMediaUrl(draft.blobUrl, session.userId, access.config.siteUrl);
  if (!videoUrl) return NextResponse.json({ error: "invalid_media" }, { status: 400 });

  let creator;
  try {
    creator = await queryCreatorInfo(access.accessToken);
  } catch (err) {
    await deleteMedia(draft.blobUrl);
    return NextResponse.json(
      { error: err instanceof TikTokApiError ? err.code : "tiktok_unreachable" },
      { status: 502 }
    );
  }
  const errors = validateDraft(draft, creator);
  if (errors.length > 0) {
    await deleteMedia(draft.blobUrl);
    return NextResponse.json({ error: "invalid_post", messages: errors }, { status: 422 });
  }

  // Record the attempt BEFORE asking TikTok, so an accepted post is never left
  // untracked and its file is never deleted while TikTok is still pulling it.
  const post = await prisma.tikTokPost.create({
    data: {
      userId: session.userId,
      mediaUrl: draft.blobUrl,
      title: draft.title,
      privacyLevel: draft.privacyLevel,
      status: "INITIALIZING",
    },
    select: { id: true },
  });

  let publishId: string;
  try {
    ({ publishId } = await initDirectPost(access.accessToken, {
      title: draft.title,
      privacyLevel: draft.privacyLevel,
      disableComment: !draft.allowComment,
      disableDuet: !draft.allowDuet,
      disableStitch: !draft.allowStitch,
      brandOrganic: draft.disclose && draft.yourBrand,
      brandedContent: draft.disclose && draft.brandedContent,
      videoUrl,
    }));
  } catch (err) {
    const code = err instanceof TikTokApiError ? err.code : "tiktok_unreachable";
    // Only a definite refusal means nothing will pull the file. A network error
    // or unreadable reply may hide an accepted post, so the file is left for the
    // orphan sweep in settlePost (an hour is far longer than TikTok's pull).
    const refused =
      err instanceof TikTokApiError && err.code !== "invalid_response" && err.httpStatus < 500;
    if (!refused) return NextResponse.json({ error: code }, { status: 502 });
    const gone = await deleteMedia(draft.blobUrl);
    await prisma.tikTokPost.update({
      where: { id: post.id },
      data: { status: "FAILED", failReason: code, ...(gone ? { mediaUrl: null } : {}) },
    });
    return NextResponse.json({ error: code }, { status: 502 });
  }

  await prisma.tikTokPost.update({
    where: { id: post.id },
    data: { publishId, status: "PROCESSING_DOWNLOAD" },
  });
  return NextResponse.json({ id: post.id });
}
