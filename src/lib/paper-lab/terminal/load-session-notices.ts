import type { PrismaClient } from "@/generated/prisma/client";
import { loadPaperLabSessionStatus } from "@/lib/paper-lab/queries/load-session-status";
import { buildArenaSessionNotices, type ArenaSessionNotices } from "./session-notices";

export type ArenaSessionNoticesResult = {
  /** `null`: phiên không có gì để báo (hoặc không đọc được — xem `error`). */
  notices: ArenaSessionNotices | null;
  /**
   * Khác `null` khi truy vấn HỎNG. Hai trường hợp `notices: null` phải tách
   * được nhau: "không có gì để báo" thì trang không vẽ gì; "không đọc được" thì
   * trang nói ra, vì im lặng đúng hôm có phiên thiếu quyết định là tệ hơn một
   * băng lỗi.
   */
  error: string | null;
};

export const SESSION_STATUS_LABEL = "loadPaperLabSessionStatus()";

/**
 * Chú thích về phiên cho trang Đấu trường, từ dữ liệu thật. Không bao giờ ném
 * lỗi: một truy vấn hỏng ở đây không được làm hỏng bảng xếp hạng.
 */
export async function loadArenaSessionNotices(
  prisma: PrismaClient,
  load: typeof loadPaperLabSessionStatus = loadPaperLabSessionStatus,
): Promise<ArenaSessionNoticesResult> {
  try {
    return { notices: buildArenaSessionNotices(await load(prisma)), error: null };
  } catch (e) {
    console.error(`[paper-lab] ${SESSION_STATUS_LABEL} failed:`, e);
    return { notices: null, error: `${SESSION_STATUS_LABEL} → ${String(e)}` };
  }
}
