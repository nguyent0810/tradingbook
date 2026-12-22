import { collectDisplayStrings, findInternalCodes } from "@/lib/terminal/display-strings";
import { describe, expect, it } from "vitest";
import type {
  DecisionCockpitDto,
  VerdictUxLevel,
} from "@/lib/dashboard/decision-cockpit-dto";
import type { SurfacedCandidateHealthView } from "@/lib/setup-health/prepare-surfaced-health-view";
import type { TradeSuggestion, TradeSuggestionResult } from "@/lib/trades/trade-suggestion";
import { buildF1ViewModel, type F1ViewModelInput } from "./f1-view-model";

function provenance<T>(value: T, p: "real" | "derived" | "gap" = "real") {
  return { value, provenance: p as never };
}

function cockpit(over: Partial<DecisionCockpitDto> = {}): DecisionCockpitDto {
  const base = {
    verdict: {
      uxLevel: provenance<VerdictUxLevel>("PROBE"),
      persistedLevel: provenance("PROBE"),
      headline: provenance("Thăm dò khối lượng nhỏ"),
      subtitle: provenance(""),
      persistedLevelNote: provenance("giới hạn thăm dò"),
      explanation: provenance("Độ rộng thị trường suy yếu."),
      allocation: provenance("20-40%"),
      perTradeGuidance: provenance("0,5%"),
      confidenceBand: provenance("medium"),
      gate1Resolution: {
        canonical: "WARNING",
        source: "scan_run",
        scanGate1: "PASS",
        liveRegimeGate1: "WARNING",
        mismatch: true,
        liveOverrideApplied: true,
        note: "Chế độ trực tiếp xấu hơn lần quét.",
      },
    },
    gateFunnel: {
      gate1Level: "WARNING",
      qualifiedCountA: 3,
      qualifiedCountB: 2,
      qualifiedTotal: 5,
      surfacedCountA: 3,
      surfacedCountB: 0,
      surfacedTotal: 3,
      suppressedCountA: 0,
      suppressedCountB: 2,
      suppressedTotal: 2,
    },
    evidence: [
      { id: "e1", label: "VNINDEX vs MA50", display: "+3,5%", provenance: "real" },
      { id: "e2", label: "Độ rộng", display: "42%", provenance: "derived", hint: "dưới ngưỡng 50%" },
    ],
    opportunity: {
      mode: "candidates",
      candidates: [
        {
          candidateId: "c1",
          symbol: "FPT",
          quality: "A",
          ladderStage: "tier_a",
          healthLevel: "HEALTHY",
          healthSummary: null,
          primaryReasons: [],
          rankSummary: null,
          rsDiagnostic: null,
          actionHint: "Chờ về vùng mua",
          provenance: "real",
          rankScore: 92.4,
        },
        {
          candidateId: "c2",
          symbol: "VCB",
          quality: "B",
          ladderStage: "tier_b",
          healthLevel: "WARNING",
          healthSummary: null,
          primaryReasons: [],
          rankSummary: null,
          rsDiagnostic: null,
          actionHint: "Chờ nến xác nhận",
          provenance: "real",
          rankScore: 79.2,
        },
      ],
      nearMiss: [
        {
          symbol: "SSI",
          terminalCategory: "RS20 chưa đủ ngưỡng",
          terminalCode: "RS20_LOW",
          ladderStage: "watch",
          executionStatus: "WAIT",
          executionStatusLabel: "Gần thiết lập, chưa xác thực",
          waitFor: "RS20 ≥ 6",
          distanceToZonePct: -1.8,
          rsDiagnostic: null,
          actionHint: "",
          provenance: "real",
          partialPipelineScore: 310,
        },
      ],
      emptyReason: null,
    },
    ladder: [],
    setupQualityLadder: { stages: [], totalClassified: 0, summary: "" },
    tomorrow: {
      watchSymbols: provenance(["FPT"]),
      watchNote: provenance(null),
      watchReasons: { FPT: "Chờ về 133,5–136,8" },
      triggerLine: provenance("Vào khi giá về vùng mua."),
      avoidLine: provenance("Không đuổi giá."),
    },
    actionableDiagnostics: { blockers: [], maxShown: 3, emptyReason: null },
    blockers: [
      {
        severity: "market_off",
        title: "Độ rộng suy yếu",
        meaning: "42% mã trên MA20",
        count: 1,
        sampleSymbols: [],
        waitFor: "",
        provenance: "real",
      },
    ],
    scanRunId: "run_4182",
    rsNearMissWatchlist: {
      title: "",
      subtitle: "",
      disclaimerLines: [],
      actionHint: "",
      rows: [],
      emptyReason: null,
    },
  };
  return { ...base, ...over } as unknown as DecisionCockpitDto;
}

