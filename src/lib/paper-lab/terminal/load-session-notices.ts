import type { PrismaClient } from "@/generated/prisma/client";
import { loadPaperLabSessionStatus } from "@/lib/paper-lab/queries/load-session-status";
import { buildArenaSessionNotices, type ArenaSessionNotices } from "./session-notices";

/**
 * Chú thích về phiên cho trang Đấu trường, từ dữ liệu thật.
 *
 * Đây là phần thêm vào trang, không phải phần chính: nếu truy vấn hỏng thì trả
 * `null` (không vẽ gì) và ghi log, để một lỗi ở đây không làm hỏng bảng xếp
 * hạng. `null` cũng là kết quả của một phiên bình thường và của một phiên chạy
 * bằng mã cũ (mọi trường mới đều vắng).
 */
export async function loadArenaSessionNotices(
  prisma: PrismaClient,
  load: typeof loadPaperLabSessionStatus = loadPaperLabSessionStatus,
): Promise<ArenaSessionNotices | null> {
  try {
    return buildArenaSessionNotices(await load(prisma));
  } catch (e) {
    console.error("[paper-lab] loadPaperLabSessionStatus() failed:", e);
    return null;
  }
}
