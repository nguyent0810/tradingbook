import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requestUserId } from "@/lib/api-keys";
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
 * Stores the publish id of a post TikTok has accepted. Without it the post can
 * never be asked about again, and an hour later it would be shown as failed. So
 * it is tried more than once; when nothing helps the id goes to the log, from
 * which it can be put back by hand. The post is made either way.
 */
async function recordAccepted(id: string, publishId: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await prisma.tikTokPost.update({ where: { id }, data: { publishId, status: "PROCESSING_DOWNLOAD" } });
      return;
    } catch (err) {
      if (attempt === 3) {
        console.error("[tiktok] accepted post could not be recorded", { postId: id, publishId, error: String(err) });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
}

/**
 * Publishes one video the user just uploaded. Runs only on an explicit click
 * with consent given; the form is re-validated here against TikTok's current
 * creator info, so the browser cannot post with settings TikTok did not offer.
 */
export async function POST(request: Request) {
  const userId = await requestUserId(request);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const draft = parsed.data;

  // From here on every way out that is not a post removes the uploaded file:
  // nothing else points at it. Only a file of this user's, never on their word.
  const discard = async () => {
    if (publicMediaUrl(draft.blobUrl, userId, "")) await deleteMedia(draft.blobUrl);
  };

  let access;
  try {
    access = await getAccess(userId);
  } catch (err) {
    await discard();
    throw err;
  }
  if (!access.ok) {
    await discard();
    return NextResponse.json({ error: access.reason }, { status: 409 });
  }

  const videoUrl = publicMediaUrl(draft.blobUrl, userId, access.config.siteUrl);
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
  let post: { id: string };
  try {
    post = await prisma.tikTokPost.create({
      data: {
        userId,
        mediaUrl: draft.blobUrl,
        title: draft.title,
        privacyLevel: draft.privacyLevel,
        status: "INITIALIZING",
      },
      select: { id: true },
    });
  } catch (err) {
    console.error("[tiktok] post could not be recorded, TikTok was not asked", err);
    await deleteMedia(draft.blobUrl);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }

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
    // `outcome` tells the CLI not to call this a failure: a second run could post twice.
    if (!refused) return NextResponse.json({ error: code, outcome: "unknown", id: post.id }, { status: 502 });
    const gone = await deleteMedia(draft.blobUrl);
    await prisma.tikTokPost.update({
      where: { id: post.id },
      data: { status: "FAILED", failReason: code, ...(gone ? { mediaUrl: null } : {}) },
    });
    return NextResponse.json({ error: code }, { status: 502 });
  }

  await recordAccepted(post.id, publishId);
  return NextResponse.json({ id: post.id });
}
