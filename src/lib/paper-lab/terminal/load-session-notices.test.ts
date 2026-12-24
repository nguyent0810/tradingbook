import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { PaperLabSessionStatus } from "@/lib/paper-lab/queries/load-session-status";
import { loadArenaSessionNotices } from "./load-session-notices";

const prisma = {} as PrismaClient;

/** Đúng những gì production trả về ngày 24/12/2026: phiên 23/12 chạy bằng mã cũ. */
const PRODUCTION_TODAY: PaperLabSessionStatus = {
  latest: {
    sessionDate: "2026-12-23",
    finishedAt: "2026-12-23T19:41:00.000Z",
    universeMode: null,
    decisionsNotWritten: null,
    decisionWriteFailures: null,
    gaveUp: null,
    positionsNotAdjusted: null,
    corporateActionsApplied: null,
  },
  waiting: null,
  agents: [
    { agentSlug: "cio", agentName: "CIO", fractionRealizedVnd: 0, realizedPnlVnd: null, realizedFromTradesVnd: null, performanceSession: null },
    { agentSlug: "swing-trader", agentName: "Swing Trader", fractionRealizedVnd: 0, realizedPnlVnd: -4_600_000, realizedFromTradesVnd: -4_600_000, performanceSession: "2026-12-23" },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe("loadArenaSessionNotices", () => {
  it("với dữ liệu production hôm nay (mọi trường mới null) trang không vẽ thêm gì", async () => {
    expect(await loadArenaSessionNotices(prisma, async () => PRODUCTION_TODAY)).toEqual({ notices: null, error: null });
  });

  it("chưa có phiên nào hoàn tất: không vẽ gì", async () => {
    expect(await loadArenaSessionNotices(prisma, async () => ({ latest: null, waiting: null, agents: [] }))).toEqual({
      notices: null,
      error: null,
    });
  });

  it("truy vấn hỏng: không ném lỗi ra trang, ghi log, và báo lỗi — khác với 'không có gì để báo'", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await loadArenaSessionNotices(prisma, async () => {
      throw new Error("connection refused");
    });
    expect(out.notices).toBeNull();
    expect(out.error).toBe("loadPaperLabSessionStatus() → Error: connection refused");
    expect(log).toHaveBeenCalledOnce();
  });

  it("phiên có điều phải báo: dựng chú thích từ đúng giá trị BE trả về", async () => {
    const out = await loadArenaSessionNotices(prisma, async () => ({
      ...PRODUCTION_TODAY,
      latest: {
        ...PRODUCTION_TODAY.latest!,
        universeMode: "free",
        decisionsNotWritten: [{ agentSlug: "swing-trader", agentName: "Swing Trader", symbol: "HPG" }],
        decisionWriteFailures: 3,
        gaveUp: true,
        positionsNotAdjusted: [],
        corporateActionsApplied: [],
      },
    }));
    expect(out.error).toBeNull();
    expect(out.notices?.missingDecisions?.title).toBe("Phiên 23/12/2026 thiếu 1 quyết định");
    expect(out.notices?.unadjusted).toBeNull();
  });
});
