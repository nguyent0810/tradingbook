import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requestUserId } from "@/lib/api-keys";
import { loadRecentPosts, settlePost } from "@/lib/tiktok/posts";

/** Current status of one of the user's own posts (or the recent ones), refreshed from TikTok. */
export async function GET(request: Request) {
  const userId = await requestUserId(request);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const id = new URL(request.url).searchParams.get("id");
  // Without an id: the user's recent posts, each brought up to date.
  if (!id) return NextResponse.json({ posts: await loadRecentPosts(userId) });

  const post = await prisma.tikTokPost.findFirst({ where: { id, userId } });
  if (!post) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({ post: await settlePost(post) });
}
