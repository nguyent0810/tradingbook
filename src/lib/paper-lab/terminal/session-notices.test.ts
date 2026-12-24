import { describe, expect, it } from "vitest";
import { collectDisplayStrings, findInternalCodes } from "@/lib/terminal/display-strings";
import {
  FACTOR_UNKNOWN_LABEL,
  UNADJUSTED_REASON_FALLBACK,
  UNNAMED_AGENT_LABEL,
  buildArenaSessionNotices,
  type ArenaSessionStatusInput,
} from "./session-notices";

const SESSION = "2026-12-23";
type ArenaLatestSession = NonNullable<ArenaSessionStatusInput["latest"]>;

/** Phiên có đủ trường và không có gì để báo. */
const QUIET: ArenaLatestSession = {
  sessionDate: SESSION,
  decisionsNotWritten: [],
  positionsNotAdjusted: [],
  corporateActionsApplied: [],
};
const of = (latest: Partial<ArenaLatestSession>): ArenaSessionStatusInput => ({ latest: { ...QUIET, ...latest }, agents: [] });

const FULL_LATEST: ArenaLatestSession = {
  ...QUIET,
  decisionsNotWritten: [
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "HPG" },
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "FPT" },
    // BE trả tên null khi không còn tác tử nào mang slug đó.
    { agentSlug: "dong_luong", agentName: null, symbol: "VNM" },
  ],
  positionsNotAdjusted: [
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "MWG", positionId: "p1", factor: 0.03, why: "factor_out_of_range", valuation: null, markKvnd: null },
    { agentSlug: "dong_luong", agentName: "Động lượng", symbol: "SSI", positionId: "p2", factor: null, why: "adjustment_unknown", valuation: null, markKvnd: null },
    { agentSlug: "dong_luong", agentName: "Động lượng", symbol: "VCB", positionId: "p3", factor: 0.8, why: "a_reason_added_later" as never, valuation: null, markKvnd: null },
  ],
};
const FULL: ArenaSessionStatusInput = { latest: FULL_LATEST, agents: [] };

const WITH_MONEY: ArenaSessionStatusInput = {
  latest: {
    ...QUIET,
    corporateActionsApplied: [
      { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "FPT", positionId: "c1", factor: 0.8, source: "adjusted_prices", quantityBefore: 2400, quantityAfter: 3000, cashVnd: 0, fractionRealizedVnd: 0 },
      { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "MWG", positionId: "c2", factor: 0.6, source: "adjusted_prices", quantityBefore: 1, quantityAfter: 1, cashVnd: 60000, fractionRealizedVnd: 39000 },
      { agentSlug: "dong_luong", agentName: "Động lượng", symbol: "SSI", positionId: "c3", factor: 0.9, source: "adjusted_prices", quantityBefore: 100, quantityAfter: 111, cashVnd: 3400, fractionRealizedVnd: null },
    ],
  },
  agents: [
    { agentSlug: "kien-nhan", agentName: "Kiên nhẫn", fractionRealizedVnd: 39000, realizedPnlVnd: 4_239_000, realizedFromTradesVnd: 4_200_000, performanceSession: SESSION },
    { agentSlug: "dong_luong", agentName: "Động lượng", fractionRealizedVnd: 0, realizedPnlVnd: -1_500_000, realizedFromTradesVnd: -1_500_000, performanceSession: SESSION },
    { agentSlug: "cio", agentName: "CIO", fractionRealizedVnd: 12, realizedPnlVnd: null, realizedFromTradesVnd: null, performanceSession: null },
    { agentSlug: "lo", agentName: "Lỗ", fractionRealizedVnd: -2500, realizedPnlVnd: -102_500, realizedFromTradesVnd: -100_000, performanceSession: null },
  ],
};

