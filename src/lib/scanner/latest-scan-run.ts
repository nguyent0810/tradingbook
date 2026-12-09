import type { PrismaClient } from "@/generated/prisma/client";
import { isSmokeDailyScanRunNotes } from "@/lib/scanner/production-smoke-markers";

/**
 * Số lần quét gần nhất được xét khi tìm lần quét THẬT.
 *
 * Các lần quét smoke (`p0dExitHealthSmoke`, `demoSeed`) chạy xen kẽ với lần quét
 * thật, nên "mới nhất" theo `runAt` chưa chắc là cái nên dùng.
 */
const LATEST_SCAN_LOOKBACK = 30;

/**
 * Id của lần quét THẬT gần nhất — đã loại các lần quét smoke.
 *
 * **Mọi** nơi cần "lần quét gần nhất" phải đi qua đây. Đọc thẳng
 * `dailyScanRun.findFirst({ orderBy: { runAt: "desc" } })` sẽ lấy trúng một lần
 * quét smoke nếu nó mới hơn, và khi đó màn hình (dùng hàm này) với server action
 * ghi lệnh (nếu đọc thô) sẽ nói về HAI lần quét khác nhau — đúng kiểu lệch mà
 * bản thiết kế cấm: phán quyết hiển thị và phán quyết được áp phải là một.
 *
 * Chỉ đọc `id` và hai cờ smoke trong `notes`, không join bảng ứng viên.
 *
 * Nhận `prisma` qua tham số chứ không import singleton: có nơi gọi (ví dụ
 * `market-session-snapshot.ts`) cố ý chỉ phụ thuộc KIỂU của Prisma để test thuần
 * không phải dựng `DATABASE_URL`.
 */
export async function findLatestNonSmokeScanRunId(
  prisma: PrismaClient
): Promise<string | null> {
  // Chỉ trích HAI cờ smoke ngay trong Postgres. `notes` chứa cả chẩn đoán
  // Cổng 2 (có thể hàng trăm KB mỗi lần quét); kéo nguyên 30 khối JSON về chỉ
  // để đọc hai boolean từng làm bước này mất ~9 giây trên Neon.
  const recentRuns = await prisma.$queryRaw<{ id: string; notes: unknown }[]>`
    SELECT id,
           jsonb_build_object(
             'p0dExitHealthSmoke', notes -> 'p0dExitHealthSmoke',
             'demoSeed', notes -> 'demoSeed'
           ) AS notes
    FROM daily_scan_runs
    ORDER BY run_at DESC
    LIMIT ${LATEST_SCAN_LOOKBACK}
  `;
  return recentRuns.find((r) => !isSmokeDailyScanRunNotes(r.notes))?.id ?? null;
}
