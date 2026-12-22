import { collectDisplayStrings, findInternalCodes } from "@/lib/terminal/display-strings";
import { describe, expect, it } from "vitest";
import type { TradeSuggestion, TradeSuggestionResult } from "@/lib/trades/trade-suggestion";
import {
  atrPct,
  buildF7ViewModel,
  pickForeignPoint,
  priceBandPct,
  rsi,
  sma,
  type Bar,
  type F7ViewModelInput,
} from "./f7-view-model";

function bar(i: number, close: number, over: Partial<Bar> = {}): Bar {
  return {
    date: new Date(Date.UTC(2026, 7, 1 + i)),
    open: close - 0.2,
    high: close + 0.3,
    low: close - 0.4,
    close,
    volume: 1_000_000 + i * 1000,
    ...over,
  };
}

/**
 * Gợi ý lệnh của HPG đúng hình dạng bộ dựng trả về. Ở đây chỉ các mức giá biểu
 * đồ vẽ là quan trọng: vùng vào 26,9–27,4, vùng SL 25,8–26,1, và giá 1R/2R/3R
 * 29,0 / 30,6 / 32,2 (R gộp = 27,4 − 25,8 = 1,6).
 */
function suggestion(over: Partial<TradeSuggestion> = {}): TradeSuggestionResult {
  return {
    ok: true,
    suggestion: {
      asOfSession: "2026-08-30",
      setupSession: "2026-08-30",
      sessionsSinceSetup: 0,
      exchange: "HOSE",
      exchangeAssumed: false,
      entryZone: { low: 26.9, high: 27.4 },
      stopZone: { structural: 26.1, minFeasible: 25.8, low: 25.8, high: 26.1 },
      r: { perShareGross: 1.6, perShareNet: 1.7 },
      targets: [
        { r: 1, price: 29.0, nearestResistance: null, resistanceBelow: false },
        { r: 2, price: 30.6, nearestResistance: null, resistanceBelow: false },
        { r: 3, price: 32.2, nearestResistance: null, resistanceBelow: false },
      ],
      size: null,
      reasons: [],
      risks: [{ code: "settlement_lockup", severity: "info", text: "T+2,5." }],
      evidence: { status: "UNVALIDATED", prospectiveN: 12, checkpointN: 100 },
      ...over,
    },
  };
}

function input(over: Partial<F7ViewModelInput> = {}): F7ViewModelInput {
  const bars = Array.from({ length: 30 }, (_, i) => bar(i, 25 + i * 0.1));
  return {
    symbol: "HPG",
    exchange: "HOSE",
    bars,
    candidate: {
      id: "cand1",
      quality: "A",
      rankScore: 88.1,
      healthLevel: "HEALTHY",
      healthScore: 81,
      baseSessions: null,
    },
    suggestion: suggestion(),
    prospectiveN: 12,
    avgValue20Vnd: 184_000_000_000,
    volumeRatioMa20: 0.68,
    foreignNetVnd: 24_600_000_000,
    rs20SpreadPct: 12.4,
    scanHistory: [
      { sessionDate: new Date(Date.UTC(2026, 7, 25)), quality: "A", rankScore: 88.1 },
    ],
    ...over,
  };
}

function quote(model: ReturnType<typeof buildF7ViewModel>, key: string) {
  return model.quote.find((c) => c.key === key);
}
function tech(model: ReturnType<typeof buildF7ViewModel>, key: string) {
  return model.tech.find((r) => r.key === key);
}

describe("biên độ theo sàn", () => {
  it("Hose 7% · hnx 10% · upcom 15%", () => {
    const beforeTransfer = new Date("2026-08-03T03:00:00.000Z");
    expect(priceBandPct("HOSE", beforeTransfer)).toBe(7);
    expect(priceBandPct("hnx", beforeTransfer)).toBe(10);
    expect(priceBandPct("UPCOM", beforeTransfer)).toBe(15);
  });

  it("mã HNX sang HOSE: phiên đầu 28/12 chưa biết biên độ, từ 29/12 là 7%", () => {
    expect(priceBandPct("HNX", new Date("2026-12-28T03:00:00.000Z"))).toBeNull();
    expect(priceBandPct("HNX", new Date("2026-12-29T03:00:00.000Z"))).toBe(7);
  });

  it("không biết sàn thì KHÔNG đoán biên độ", () => {
    expect(priceBandPct(null)).toBeNull();
    expect(priceBandPct("XYZ")).toBeNull();
  });
});

