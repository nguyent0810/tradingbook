import { cacheLife, cacheTag } from "next/cache";
import type { BreadthContext } from "@/lib/market/breadth-context";
import { readBreadthContext } from "@/lib/market/read-breadth-context";

export type BreadthContextResult = {
  data: BreadthContext | null;
  /** The real failure text when the read threw — distinct from "no data yet". */
  error: string | null;
};

/**
 * Reads a year of daily closes for VN-Index and every active symbol, and
 * measures the multi-axis backdrop at the latest index session. Cached and
 * refreshed with the daily scan: the inputs only change when new bars land.
 */
export async function loadBreadthContextCached(): Promise<BreadthContextResult> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 });
  cacheTag("daily-scan");
  const { prisma } = await import("@/lib/prisma");
  try {
    return { data: await readBreadthContext(prisma), error: null };
  } catch (e) {
    console.error("[load-breadth-context] failed:", e);
    return {
      data: null,
      error: "loadBreadthContextCached() thất bại (indexDailyBar / stockDailyBar): " + String(e),
    };
  }
}
