import "server-only";
import { prisma } from "@/lib/prisma";
import { disconnect } from "./account";
import { deleteMedia } from "./posts";

/**
 * Everything TikTok-related that lives outside the user's own rows: the grant
 * at TikTok and any uploaded file still in storage. Called before the account
 * is deleted. Never throws — account deletion must not be blocked by TikTok.
 */
export async function purgeTikTokData(userId: string): Promise<void> {
  try {
    const pending = await prisma.tikTokPost.findMany({
      where: { userId, mediaUrl: { not: null } },
      select: { mediaUrl: true },
    });
    await Promise.all(pending.map((p) => deleteMedia(p.mediaUrl)));
    await disconnect(userId);
  } catch {
    // Rows cascade with the user; tokens are useless once deleted.
  }
}