function candidate(over: Partial<SurfacedCandidateHealthView>): SurfacedCandidateHealthView {
  return {
    id: "c1",
    symbolKey: "FPT",
    symbolId: "sym_fpt",
    close: 138.2,
    pullbackZoneLow: 133.5,
    pullbackZoneHigh: 136.8,
    stopLevel: 129.4,
    healthScore: 88,
    ...over,
  } as unknown as SurfacedCandidateHealthView;
}

/**
 * Gợi ý lệnh của FPT đúng hình dạng bộ dựng trả về. Số CỐ Ý khác hàng thô của bộ
 * quét (vùng 133,5–136,8, cắt lỗ 129,4), để một hàng còn đọc hàng thô sẽ trượt.
 * Tính tay, bước giá HOSE 0,1 trên 50 nghìn: vùng vào 134,0–136,5 (đã siết, làm
 * tròn); vùng SL 128,1 (tối thiểu khả thi) tới 129,3 (cấu trúc 129,4 làm tròn
 * xuống); R gộp = 136,5 − 128,1 = 8,4; giá 2R (lãi sau phí = 2 × R ròng) là 153,6.
 */
function fptSuggestion(over: Partial<TradeSuggestion> = {}): TradeSuggestionResult {
  return {
    ok: true,
    suggestion: {
      asOfSession: "2026-08-25",
      setupSession: "2026-08-25",
      sessionsSinceSetup: 0,
      exchange: "HOSE",
      exchangeAssumed: false,
      entryZone: { low: 134.0, high: 136.5 },
      stopZone: { structural: 129.3, minFeasible: 128.1, low: 128.1, high: 129.3 },
      r: { perShareGross: 8.4, perShareNet: 8.8 },
      targets: [
        { r: 1, price: 145.0, nearestResistance: 141.2, resistanceBelow: true },
        { r: 2, price: 153.6, nearestResistance: 141.2, resistanceBelow: true },
        { r: 3, price: 162.2, nearestResistance: 141.2, resistanceBelow: true },
      ],
      size: null,
      reasons: [],
      // Đã sắp cao → chú ý → thông tin, đúng như bộ dựng trả về.
      risks: [
        { code: "gap_through_stop", severity: "high", text: "Một phiên giảm sàn đi xuyên vùng SL." },
        { code: "regime_warning", severity: "warn", text: "Cổng 1 đang ở mức cảnh báo." },
        { code: "settlement_lockup", severity: "info", text: "T+2,5." },
      ],
      evidence: { status: "UNVALIDATED", prospectiveN: 12, checkpointN: 100 },
      ...over,
    },
  };
}

