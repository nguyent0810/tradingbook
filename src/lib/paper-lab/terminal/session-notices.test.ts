import { describe, expect, it } from "vitest";
import { collectDisplayStrings, findInternalCodes } from "@/lib/terminal/display-strings";
import {
  FACTOR_UNKNOWN_LABEL,
  UNADJUSTED_REASON_FALLBACK,
  UNNAMED_AGENT_LABEL,
  buildArenaSessionNotices,
  type ArenaSessionHealthDto,
} from "./session-notices";

const SESSION = "2026-12-23";

const FULL: ArenaSessionHealthDto = {
  sessionDate: SESSION,
  universeMode: "free",
  decisionsNotWritten: [
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "HPG" },
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "FPT" },
    { agentSlug: "dong_luong", agentName: null, symbol: "VNM" },
  ],
  positionsNotAdjusted: [
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "MWG", positionId: "p1", factor: 0.03, why: "factor_out_of_range" },
    { agentSlug: "dong_luong", agentName: "Động lượng", symbol: "SSI", positionId: "p2", factor: null, why: "adjustment_unknown" },
    { agentSlug: "dong_luong", agentName: "Động lượng", symbol: "VCB", positionId: "p3", factor: 0.8, why: "a_reason_added_later" },
  ],
};

describe("buildArenaSessionNotices", () => {
  it("phiên bình thường không có gì để báo", () => {
    expect(buildArenaSessionNotices(null)).toBeNull();
    expect(buildArenaSessionNotices({ sessionDate: SESSION })).toBeNull();
    expect(
      buildArenaSessionNotices({ sessionDate: SESSION, decisionsNotWritten: [], positionsNotAdjusted: [] }),
    ).toBeNull();
  });

  it("tóm tắt cũ thiếu trường được coi là không biết, không phải lỗi", () => {
    expect(
      buildArenaSessionNotices({ sessionDate: SESSION, decisionsNotWritten: null, positionsNotAdjusted: null }),
    ).toBeNull();
  });

  it("phiên thiếu quyết định: đếm theo mã, gom theo tác tử", () => {
    const n = buildArenaSessionNotices({ sessionDate: SESSION, decisionsNotWritten: FULL.decisionsNotWritten });
    expect(n?.unadjusted).toBeNull();
    expect(n?.missingDecisions?.count).toBe(3);
    expect(n?.missingDecisions?.title).toBe("Phiên 23/12/2026 thiếu 3 quyết định");
    expect(n?.missingDecisions?.body).toContain("sau 3 lần chạy");
    expect(n?.missingDecisions?.groups).toEqual([
      { agentKey: "kien-nhan", agentName: "Kiên nhẫn", symbols: ["HPG", "FPT"] },
      { agentKey: "dong_luong", agentName: UNNAMED_AGENT_LABEL, symbols: ["VNM"] },
    ]);
  });

  it("một quyết định lặp lại chỉ đếm một lần", () => {
    const n = buildArenaSessionNotices({
      sessionDate: SESSION,
      decisionsNotWritten: [
        { agentSlug: "a", agentName: "A", symbol: "HPG" },
        { agentSlug: "a", agentName: "A", symbol: "HPG" },
      ],
    });
    expect(n?.missingDecisions?.count).toBe(1);
  });

  it("vị thế chưa điều chỉnh giá: nhãn lý do, hệ số, câu hệ quả", () => {
    const n = buildArenaSessionNotices({ sessionDate: SESSION, positionsNotAdjusted: FULL.positionsNotAdjusted });
    expect(n?.missingDecisions).toBeNull();
    expect(n?.unadjusted?.title).toBe("3 vị thế đứng ngoài phiên 23/12/2026");
    expect(n?.unadjusted?.consequence).toContain("không kiểm cắt lỗ");
    expect(n?.unadjusted?.rows).toEqual([
      { key: "p1", agentName: "Kiên nhẫn", symbol: "MWG", factorLabel: "0,0300", reasonLabel: "Hệ số điều chỉnh ngoài khoảng 0,05–20" },
      {
        key: "p2",
        agentName: "Động lượng",
        symbol: "SSI",
        factorLabel: FACTOR_UNKNOWN_LABEL,
        reasonLabel: "Chưa xác định được mã có điều chỉnh giá hay không",
      },
      { key: "p3", agentName: "Động lượng", symbol: "VCB", factorLabel: "0,8000", reasonLabel: UNADJUSTED_REASON_FALLBACK },
    ]);
  });

  it("chú thích theo tác tử cho bảng xếp hạng", () => {
    const n = buildArenaSessionNotices(FULL);
    expect(n?.agentNotes["kien-nhan"]).toEqual([
      "Kết quả phiên 23/12/2026 không gồm quyết định trên HPG, FPT.",
      "Phiên 23/12/2026 có vị thế chưa điều chỉnh giá: MWG.",
    ]);
    expect(n?.agentNotes["dong_luong"]).toEqual([
      "Kết quả phiên 23/12/2026 không gồm quyết định trên VNM.",
      "Phiên 23/12/2026 có vị thế chưa điều chỉnh giá: SSI, VCB.",
    ]);
    expect(n?.agentNotes["khac"]).toBeUndefined();
  });

  it("ngày phiên hỏng không làm vỡ câu", () => {
    const n = buildArenaSessionNotices({ ...FULL, sessionDate: "không phải ngày" });
    expect(n?.sessionLabel).toBe("gần nhất");
    expect(n?.missingDecisions?.title).toBe("Phiên gần nhất thiếu 3 quyết định");
  });

  it("không chuỗi hiển thị nào mang mã nội bộ, slug hay ngày ISO", () => {
    // `agentKey`/`key` và khoá của `agentNotes` là khoá tra cứu, không in ra.
    const n = buildArenaSessionNotices(FULL)!;
    const shown = collectDisplayStrings(
      { ...n, agentNotes: Object.values(n.agentNotes) },
      new Set(["agentKey", "key"]),
    );
    expect(shown.length).toBeGreaterThan(15);
    expect(findInternalCodes(shown)).toEqual([]);
    expect(shown.filter((s) => /dong_luong|kien-nhan|adjustment_unknown/.test(s.value))).toEqual([]);
  });
});