describe("chỉ báo", () => {
  it("sma trả null cho phần chưa đủ cửa sổ rồi mới ra số", () => {
    const out = sma([1, 2, 3, 4], 3);
    expect(out[0]).toBeNull();
    expect(out[1]).toBeNull();
    expect(out[2]).toBeCloseTo(2, 6);
    expect(out[3]).toBeCloseTo(3, 6);
  });

  it("rsi trả null khi chưa đủ dữ liệu và 100 khi chỉ toàn tăng", () => {
    expect(rsi([1, 2, 3])).toBeNull();
    expect(rsi(Array.from({ length: 30 }, (_, i) => 10 + i))).toBe(100);
  });

  it("rsi của chuỗi đi ngang là 50", () => {
    expect(rsi(Array.from({ length: 30 }, () => 10))).toBe(50);
  });

  it("atr trả null khi chưa đủ phiên", () => {
    expect(atrPct([bar(0, 10), bar(1, 10)])).toBeNull();
  });

  it("atr của chuỗi ổn định là số dương nhỏ", () => {
    const value = atrPct(Array.from({ length: 30 }, (_, i) => bar(i, 10)));
    expect(value).not.toBeNull();
    expect(value as number).toBeGreaterThan(0);
    expect(value as number).toBeLessThan(20);
  });
});

describe("bảng giá", () => {
  it("tham chiếu là giá đóng phiên liền trước, trần/sàn theo biên độ sàn", () => {
    const model = buildF7ViewModel(input());
    // Phiên cuối là 25 + 29×0,1 = 27,9; phiên trước là 27,8.
    expect(quote(model, "Tham chiếu")?.value).toBe("27,80");
    // Đổi ở #16 (việc còn lại từ #14): trần/sàn nay đi qua `sessionBand`, nên là
    // giá đặt được trên bước giá HOSE (0,05 từ 10.000 tới 50.000 đ). Trần
    // 27,8 × 1,07 = 29,746 làm tròn XUỐNG thành 29,70 (trước là 29,75 chưa làm
    // tròn); sàn 27,8 × 0,93 = 25,854 làm tròn LÊN thành 25,90 (trước là 25,85,
    // một giá nằm dưới sàn thật).
    expect(quote(model, "Trần")?.value).toBe("29,70");
    expect(quote(model, "Sàn")?.value).toBe("25,90");
  });

  it("không biết sàn thì trần/sàn là gap, không tính bừa 7%", () => {
    const model = buildF7ViewModel(input({ exchange: null }));
    expect(quote(model, "Trần")?.value).toBe("—");
    expect(quote(model, "Sàn")?.value).toBe("—");
  });

  it("thiếu GTGD 20N và khối ngoại thì hiện — chứ không hiện 0", () => {
    const model = buildF7ViewModel(input({ avgValue20Vnd: null, foreignNetVnd: null }));
    expect(quote(model, "GTGD 20N")?.value).toBe("—");
    expect(quote(model, "GTGD 20N")?.note).toBe("Chưa có dữ liệu phiên này");
    expect(quote(model, "Khối ngoại")?.value).toBe("—");
  });

  it("khối ngoại đúng phiên của nến mới nhất: hiện số, ngày phiên và phạm vi", () => {
    const base = input();
    const lastDate = base.bars[base.bars.length - 1].date;
    const cell = quote(buildF7ViewModel(input({ foreignSessionDate: lastDate })), "Khối ngoại");
    expect(cell?.value).not.toBe("—");
    expect(cell?.note).toContain("Phiên ");
    expect(cell?.note).toContain("gồm cả thoả thuận");
  });

  it("khối ngoại của phiên cũ hơn nến mới nhất: ẩn số, ghi phiên của số gần nhất", () => {
    const cell = quote(
      buildF7ViewModel(input({ foreignSessionDate: new Date(Date.UTC(2025, 10, 6)) })),
      "Khối ngoại",
    );
    expect(cell?.value).toBe("—");
    expect(cell?.note).toContain("Chưa có dữ liệu phiên này");
    expect(cell?.note).toContain("06/11/2025");
  });

  it("có GTGD 20N thì ô không mang chú thích thiếu dữ liệu", () => {
    expect(quote(buildF7ViewModel(input()), "GTGD 20N")?.note).toBeUndefined();
  });

  it("thiếu tỉ lệ khối lượng so với MA20: cột trạng thái nêu lý do, không để gạch trống", () => {
    const row = tech(buildF7ViewModel(input({ volumeRatioMa20: null })), "KL vs B/Q 20N");
    expect(row?.value).toBe("—");
    expect(row?.status).toBe("Chưa có dữ liệu phiên này");
  });

  it("không có nến nào: số khối ngoại không hiện vì không có phiên để đối chiếu", () => {
    const cell = quote(
      buildF7ViewModel(input({ bars: [], foreignSessionDate: new Date(Date.UTC(2026, 7, 25)) })),
      "Khối ngoại",
    );
    expect(cell?.value).toBe("—");
    expect(cell?.note).toBe("Chưa có dữ liệu");
  });

  it("không có số khối ngoại: ghi rõ chưa có dữ liệu", () => {
    const cell = quote(buildF7ViewModel(input({ foreignNetVnd: null })), "Khối ngoại");
    expect(cell?.note).toBe("Chưa có dữ liệu");
  });

  it("nêu rõ phiên của bảng giá", () => {
    expect(quote(buildF7ViewModel(input()), "Phiên")?.value).toBe("30/08/2026");
  });
});