function input(over: Partial<F1ViewModelInput> = {}): F1ViewModelInput {
  return {
    cockpit: cockpit(),
    candidates: [
      candidate({}),
      candidate({ id: "c2", symbolKey: "VCB", symbolId: "sym_vcb", close: 91.5, healthScore: 76 }),
    ],
    suggestionBySetupId: new Map([["c1", fptSuggestion()]]),
    prospectiveN: 12,
    rsDiagnosticsBySymbol: {
      FPT: { rs20SpreadPct: 18.6 } as never,
      VCB: { rs20SpreadPct: 3.1 } as never,
    },
    sparkBySymbolId: new Map([
      ["sym_fpt", [130, 132, 136, 138.2]],
      ["sym_vcb", [92, 91.9, 91.5]],
    ]),
    liveGate1: { level: "WARNING", error: null },
    vnindexHistory: [
      { date: "2026-08-24", close: 1273.88 },
      { date: "2026-08-25", close: 1284.62 },
    ],
    vnindexHistoryError: null,
    watchItems: [{ symbol: "FPT", symbolId: "sym_fpt", lifecycleStatus: "READY" }],
    // Khoá phải là `symbolId`, đúng như `buildLatestCloseBySymbol()` dựng ra.
    // Fixture cũ dùng mã "FPT" nên test vẫn xanh trong khi màn thật luôn ra "—".
    latestCloseBySymbolId: new Map([["sym_fpt", 138.2]]),
    watchTruncated: false,
    universeScanned: 1605,
    statusFilterPassed: 1240,
    tradabilityPassed: 612,
    ...over,
  };
}

