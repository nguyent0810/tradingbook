import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { settlePost } from "@/lib/tiktok/posts";

/** Current status of one of the user's own posts, refreshed from TikTok. */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const post = await prisma.tikTokPost.findFirst({ where: { id, userId: session.userId } });
  if (!post) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({ post: await settlePost(post) });
}
