import type { PrismaClient } from "@/generated/prisma/client";
import { toSessionCommentaryView, type SessionCommentaryView } from "./commentary-view";

/**
 * Read side of Nhận định phiên (#31), for pages. Reads the stored row only:
 * this module must never import a provider (guard test checks the graph).
 */
export async function loadLatestSessionCommentary(
  prisma: PrismaClient
): Promise<{ data: SessionCommentaryView | null; error: string | null }> {
  try {
    const row = await prisma.sessionCommentary.findFirst({
      orderBy: { sessionDate: "desc" },
      select: { sessionDate: true, text: true, source: true },
    });
    return { data: row ? toSessionCommentaryView(row) : null, error: null };
  } catch (e) {
    console.error("[dashboard] session commentary load failed:", e);
    return {
      data: null,
      error: "prisma.sessionCommentary.findFirst thất bại: " + String(e),
    };
  }
}