describe("phán quyết", () => {
  it("dùng token phán quyết dùng chung — cùng màu với ô ở thanh trạng thái", () => {
    for (const [level, color, code] of [
      ["NO_TRADE", "var(--tm-down)", "NO-TRADE"],
      ["PROBE", "var(--tm-accent)", "PROBE"],
      ["TRADE", "var(--tm-up)", "TRADE"],
    ] as const) {
      const dto = cockpit();
      dto.verdict.uxLevel = provenance<VerdictUxLevel>(level) as never;
      const model = buildF1ViewModel(input({ cockpit: dto }));
      expect(model.verdict.color).toBe(color);
      expect(model.verdict.code).toBe(code);
    }
  });

  it("giữ nguyên phân bổ và rủi ro/lệnh từ DTO, không tự chế", () => {
    const model = buildF1ViewModel(input());
    expect(model.verdict.allocation).toBe("20-40%");
    expect(model.verdict.perTrade).toBe("0,5%");
  });

  it("dịch dải điều kiện đầu vào sang nhãn tiếng Việt (không phải xác suất thắng)", () => {
    expect(buildF1ViewModel(input()).verdict.confidenceLabel).toBe("Một phần");
  });

  it("luôn kèm trạng thái chưa kiểm chứng N/100 cạnh phán quyết", () => {
    expect(buildF1ViewModel(input()).verdict.evidence.label).toMatch(/^Chưa kiểm chứng \(/);
  });

  it("KHÔNG trình bày phán quyết khi Cổng 1 trực tiếp chưa đo được", () => {
    // DTO vẫn có phán quyết PROBE vì hàm nạp chế độ trả WARNING mặc định khi
    // thiếu bar — nhưng đó không phải phép đo, nên F1 không được khoe nó.
    const model = buildF1ViewModel(
      input({ liveGate1: { level: null, error: "chỉ có 31 bar VNINDEX, cần tối thiểu 50" } })
    );

    expect(model.verdict.untrusted).not.toBeNull();
    expect(model.verdict.code).toBe("—");
    expect(model.verdict.allocation).toBe("—");
    expect(model.verdict.perTrade).toBe("—");
    expect(model.verdict.confidenceBars).toBe(0);
    expect(model.verdict.provenance).toBe("gap");
    expect(model.verdict.untrusted?.reason).toContain("31 bar VNINDEX");

    // Màu cũng không được khẳng định: mã là "—" mà panel vẫn mang màu/nền đỏ của
    // NO_TRADE thì màu đang nói một kết luận rủi ro ở nơi chưa đo được gì. Hai
    // trạng thái dẫn tới hai hành động khác nhau, phải trông khác nhau.
    expect(model.verdict.color).not.toBe("var(--tm-down)");
    expect(model.verdict.headBg).not.toBe("var(--tm-head-no-trade)");
    expect(model.verdict.color).toBe("var(--tm-text-faint)");
  });

  it("đo được Cổng 1 thì phán quyết hiện bình thường", () => {
    expect(buildF1ViewModel(input()).verdict.untrusted).toBeNull();
    expect(buildF1ViewModel(input()).verdict.code).toBe("PROBE");
  });
});

describe("Cổng 1", () => {
  it("hiện CẢ HAI giá trị và ghi rõ nguồn chuẩn là trực tiếp khi live xấu hơn", () => {
    const model = buildF1ViewModel(input());
    const byKey = new Map(model.gate1Rows.map((r) => [r.key, r]));

    expect(byKey.get("Cổng 1 · trực tiếp")?.value).toBe("Cảnh báo");
    expect(byKey.get("Cổng 1 · lần quét")?.value).toBe("Đạt");
    expect(byKey.get("Nguồn chuẩn")?.value).toBe("Trực tiếp (xấu hơn)");
    expect(byKey.get("Nguồn chuẩn")?.color).toBe("var(--tm-down)");
  });

  it("PHÁN QUYẾT DÙNG luôn theo mức chuẩn của DTO, không theo mức trực tiếp", () => {
    // Bản đã lưu (FAIL) xấu hơn trực tiếp (ĐẠT) ⇒ chuẩn là FAIL. Nếu panel lấy
    // mức trực tiếp, nó sẽ khoe ĐẠT trong khi phán quyết vẫn tính trên FAIL.
    const dto = cockpit();
    dto.verdict.gate1Resolution = {
      canonical: "FAIL",
      source: "scan_run",
      scanGate1: "FAIL",
      liveRegimeGate1: "PASS",
      mismatch: true,
      liveOverrideApplied: false,
      note: "Phán quyết dùng Gate 1 tại thời điểm quét.",
    };
    const model = buildF1ViewModel(
      input({ cockpit: dto, liveGate1: { level: "PASS", error: null } })
    );
    const byKey = new Map(model.gate1Rows.map((r) => [r.key, r]));
    expect(byKey.get("Phán quyết dùng")?.value).toBe("Không đạt");
    expect(byKey.get("Cổng 1 · trực tiếp")?.value).toBe("Đạt");
  });

  it("chế độ trực tiếp chưa đánh giá được thì hiện gap và nối bằng chứng vào ghi chú", () => {
    const model = buildF1ViewModel(
      input({
        liveGate1: { level: null, error: "chỉ có 31 bar VNINDEX, cần tối thiểu 50" },
      })
    );
    const byKey = new Map(model.gate1Rows.map((r) => [r.key, r]));
    expect(byKey.get("Cổng 1 · trực tiếp")?.value).toBe("—");
    expect(model.gate1Note).toContain("31 bar VNINDEX");
  });

  it("không có Cổng 1 lần quét thì hiện — chứ không đoán", () => {
    const dto = cockpit();
    dto.verdict.gate1Resolution = {
      ...dto.verdict.gate1Resolution,
      scanGate1: null,
      source: "live_regime",
      liveOverrideApplied: false,
      mismatch: false,
    };
    const model = buildF1ViewModel(input({ cockpit: dto }));
    const scanRow = model.gate1Rows.find((r) => r.key === "Cổng 1 · lần quét");
    expect(scanRow?.value).toBe("—");
  });
});

describe("bảng thiết lập A/B", () => {
  it("ghép giá / sức khoẻ từ ứng viên, vùng vào / SL từ gợi ý lệnh", () => {
    // Đổi ở #16: vùng và cắt lỗ trước đây là hàng thô của bộ quét (133,5–136,8 và
    // 129,4). Nay lấy từ Gợi ý lệnh như F2, nên F1 hiện vùng đã làm tròn bước giá,
    // đã cắt vào biên độ, và đáy vùng SL mà R dựa vào.
    const fpt = buildF1ViewModel(input()).setups.find((r) => r.symbol === "FPT");
    expect(fpt).toMatchObject({
      tier: "A",
      rankScore: 92.4,
      close: 138.2,
      zoneLow: 134.0,
      zoneHigh: 136.5,
      stop: 128.1,
      rs20: 18.6,
      healthLabel: "Tốt",
      healthScore: 88,
    });
  });

  it("tính +/- từ hai phiên cuối của sparkline", () => {
    const fpt = buildF1ViewModel(input()).setups.find((r) => r.symbol === "FPT");
    // 138,2 so với 136 → +1,6176…%
    expect(fpt?.changePct).toBeCloseTo(1.6176, 3);
  });

  it("thiếu lịch sử giá thì +/- là gap, không phải 0", () => {
    const model = buildF1ViewModel(input({ sparkBySymbolId: new Map() }));
    expect(model.setups[0].changePct).toBeNull();
    expect(model.setups[0].spark).toEqual([]);
  });

  it("thiếu RS20 thì để gap và dùng màu trung tính", () => {
    const model = buildF1ViewModel(input({ rsDiagnosticsBySymbol: undefined }));
    expect(model.setups[0].rs20).toBeNull();
    expect(model.setups[0].rsColor).toBe("var(--tm-text-faint)");
  });

  it("ứng viên không có hàng sức khoẻ tương ứng vẫn ra hàng, các ô số là gap", () => {
    const model = buildF1ViewModel(input({ candidates: [] }));
    expect(model.setups).toHaveLength(2);
    expect(model.setups[0].close).toBeNull();
    expect(model.setups[0].stop).toBeNull();
    // Lý do riêng, trung thực: thiếu hàng ứng viên KHÁC với nạp nến thất bại.
    expect(model.setups[0].suggestionUnavailable).toBe(
      "Không đủ dữ liệu — không nạp được hàng thiết lập của mã này nên chưa dựng được gợi ý"
    );
  });

  it("màu RS20: dương xanh, 0 xám", () => {
    const model = buildF1ViewModel(input());
    expect(model.setups.find((r) => r.symbol === "FPT")?.rsColor).toBe("var(--tm-up)");
    expect(model.setups.find((r) => r.symbol === "VCB")?.rsColor).toBe("var(--tm-up)");
  });
});

describe("tóm tắt gợi ý lệnh trên bảng A/B (#16)", () => {
  it("vùng vào, stop, giá 2R và rủi ro nặng nhất đều bằng số của gợi ý", () => {
    const result = fptSuggestion();
    if (!result.ok) throw new Error("fixture");
    const s = result.suggestion;
    const fpt = buildF1ViewModel(input()).setups.find((r) => r.symbol === "FPT");

    expect(fpt?.suggestionUnavailable).toBeNull();
    expect(fpt?.zoneLow).toBe(s.entryZone.low); // 134,0
    expect(fpt?.zoneHigh).toBe(s.entryZone.high); // 136,5
    // Cắt lỗ là ĐÁY vùng SL: R tính tới đó (kịch bản xấu nhất).
    expect(fpt?.stop).toBe(s.stopZone.low); // 128,1
    expect(fpt?.target2R).toBe(153.6);
    expect(fpt?.target2R).toBe(s.targets.find((t) => t.r === 2)?.price);
    // risks[0] là mức nặng nhất: gap xuyên vùng SL (CAO, đỏ).
    expect(fpt?.topRisk).toEqual({
      label: "CAO",
      text: "Một phiên giảm sàn đi xuyên vùng SL.",
      color: "var(--tm-down)",
    });
  });

  it("rủi ro nặng nhất là rủi ro đầu tiên, kể cả khi gợi ý chỉ có mức chú ý", () => {
    const fpt = buildF1ViewModel(
      input({
        suggestionBySetupId: new Map([
          [
            "c1",
            fptSuggestion({
              risks: [
                { code: "regime_warning", severity: "warn", text: "Cổng 1 đang ở mức cảnh báo." },
                { code: "settlement_lockup", severity: "info", text: "T+2,5." },
              ],
            }),
          ],
        ]),
      })
    ).setups.find((r) => r.symbol === "FPT");
    expect(fpt?.topRisk).toEqual({
      label: "Chú ý",
      text: "Cổng 1 đang ở mức cảnh báo.",
      color: "var(--tm-accent)",
    });
  });

  it("gợi ý không tính được thì hiện 'Không đủ dữ liệu' kèm lý do, không có số nào", () => {
    const model = buildF1ViewModel(
      input({
        suggestionBySetupId: new Map<string, TradeSuggestionResult>([
          [
            "c1",
            { ok: false, reason: "TOO_FEW_BARS", detail: "mới có 40 phiên giá, cần ít nhất 65" },
          ],
        ]),
      })
    );
    const fpt = model.setups.find((r) => r.symbol === "FPT");
    expect(fpt?.suggestionUnavailable).toBe(
      "Không đủ dữ liệu — mới có 40 phiên giá, cần ít nhất 65"
    );
    // Không bao giờ là 0, cũng không thay bằng vùng thô của bộ quét.
    expect(fpt?.zoneLow).toBeNull();
    expect(fpt?.zoneHigh).toBeNull();
    expect(fpt?.stop).toBeNull();
    expect(fpt?.target2R).toBeNull();
    expect(fpt?.topRisk).toBeNull();
  });

  it("chưa nạp được gợi ý cho mã thì cũng là 'Không đủ dữ liệu', không phải số thô", () => {
    // VCB không có mục trong map (không nạp được nến của nó).
    const vcb = buildF1ViewModel(input()).setups.find((r) => r.symbol === "VCB");
    expect(vcb?.suggestionUnavailable).toBe(
      "Không đủ dữ liệu — chưa nạp được nến giá của mã này"
    );
    expect(vcb?.stop).toBeNull();
  });

  it("bảng mang trạng thái kiểm chứng của gợi ý (ADR 0003)", () => {
    expect(buildF1ViewModel(input()).setupsEvidence.label).toBe("Chưa kiểm chứng (12/100)");
    expect(buildF1ViewModel(input({ prospectiveN: null })).setupsEvidence.label).toBe(
      "Chưa kiểm chứng (N không rõ/100)"
    );
    expect(buildF1ViewModel(input()).setupsEvidence.href).toContain("0001-no-real-money");
  });
});

describe("suýt đạt", () => {
  it("READY của lane chẩn đoán KHÔNG dùng màu xanh — nó không phải tín hiệu vào lệnh", () => {
    const dto = cockpit();
    dto.opportunity.nearMiss[0] = {
      ...dto.opportunity.nearMiss[0],
      executionStatus: "READY",
    } as never;
    const model = buildF1ViewModel(input({ cockpit: dto }));
    expect(model.nearMiss[0].statusColor).not.toBe("var(--tm-up)");
    expect(model.nearMiss[0].statusColor).toBe("var(--tm-floor)");
  });

  it("lý do chưa đạt là câu tiếng Việt dịch từ mã bộ quét, không phải mã", () => {
    const dto = cockpit();
    dto.opportunity.nearMiss[0] = {
      ...dto.opportunity.nearMiss[0],
      terminalCategory: "pullback_zone_interaction",
    } as never;
    const row = buildF1ViewModel(input({ cockpit: dto })).nearMiss[0];
    expect(row.reasonLabel).toBe("Chưa vào vùng pullback");
  });

  it("mã lý do chưa có bản dịch dùng câu chung, không in mã", () => {
    const dto = cockpit();
    dto.opportunity.nearMiss[0] = {
      ...dto.opportunity.nearMiss[0],
      terminalCategory: "some_new_rejection_code",
    } as never;
    const row = buildF1ViewModel(input({ cockpit: dto })).nearMiss[0];
    expect(row.reasonLabel).toBe("Chưa khớp đủ điều kiện của mẫu hình");
    expect(row.reasonLabel).not.toMatch(/_/);
  });

  it("giữ nguyên nhãn trạng thái chẩn đoán từ DTO", () => {
    const model = buildF1ViewModel(input());
    expect(model.nearMiss[0].status).toBe("Gần thiết lập, chưa xác thực");
    expect(model.nearMiss[0].distancePct).toBe(-1.8);
  });
});

describe("phễu bộ quét", () => {
  it("năm bước theo đúng thứ tự đường ống", () => {
    const keys = buildF1ViewModel(input()).funnel.map((r) => r.key);
    expect(keys).toEqual([
      "Vũ trụ đã quét",
      "Lọc trạng thái",
      "Khả năng giao dịch",
      "Suýt đạt",
      "Đạt cổng 2 · A/B",
    ]);
  });

  it("tính % theo vũ trụ đã quét", () => {
    const rows = buildF1ViewModel(input()).funnel;
    expect(rows[1].pctOfUniverse).toBeCloseTo((1240 / 1605) * 100, 4);
    expect(rows[4].value).toBe(5);
  });

  it("bước nhỏ nhất vẫn có bề rộng thanh nhìn thấy được", () => {
    const rows = buildF1ViewModel(input()).funnel;
    expect(rows[4].barWidth).toBeGreaterThan(0);
    expect(rows[0].barWidth).toBe(100);
  });

  it("không biết vũ trụ thì % là gap và thanh bằng 0", () => {
    const rows = buildF1ViewModel(input({ universeScanned: null })).funnel;
    for (const row of rows) {
      expect(row.pctOfUniverse).toBeNull();
      expect(row.barWidth).toBe(0);
    }
  });
});

describe("VNINDEX", () => {
  it("lấy giá đóng cuối và biến động so với phiên liền trước", () => {
    const index = buildF1ViewModel(input()).index;
    expect(index.latestClose).toBe(1284.62);
    expect(index.changePct).toBeCloseTo(0.843, 2);
  });

  it("một phiên duy nhất thì biến động là gap", () => {
    const index = buildF1ViewModel(
      input({ vnindexHistory: [{ date: "2026-08-25", close: 1284.62 }] })
    ).index;
    expect(index.changePct).toBeNull();
  });

  it("chuyển NGUYÊN VĂN lỗi xuống panel, không rút gọn thành cờ", () => {
    const evidence = "fetchVnindexHistoryCached(30) thất bại (…): Error: timeout";
    expect(buildF1ViewModel(input({ vnindexHistoryError: evidence })).index.error).toBe(evidence);
    expect(buildF1ViewModel(input()).index.error).toBeNull();
  });
});

describe("danh mục theo dõi", () => {
  it("tính % ngày từ giá đóng phiên trước cùng truy vấn, tra theo symbolId", () => {
    const model = buildF1ViewModel(
      input({ prevCloseBySymbolId: new Map([["sym_fpt", 135.5]]) })
    );
    expect(model.watch[0].changePct).toBeCloseTo(((138.2 - 135.5) / 135.5) * 100, 6);
    expect(model.watchColumns.changePct).toBe(true);
    // Tra bằng mã thay vì id thì không ra gì — không tính nhầm.
    expect(
      buildF1ViewModel(input({ prevCloseBySymbolId: new Map([["FPT", 135.5]]) })).watch[0].changePct
    ).toBeNull();
  });

  it("RS20 lấy từ lần nạp RS chung; mã không có RS thì gap và cột ẩn nếu cả bảng trống", () => {
    const model = buildF1ViewModel(input());
    expect(model.watch[0].rs20).toBe(18.6);
    expect(model.watch[0].rsColor).toBe("var(--tm-up)");
    expect(model.watchColumns.rs20).toBe(true);

    const none = buildF1ViewModel(input({ rsDiagnosticsBySymbol: undefined }));
    expect(none.watch[0].rs20).toBeNull();
    expect(none.watchColumns.rs20).toBe(false);
  });

  it("xếp hạng trạng thái theo vòng đời: Mới < Theo dõi < Sẵn sàng", () => {
    const model = buildF1ViewModel(
      input({
        watchItems: [
          { symbol: "FPT", symbolId: "sym_fpt", lifecycleStatus: "READY" },
          { symbol: "AAA", symbolId: "sym_aaa", lifecycleStatus: "NEW" },
          { symbol: "BBB", symbolId: "sym_bbb", lifecycleStatus: "WATCHING" },
        ],
      })
    );
    expect(model.watch.map((w) => w.stateRank)).toEqual([2, 0, 1]);
  });

  it("để biến động là gap khi không có giá phiên trước", () => {
    const model = buildF1ViewModel(input());
    expect(model.watch[0].changePct).toBeNull();
    expect(model.watchColumns.changePct).toBe(false);
    expect(model.watch[0].close).toBe(138.2);
    // Chốt luôn CHIỀU TRA CỨU: map theo `symbolId`, không theo mã. Trước đây
    // fixture dùng mã nên test xanh trong khi màn thật luôn hiện "—".
    expect(
      buildF1ViewModel(input({ latestCloseBySymbolId: new Map([["FPT", 138.2]]) })).watch[0].close
    ).toBeNull();
    expect(model.watch[0].state).toBe("Sẵn sàng");
  });
});

describe("kế hoạch phiên mai", () => {
  it("liệt kê mã theo dõi một dòng, không nhắc lại câu điều kiện chờ", () => {
    const model = buildF1ViewModel(input());
    const plan = model.plan;
    expect(plan[0]).toMatchObject({ n: "1", title: "Theo dõi FPT" });
    expect(plan[0].note).not.toContain("133,5");
    for (const row of model.nearMiss) {
      if (row.waitFor) expect(plan.some((p) => p.note.includes(row.waitFor))).toBe(false);
    }
    expect(plan.at(-2)?.title).toBe("Điều kiện kích hoạt");
    expect(plan.at(-1)?.title).toBe("Cần tránh");
  });

  it("không có mã nào thì nêu lý do thay vì để trống", () => {
    const dto = cockpit();
    dto.tomorrow.watchSymbols = provenance<string[]>([]) as never;
    dto.tomorrow.watchNote = provenance("Chưa có mã đạt Cổng 2.") as never;
    const plan = buildF1ViewModel(input({ cockpit: dto })).plan;
    expect(plan[0].note).toBe("Chưa có mã đạt Cổng 2.");
  });
});

describe("bằng chứng", () => {
  it("giữ nguyên nhãn nguồn dữ liệu của từng dòng", () => {
    const rows = buildF1ViewModel(input()).evidence;
    expect(rows.map((r) => r.provenance)).toEqual(["real", "derived"]);
    expect(rows[1].hint).toBe("dưới ngưỡng 50%");
  });
});

describe("không lộ mã nội bộ ra giao diện", () => {
  // `reason` của dòng suýt đạt là mã bộ quét, giữ để tra cứu; các màn phải in `reasonLabel`
  // (xem test của near-miss-table và today-screen).
  const NOT_DISPLAYED = new Set<string>(["reason"]);

  it("chuỗi hiển thị không chứa snake_case, tên enum hay ngày ISO", () => {
    const strings = collectDisplayStrings(buildF1ViewModel(input()), NOT_DISPLAYED);
    expect(strings.length).toBeGreaterThan(0);
    expect(findInternalCodes(strings)).toEqual([]);
  });
});