describe("lãi/lỗ đã thực hiện tách theo nguồn", () => {
  const n = buildArenaSessionNotices(WITH_MONEY)!;

  it("chỉ tác tử có phần lẻ khác 0 và đủ hai số mới được tách", () => {
    expect(Object.keys(n.agentRealized).sort()).toEqual(["kien-nhan", "lo"]);
  });

  it("ba số hiện nguyên đồng và cộng lại đúng", () => {
    const r = n.agentRealized["kien-nhan"];
    expect(r.totalLabel).toBe("+4.239.000 ₫");
    expect(r.fromTradesLabel).toBe("+4.200.000 ₫");
    expect(r.fromFractionLabel).toBe("+39.000 ₫");
    expect(r.fromTradesVnd + r.fromFractionVnd).toBe(r.totalVnd);
    expect(r.asOfLabel).toBe("tính đến phiên 23/12/2026");
  });

  it("phần lẻ âm giữ dấu; không biết phiên thì không ghi phiên", () => {
    const r = n.agentRealized["lo"];
    expect(r.fromFractionLabel).toBe("-2.500 ₫");
    expect(r.asOfLabel).toBe("");
  });

  it("chỉ có số tiền mà phiên không có gì khác vẫn dựng được", () => {
    expect(n.missingDecisions).toBeNull();
    expect(n.unadjusted).toBeNull();
    expect(n.agentNotes).toEqual({});
  });

  it("vị thế đã quy đổi: số lượng, tiền phần lẻ, phần ghi nhận lãi/lỗ", () => {
    expect(n.agentAdjustments["kien-nhan"]).toEqual([
      { key: "c1", symbol: "FPT", quantityLabel: "2.400 → 3.000 cổ phiếu", cashLabel: "Không có phần lẻ", realizedLabel: null },
      {
        key: "c2",
        symbol: "MWG",
        quantityLabel: "1 → 1 cổ phiếu",
        cashLabel: "Nhận 60.000 ₫ cho phần lẻ",
        realizedLabel: "trong đó ghi nhận lãi/lỗ +39.000 ₫",
      },
    ]);
    // Tóm tắt cũ không có fractionRealizedVnd: không đoán là 0, chỉ không ghi.
    expect(n.agentAdjustments["dong_luong"][0].realizedLabel).toBeNull();
  });
});