describe("chỉ báo kỹ thuật", () => {
  it("so giá đóng với từng đường MA và ghi TRÊN / DƯỚI", () => {
    const model = buildF7ViewModel(input());
    expect(tech(model, "MA20")?.status).toBe("Trên");
  });

  it("chưa đủ dữ liệu cho MA200 thì để gap, không rơi về MA ngắn hơn", () => {
    const model = buildF7ViewModel(input());
    expect(tech(model, "MA200")?.value).toBe("—");
    expect(tech(model, "MA200")?.status).toBe("—");
  });

  it("RS20 dưới ngưỡng 6 được đánh dấu đúng", () => {
    const model = buildF7ViewModel(input({ rs20SpreadPct: 2.1 }));
    expect(tech(model, "RS20 vs VNINDEX")?.status).toBe("Dưới ngưỡng");
    expect(tech(model, "RS20 vs VNINDEX")?.value).toBe("+2,1");
  });

  it("thiếu RS20 thì gap chứ không thành 0", () => {
    const model = buildF7ViewModel(input({ rs20SpreadPct: null }));
    expect(tech(model, "RS20 vs VNINDEX")?.value).toBe("—");
  });

  it("khối lượng dưới bình quân 20 phiên là NÉN", () => {
    expect(tech(buildF7ViewModel(input()), "KL vs B/Q 20N")?.status).toBe("Nén");
    expect(tech(buildF7ViewModel(input({ volumeRatioMa20: 1.8 })), "KL vs B/Q 20N")?.status).toBe(
      "Bung"
    );
  });
});

