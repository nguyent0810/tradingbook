import "server-only";
import { del } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { fetchPostStatus, TikTokApiError } from "./api";
import { getAccess } from "./account";

export const TERMINAL_STATUSES = ["PUBLISH_COMPLETE", "FAILED"] as const;

export function isTerminal(status: string): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

/**
 * Removes the uploaded file from app storage. Never throws; returns whether the
 * file is gone, so callers keep `media_url` (and retry later) when it is not.
 */
export async function deleteMedia(mediaUrl: string | null | undefined): Promise<boolean> {
  if (!mediaUrl) return true;
  try {
    await del(mediaUrl);
    return true;
  } catch {
    return false;
  }
}

/** A post still without a publish_id this long after creation will not get one. */
const ORPHAN_AFTER_MS = 60 * 60 * 1000;

export type PostView = {
  id: string;
  title: string;
  privacyLevel: string;
  status: string;
  failReason: string | null;
  createdAt: string;
};

type PostRow = {
  id: string;
  userId: string;
  publishId: string | null;
  mediaUrl: string | null;
  title: string;
  privacyLevel: string;
  status: string;
  failReason: string | null;
  createdAt: Date;
};

function view(p: PostRow): PostView {
  return {
    id: p.id,
    title: p.title,
    privacyLevel: p.privacyLevel,
    status: p.status,
    failReason: p.failReason,
    createdAt: p.createdAt.toISOString(),
  };
}

/**
 * Asks TikTok where a post stands and records it. Once TikTok has finished
 * (published or failed) the uploaded file is deleted from app storage — the app
 * keeps a video only for as long as TikTok needs to pull it.
 */
export async function settlePost(post: PostRow): Promise<PostView> {
  if (isTerminal(post.status)) {
    if (post.mediaUrl && (await deleteMedia(post.mediaUrl))) {
      await prisma.tikTokPost.update({ where: { id: post.id }, data: { mediaUrl: null } });
    }
    return view(post);
  }
  if (!post.publishId) {
    // TikTok's answer never reached us or could not be stored: it may well have
    // published the video. The row cannot say more, not even whether TikTok was
    // asked, so it must not read as a plain failure that invites a second post.
    if (Date.now() - post.createdAt.getTime() < ORPHAN_AFTER_MS) return view(post);
    const gone = await deleteMedia(post.mediaUrl);
    const updated = await prisma.tikTokPost.update({
      where: { id: post.id },
      data: { status: "FAILED", failReason: "unconfirmed", ...(gone ? { mediaUrl: null } : {}) },
    });
    return view(updated);
  }

  const access = await getAccess(post.userId);
  if (!access.ok) return view(post);

  let status: string;
  let failReason: string | null = null;
  try {
    const s = await fetchPostStatus(access.accessToken, post.publishId);
    status = s.status;
    failReason = s.failReason;
  } catch (err) {
    if (err instanceof TikTokApiError && err.code === "invalid_publish_id") {
      status = "FAILED";
      failReason = err.code;
    } else {
      return view(post);
    }
  }

  const gone = isTerminal(status) && (await deleteMedia(post.mediaUrl));
  const updated = await prisma.tikTokPost.update({
    where: { id: post.id },
    data: { status, failReason, ...(gone ? { mediaUrl: null } : {}) },
  });
  return view(updated);
}

/** Recent posts for the page, settling any that were left in progress. */
export async function loadRecentPosts(userId: string, take = 5): Promise<PostView[]> {
  const rows = await prisma.tikTokPost.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
  });
  // Older posts that still hold a file (a deletion that failed earlier) get
  // another pass too, even though they are no longer shown.
  const shown = new Set(rows.map((r) => r.id));
  const leftovers = await prisma.tikTokPost.findMany({
    where: { userId, mediaUrl: { not: null }, id: { notIn: [...shown] } },
    take: 20,
  });
  await Promise.all(leftovers.map((r) => settlePost(r)));
  return Promise.all(rows.map((r) => (isTerminal(r.status) && !r.mediaUrl ? view(r) : settlePost(r))));
}