describe("buildArenaSessionNotices", () => {
  it("phiên bình thường không có gì để báo", () => {
    expect(buildArenaSessionNotices(null)).toBeNull();
    expect(buildArenaSessionNotices({ latest: null, agents: [] })).toBeNull();
    expect(buildArenaSessionNotices(of({}))).toBeNull();
  });

  it("tóm tắt cũ thiếu trường được coi là không biết, không phải lỗi", () => {
    // Đúng như production ngày 24/12: mọi trường mới đều null.
    expect(
      buildArenaSessionNotices(
        of({
          decisionsNotWritten: null,
          positionsNotAdjusted: null,
          corporateActionsApplied: null,
        }),
      ),
    ).toBeNull();
  });

  it("phiên thiếu quyết định: đếm theo mã, gom theo tác tử", () => {
    const n = buildArenaSessionNotices(of({ decisionsNotWritten: FULL_LATEST.decisionsNotWritten }));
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
    const n = buildArenaSessionNotices(
      of({
        decisionsNotWritten: [
          { agentSlug: "a", agentName: "A", symbol: "HPG" },
          { agentSlug: "a", agentName: "A", symbol: "HPG" },
        ],
      }),
    );
    expect(n?.missingDecisions?.count).toBe(1);
  });

  it("vị thế chưa điều chỉnh giá: nhãn lý do, hệ số, câu hệ quả", () => {
    const n = buildArenaSessionNotices(of({ positionsNotAdjusted: FULL_LATEST.positionsNotAdjusted }));
    expect(n?.missingDecisions).toBeNull();
    expect(n?.unadjusted?.title).toBe("3 vị thế đứng ngoài phiên 23/12/2026");
    expect(n?.unadjusted?.consequence).toContain("không kiểm cắt lỗ");
    expect(n?.unadjusted?.rows).toEqual([
      {
        key: "p1",
        agentName: "Kiên nhẫn",
        symbol: "MWG",
        factorLabel: "0,0300",
        reasonLabel: "Hệ số điều chỉnh ngoài khoảng 0,05–20",
        valuationLabel: null,
        markLabel: null,
      },
      {
        key: "p2",
        agentName: "Động lượng",
        symbol: "SSI",
        factorLabel: FACTOR_UNKNOWN_LABEL,
        reasonLabel: "Chưa xác định được mã có điều chỉnh giá hay không",
        valuationLabel: null,
        markLabel: null,
      },
      {
        key: "p3",
        agentName: "Động lượng",
        symbol: "VCB",
        factorLabel: "0,8000",
        reasonLabel: UNADJUSTED_REASON_FALLBACK,
        valuationLabel: null,
        markLabel: null,
      },
    ]);
  });

  it("vị thế được định giá ước tính: nói rõ cách ước tính, giá dùng, và NAV của tác tử là ước tính", () => {
    const n = buildArenaSessionNotices(
      of({
        positionsNotAdjusted: [
          { agentSlug: "a", agentName: "A", symbol: "SSI", positionId: "p1", factor: null, why: "adjustment_unknown", valuation: "carried_forward", markKvnd: 30.44 },
          { agentSlug: "a", agentName: "A", symbol: "VCB", positionId: "p2", factor: 0.8, why: "less_than_one_share", valuation: "pre_adjustment_basis", markKvnd: 91.5 },
          { agentSlug: "b", agentName: "B", symbol: "HPG", positionId: "p3", factor: 0.8, why: "less_than_one_share", valuation: null, markKvnd: 12 },
          { agentSlug: "c", agentName: "C", symbol: "FPT", positionId: "p4", factor: 0.8, why: "less_than_one_share", valuation: "a_kind_added_later" as never, markKvnd: null },
        ],
      }),
    )!;
    const rows = n.unadjusted!.rows;
    expect(rows[0]).toMatchObject({ valuationLabel: "Ước tính: giữ nguyên giá của phiên trước", markLabel: "30,44 nghìn ₫" });
    expect(rows[1]).toMatchObject({ valuationLabel: "Ước tính: giá đóng cửa quy về giá cũ của vị thế", markLabel: "91,50 nghìn ₫" });
    // Không có cách định giá thì giá đi kèm cũng không được in.
    expect(rows[2]).toMatchObject({ valuationLabel: null, markLabel: null });
    expect(rows[3]).toMatchObject({ valuationLabel: "Ước tính", markLabel: null });
    expect(n.agentNotes["a"]).toEqual([
      "Phiên 23/12/2026 có vị thế chưa điều chỉnh giá: SSI, VCB. Giá trị các vị thế này, và vì thế NAV của tác tử ở phiên đó, là ước tính.",
    ]);
    expect(n.agentNotes["b"]).toEqual(["Phiên 23/12/2026 có vị thế chưa điều chỉnh giá: HPG."]);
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
    const n = buildArenaSessionNotices(of({ ...FULL_LATEST, sessionDate: "không phải ngày" }));
    expect(n?.sessionLabel).toBe("gần nhất");
    expect(n?.missingDecisions?.title).toBe("Phiên gần nhất thiếu 3 quyết định");
  });

  it("không chuỗi hiển thị nào mang mã nội bộ, slug hay ngày ISO", () => {
    // `agentKey`/`key` và khoá của `agentNotes` là khoá tra cứu, không in ra.
    const n = buildArenaSessionNotices({ ...WITH_MONEY, latest: { ...FULL_LATEST, ...WITH_MONEY.latest! , decisionsNotWritten: FULL_LATEST.decisionsNotWritten, positionsNotAdjusted: FULL_LATEST.positionsNotAdjusted } })!;
    const shown = collectDisplayStrings(
      {
        ...n,
        agentNotes: Object.values(n.agentNotes),
        agentRealized: Object.values(n.agentRealized),
        agentAdjustments: Object.values(n.agentAdjustments),
      },
      new Set(["agentKey", "key"]),
    );
    expect(shown.length).toBeGreaterThan(25);
    expect(findInternalCodes(shown)).toEqual([]);
    expect(shown.filter((s) => /dong_luong|kien-nhan|adjustment_unknown/.test(s.value))).toEqual([]);
  });
});