describe("biểu đồ", () => {
  it("mọi toạ độ nằm trong hệ 0..1", () => {
    const model = buildF7ViewModel(input());
    for (const candle of model.candles) {
      for (const v of [candle.x, candle.highY, candle.lowY, candle.bodyTopY]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it("dải vùng mua và vạch cắt lỗ cùng thang đo với nến", () => {
    const model = buildF7ViewModel(input());
    expect(model.zoneBand).not.toBeNull();
    expect(model.stopY).not.toBeNull();
    // Cắt lỗ thấp hơn vùng mua ⇒ y lớn hơn (y = 0 ở đỉnh khung).
    expect(model.stopY as number).toBeGreaterThan(
      (model.zoneBand as { topY: number }).topY
    );
  });

  it("thang đo BAO cả vùng mua và cắt lỗ nằm ngoài dải nến", () => {
    // Cắt lỗ 20 nằm dưới đáy 64 phiên (≈24,6). Nếu thang đo chỉ lấy min/max của
    // nến, vạch cắt lỗ sẽ rơi xuống dải khối lượng hoặc bị cắt mất.
    // #16: cắt lỗ nay vẽ từ vùng SL của gợi ý, nên mức thấp đặt ở đó thay vì ở
    // hàng thô của bộ quét.
    const model = buildF7ViewModel(
      input({
        suggestion: suggestion({
          stopZone: { structural: 20, minFeasible: 20, low: 20, high: 20 },
        }),
      })
    );
    expect(model.stopY).not.toBeNull();
    // Vùng giá chiếm 78% khung; vạch cắt lỗ phải nằm trong đó, không tràn xuống
    // dải khối lượng ở 22% dưới cùng.
    expect(model.stopY as number).toBeLessThanOrEqual(0.78 + 1e-9);
    expect(model.stopY as number).toBeGreaterThanOrEqual(0);
  });

  it("vùng mua nằm trên đỉnh nến cũng không bị cắt", () => {
    // #16: vùng lấy từ vùng vào của gợi ý (trước là hàng thô).
    const model = buildF7ViewModel(
      input({
        suggestion: suggestion({
          entryZone: { low: 40, high: 42 },
          stopZone: { structural: 38, minFeasible: 38, low: 38, high: 38 },
        }),
      })
    );
    expect((model.zoneBand as { topY: number }).topY).toBeGreaterThanOrEqual(0);
  });

  it("không có ứng viên thì không vẽ vùng mua hay cắt lỗ", () => {
    const model = buildF7ViewModel(input({ candidate: null, suggestion: null }));
    expect(model.zoneBand).toBeNull();
    expect(model.stopY).toBeNull();
    expect(model.setupId).toBeNull();
  });

  it("dưới hai phiên thì nêu lý do thay vì vẽ khung rỗng", () => {
    const model = buildF7ViewModel(input({ bars: [bar(0, 10)] }));
    expect(model.candles).toEqual([]);
    expect(model.chartEmptyReason).toContain("cần tối thiểu 2 phiên");
  });
});

describe("MA50, dữ liệu khởi động và số liệu phiên (#44)", () => {
  // 113 phiên = 64 phiên vẽ + 49 phiên khởi động cho MA50.
  const long = Array.from({ length: 113 }, (_, i) => bar(i, 25 + i * 0.05));

  it("chỉ vẽ chartSessions phiên cuối; MA50 có giá trị trên cả khung", () => {
    const model = buildF7ViewModel(input({ bars: long, chartSessions: 64 }));
    expect(model.candles).toHaveLength(64);
    expect(model.candleDates[0]).toBe(long[49].date.toISOString().slice(0, 10));
    expect(model.ma50).toHaveLength(64);
    expect(model.ma50.every((v) => v != null)).toBe(true);
    expect(model.ma20.every((v) => v != null)).toBe(true);
  });

  it("thiếu dữ liệu khởi động thì MA50 chỉ có đoạn cuối", () => {
    const model = buildF7ViewModel(input({ bars: long.slice(0, 64), chartSessions: 64 }));
    expect(model.ma50.slice(0, 49).every((v) => v == null)).toBe(true);
    expect(model.ma50.slice(49).every((v) => v != null)).toBe(true);
  });

  it("MA50 ở phiên cuối khớp chỉ báo kỹ thuật và nằm trong vùng giá", () => {
    const model = buildF7ViewModel(input({ bars: long, chartSessions: 64, candidate: null, suggestion: null }));
    const lastY = model.ma50[model.ma50.length - 1] as number;
    const min = model.priceMin as number;
    const max = model.priceMax as number;
    const value = max - (lastY / 0.78) * (max - min);
    const expected = long.slice(-50).reduce((a, b) => a + b.close, 0) / 50;
    expect(value).toBeCloseTo(expected, 6);
    // Bảng chỉ báo đọc cùng chuỗi giá (113 phiên), không chỉ 64 phiên đang vẽ.
    expect(Number(tech(model, "MA50")?.value.replace(",", "."))).toBeCloseTo(expected, 1);
    for (const y of [...model.ma20, ...model.ma50]) {
      expect(y as number).toBeGreaterThanOrEqual(0);
      expect(y as number).toBeLessThanOrEqual(0.78 + 1e-9);
    }
  });

  it("thang đo bao cả đường MA nằm ngoài dải nến", () => {
    // Giảm mạnh: MA50 tụt hậu ở trên mọi đỉnh nến của khung.
    const falling = Array.from({ length: 113 }, (_, i) => bar(i, 80 - i * 0.5));
    const model = buildF7ViewModel(input({ bars: falling, chartSessions: 64, candidate: null, suggestion: null }));
    const visibleHigh = Math.max(...falling.slice(-64).map((b) => b.high));
    expect(model.priceMax as number).toBeGreaterThan(visibleHigh);
    for (const y of model.ma50) expect(y as number).toBeGreaterThanOrEqual(0);
  });

  it("số liệu phiên cho tooltip: % thay đổi phiên đầu khung so với phiên khởi động liền trước", () => {
    const model = buildF7ViewModel(input({ bars: long, chartSessions: 64 }));
    expect(model.sessions).toHaveLength(64);
    const first = model.sessions[0];
    expect(first.close).toBe(long[49].close);
    expect(first.volume).toBe(long[49].volume);
    expect(first.changePct).toBeCloseTo(((long[49].close - long[48].close) / long[48].close) * 100, 9);
  });

  it("phiên đầu tiên của toàn bộ dữ liệu không có % thay đổi", () => {
    const model = buildF7ViewModel(input());
    expect(model.sessions[0].changePct).toBeNull();
    expect(model.sessions[1].changePct).not.toBeNull();
  });

  it("bảng giá vẫn lấy phiên mới nhất khi có dữ liệu khởi động", () => {
    const model = buildF7ViewModel(input({ bars: long, chartSessions: 64 }));
    expect(model.close).toBe(long[112].close);
    expect(quote(model, "Tham chiếu")?.value).toBe(
      new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(long[111].close)
    );
  });
});

describe("gợi ý lệnh trên biểu đồ (#16)", () => {
  // Tính tay. Nến: đóng cửa 25,0 + 0,1i (i = 0..29), cao = đóng + 0,3, thấp =
  // đóng − 0,4 ⇒ đáy thấp nhất 24,6, đỉnh cao nhất 28,2. Giá 3R 32,2 nằm trên mọi
  // nến, nên thang đo chạy 24,6..32,2 (khoảng 7,6) và vùng giá chiếm 78% trên của
  // khung: y(v) = (32,2 − v) / 7,6 × 0,78.
  const y = (v: number) => ((32.2 - v) / 7.6) * 0.78;

  it("dải vùng vào lấy từ entryZone của gợi ý", () => {
    const model = buildF7ViewModel(input());
    expect(model.zone).toEqual({ low: 26.9, high: 27.4 });
    // top = y(27,4) = 4,8/7,6 × 0,78 ≈ 0,49263; height = 0,5/7,6 × 0,78 ≈ 0,05132
    expect(model.zoneBand?.topY).toBeCloseTo(0.49263, 5);
    expect(model.zoneBand?.height).toBeCloseTo(0.05132, 5);
    expect(model.zoneBand?.topY).toBeCloseTo(y(27.4), 9);
  });

  it("vùng SL là một dải từ stopZone.high xuống stopZone.low, vạch stop ở đáy", () => {
    const model = buildF7ViewModel(input());
    // top = y(26,1) = 6,1/7,6 × 0,78 ≈ 0,62605; height = 0,3/7,6 × 0,78 ≈ 0,03079
    expect(model.stopZoneBand?.topY).toBeCloseTo(0.62605, 5);
    expect(model.stopZoneBand?.height).toBeCloseTo(0.03079, 5);
    // Vạch cắt lỗ là đáy vùng SL, nơi R kết thúc: y(25,8) ≈ 0,65684.
    expect(model.stop).toBe(25.8);
    expect(model.stopY).toBeCloseTo(0.65684, 5);
  });

  it("vẽ ba mốc 1R/2R/3R theo giá của gợi ý", () => {
    const model = buildF7ViewModel(input());
    expect(model.rLines.map((l) => [l.r, l.price])).toEqual([
      [1, 29.0],
      [2, 30.6],
      [3, 32.2],
    ]);
    // y(29,0) = 3,2/7,6 × 0,78 ≈ 0,32842; y(30,6) ≈ 0,16421; y(32,2) = 0 (đỉnh).
    expect(model.rLines[0].y).toBeCloseTo(0.32842, 5);
    expect(model.rLines[1].y).toBeCloseTo(0.16421, 5);
    expect(model.rLines[2].y).toBeCloseTo(0, 9);
    expect(model.suggestionUnavailable).toBeNull();
  });

  it("mốc R có giá không hữu hạn thì bỏ, không vẽ vạch NaN", () => {
    const model = buildF7ViewModel(
      input({
        suggestion: suggestion({
          targets: [
            { r: 1, price: 29.0, nearestResistance: null, resistanceBelow: false },
            { r: 2, price: Number.NaN, nearestResistance: null, resistanceBelow: false },
            { r: 3, price: Number.POSITIVE_INFINITY, nearestResistance: null, resistanceBelow: false },
          ],
        }),
      })
    );
    expect(model.rLines.map((l) => l.r)).toEqual([1]);
    for (const line of model.rLines) expect(Number.isFinite(line.y)).toBe(true);
  });

  it("gợi ý không tính được thì không vẽ đường nào và nêu 'Không đủ dữ liệu'", () => {
    const model = buildF7ViewModel(
      input({
        suggestion: {
          ok: false,
          reason: "STOP_NOT_BELOW_ENTRY",
          detail: "mức vô hiệu 27,50 không nằm dưới vùng vào 26,90–27,40",
        },
      })
    );
    expect(model.zone).toBeNull();
    expect(model.stop).toBeNull();
    expect(model.zoneBand).toBeNull();
    expect(model.stopZoneBand).toBeNull();
    expect(model.stopY).toBeNull();
    expect(model.rLines).toEqual([]);
    expect(model.suggestionUnavailable).toBe(
      "Không đủ dữ liệu — mức vô hiệu 27,50 không nằm dưới vùng vào 26,90–27,40"
    );
    // Nến vẫn vẽ; chỉ các đường của gợi ý bị giữ lại.
    expect(model.candles).toHaveLength(30);
    expect(model.setupId).toBe("cand1");
  });

  it("có ứng viên mà chưa nạp được gợi ý cũng là 'Không đủ dữ liệu'", () => {
    const model = buildF7ViewModel(input({ suggestion: null }));
    expect(model.rLines).toEqual([]);
    expect(model.zoneBand).toBeNull();
    expect(model.suggestionUnavailable).toBe(
      "Không đủ dữ liệu — chưa nạp được nến giá của mã này"
    );
  });

  it("không có ứng viên thì không có gì để nói về gợi ý", () => {
    expect(buildF7ViewModel(input({ candidate: null, suggestion: null })).suggestionUnavailable).toBeNull();
  });

  it("mang trạng thái kiểm chứng (ADR 0003)", () => {
    expect(buildF7ViewModel(input()).evidence?.label).toBe("Chưa kiểm chứng (12/100)");
    expect(buildF7ViewModel(input({ candidate: null, suggestion: null })).evidence).toBeNull();
  });
});

describe("lịch sử bộ quét", () => {
  it("liệt kê các lần mã đạt Cổng 2", () => {
    const model = buildF7ViewModel(input());
    expect(model.history[0].message).toContain("Hạng A");
    expect(model.history[0].time).toBe("25/08/2026");
  });

  it("chưa từng đạt thì nêu rõ lý do rỗng", () => {
    const model = buildF7ViewModel(input({ scanHistory: [] }));
    expect(model.history).toEqual([]);
    expect(model.historyEmptyReason).toContain("chưa từng đạt Cổng 2");
  });
});

describe("màu bảng giá không nói thay dữ liệu", () => {
  it("không có nến thì mọi ô là gap và màu TRUNG TÍNH, không xanh/đỏ/vàng", () => {
    // `SymbolPage` dựng được model với `bars: []` — khi đó ô "—" mà vẫn tô xanh
    // (CAO NHẤT) hay vàng (THAM CHIẾU) là gán ý nghĩa cho chỗ không có dữ liệu.
    const model = buildF7ViewModel(input({ bars: [] }));
    for (const key of ["Mở cửa", "Cao nhất", "Thấp nhất", "Tham chiếu", "KL khớp", "GTGD"]) {
      const cell = quote(model, key);
      expect(cell?.value, key).toBe("—");
      expect(cell?.color, key).toBe("var(--tm-text-faint)");
    }
  });

  it("khối ngoại ròng bằng 0 là cân bằng (trung tính), không phải mua ròng (xanh)", () => {
    expect(quote(buildF7ViewModel(input({ foreignNetVnd: 0 })), "Khối ngoại")?.color).toBe(
      "var(--tm-text-faint)"
    );
    expect(quote(buildF7ViewModel(input({ foreignNetVnd: 5 })), "Khối ngoại")?.color).toBe(
      "var(--tm-up)"
    );
    expect(quote(buildF7ViewModel(input({ foreignNetVnd: -5 })), "Khối ngoại")?.color).toBe(
      "var(--tm-down)"
    );
  });
});

describe("pickForeignPoint", () => {
  const d = (day: number) => new Date(Date.UTC(2026, 11, day));

  it("nguồn sau đúng phiên thắng nguồn trước có dòng cũ hơn", () => {
    expect(
      pickForeignPoint(
        [
          { netVnd: 5, sessionDate: d(18) },
          { netVnd: -7, sessionDate: d(21) },
        ],
        d(21),
      ),
    ).toEqual({ netVnd: -7, sessionDate: d(21) });
  });

  it("nguồn trước đúng phiên nhưng null thì lấy nguồn sau đúng phiên, kể cả bằng 0", () => {
    expect(
      pickForeignPoint(
        [
          { netVnd: null, sessionDate: d(21) },
          { netVnd: 0, sessionDate: d(21) },
        ],
        d(21),
      ),
    ).toEqual({ netVnd: 0, sessionDate: d(21) });
  });

  it("cả hai nguồn đúng phiên thì nguồn đứng trước thắng", () => {
    expect(
      pickForeignPoint(
        [
          { netVnd: 1, sessionDate: d(21) },
          { netVnd: 2, sessionDate: d(21) },
        ],
        d(21),
      )?.netVnd,
    ).toBe(1);
  });

  it("không nguồn nào đúng phiên: trả dòng có giá trị gần đây nhất", () => {
    expect(
      pickForeignPoint(
        [
          { netVnd: 5, sessionDate: d(6) },
          { netVnd: 9, sessionDate: d(18) },
        ],
        d(21),
      ),
    ).toEqual({ netVnd: 9, sessionDate: d(18) });
  });

  it("không nguồn nào có giá trị: null", () => {
    expect(pickForeignPoint([null, { netVnd: null, sessionDate: d(21) }], d(21))).toBeNull();
  });
});

describe("không lộ mã nội bộ ra giao diện", () => {
  // Dữ liệu thô của biểu đồ: thành phần biểu đồ tự định dạng ngày khi vẽ.
  const NOT_DISPLAYED = new Set<string>(["candleDates", "sessions"]);

  it("chuỗi hiển thị không chứa snake_case, tên enum hay ngày ISO", () => {
    const strings = collectDisplayStrings(buildF7ViewModel(input()), NOT_DISPLAYED);
    expect(strings.length).toBeGreaterThan(0);
    expect(findInternalCodes(strings)).toEqual([]);
  });
});
