import { describe, expect, it } from "vitest";
import { formatFunnelSummary, formatScannerReasonShort } from "./v3-user-copy";

// One entry per reason template in scanner/gate2/breakout-pullback.ts. The
// inputs are the scanner's exact output strings; they must never be reworded.
const CASES: ReadonlyArray<readonly [string, string, string]> = [
  ["bars", "Need at least 50 daily bars (got 32).", "Chưa đủ 50 phiên dữ liệu (có 32)"],
  [
    "stale",
    "Latest bar date 2026-07-02 does not match expected session 2026-07-03.",
    "Dữ liệu cũ: phiên 02/07, cần 03/07",
  ],
  ["ma_compute", "Could not compute MA20/MA50 at evaluation bar.", "Không tính được MA20/MA50"],
  [
    "trend_below_ma50",
    "Trend not supportive for long swings—price finished below its 50-day average (51.09 vs close 47.70). Wait or skip.",
    "Dưới MA50 (51,09 > 47,70)",
  ],
  [
    "trend_ma20_below_ma50",
    "Intermediate trend weaker than slow trend—wait for MA20 ≥ MA50 before breakout-pullback entries.",
    "MA20 dưới MA50",
  ],
  ["trend_ok", "Trend OK for long-bias pullback: close above MA50 and MA20 ≥ MA50.", "Trên MA50, MA20 ≥ MA50"],
  [
    "breakout_recency",
    "No qualifying breakout in the last 10 sessions—need a fresh push above the prior 20-day range high (excluding today).",
    "Chưa có breakout trong 10 phiên (đỉnh 20 ngày)",
  ],
  [
    "fresh_breakout",
    "Fresh breakout: cleared prior resistance 1234.50 at session offset 7 (3 bars ago).",
    "Breakout mới: vượt 1.234,50, 3 phiên trước",
  ],
  [
    "digestion",
    "Need a digestion dip after the impulse—no session yet traded below the breakout-day close; avoid chasing straight-line breaks.",
    "Chưa có nhịp nghỉ sau breakout",
  ],
  [
    "digested",
    "Pullback/digestion observed—price dipped below the breakout-day close before building the current hold.",
    "Đã có nhịp nghỉ sau breakout",
  ],
  [
    "two_closes",
    "Two closes in a row under the pullback zone floor—stand aside until price reclaims the zone.",
    "Hai phiên liền đóng dưới đáy vùng pullback",
  ],
  [
    "not_holding",
    "Setup failed—session closed back under resistance 25.40; former breakout not holding.",
    "Đóng cửa dưới kháng cự 25,40",
  ],
  [
    "mid_pullback",
    "Mid-pullback close dipped under the 50-day line before today—reset and wait for cleaner structure.",
    "Từng đóng dưới MA50 giữa nhịp pullback",
  ],
  [
    "swept",
    "Lower lows vs the breakout session with a weak finish—pattern broken for this template.",
    "Đáy thấp hơn phiên breakout, đóng cửa yếu",
  ],
  [
    "no_interaction",
    "Current bar does not interact with the pullback box (24.10–25.40)—no actionable entry location yet.",
    "Chưa chạm vùng pullback (24,10–25,40)",
  ],
  [
    "in_zone",
    "Price is interacting with the pullback zone floor–ceiling (24.10–25.40).",
    "Giá trong vùng pullback (24,10–25,40)",
  ],
  [
    "volume_bad",
    "Cannot score participation—median volume over the prior 20 sessions is unusable.",
    "Không tính được khối lượng trung vị 20 phiên",
  ],
  [
    "volume_thin",
    "Participation too thin—today’s volume is 0.80× the 20-day median (need ≥ 1.2×).",
    "Khối lượng mỏng (0,80× < 1,2×)",
  ],
  [
    "volume_ok",
    "Liquidity check passed—volume 1.55× the 20-day median.",
    "Khối lượng đạt (1,55× trung vị 20 phiên)",
  ],
  [
    "extension_cap",
    "Entry is 8.25% above the breakout level—exceeds the 5% swing cap (avoid chasing).",
    "Cách breakout 8,25% > giới hạn 5%",
  ],
  [
    "extension_ok",
    "Extension vs breakout level: 2.10% (≤ 5%).",
    "Cách breakout 2,10% (≤ 5%)",
  ],
  [
    "depth_cap",
    "Pullback violated 8% max depth under the breakout—retracement 9.50% is too heavy for this playbook.",
    "Pullback sâu 9,50% > giới hạn 8%",
  ],
  [
    "depth_ok",
    "Pullback depth under the breakout level: 3.40% (within 8%).",
    "Pullback sâu 3,40% (≤ 8%)",
  ],
  ["no_dip", "No dip materially below the breakout level—depth OK.", "Không lùi đáng kể dưới mức breakout"],
  [
    "stop_anchor",
    "Stop anchor: 22.80 (≈1% cushion under recent swing low 23.04).",
    "Mức dừng 22,80 (đệm 1% dưới đáy 23,04)",
  ],
  [
    "tier_a",
    "Tier A — strong participation (1.80× median, ≥1.5×) and constructive close vs MA20.",
    "Hạng A: khối lượng 1,80× (≥ 1,5×)",
  ],
  [
    "tier_b",
    "Tier B — setup valid but softer participation or close vs MA20 (still ≥ 1.2× median volume).",
    "Hạng B: hợp lệ, khối lượng ≥ 1,2× yếu hơn hạng A",
  ],
  [
    "incomplete",
    "Incomplete setup—missing breakout, pullback zone, or stop; cannot size or execute.",
    "Thiết lập thiếu breakout, vùng pullback hoặc mức dừng",
  ],
  ["malformed", "Pullback zone is malformed (floor above ceiling).", "Vùng pullback lỗi (đáy cao hơn trần)"],
  [
    "stop_above_entry",
    "Stop would be at or above entry—no actionable downside anchor for a long.",
    "Mức dừng không thấp hơn giá vào",
  ],
  [
    "stop_tight",
    "Entry→stop distance (0.40%) is below minimum swing risk (1.50%).",
    "Mức dừng quá sát: 0,40% < tối thiểu 1,50%",
  ],
];

describe("formatScannerReasonShort", () => {
  it.each(CASES)("translates %s", (_name, raw, expected) => {
    expect(formatScannerReasonShort(raw)).toBe(expected);
  });

  it("keeps each translation to one short line, with no Latin sentence left over", () => {
    for (const [, raw] of CASES) {
      const out = formatScannerReasonShort(raw);
      expect(out.length).toBeLessThanOrEqual(60);
      expect(out).not.toMatch(/\b(the|and|wait|need|price)\b/i);
    }
  });

  it("falls back to the original string when no template matches", () => {
    expect(formatScannerReasonShort("Something the scanner never said.")).toBe(
      "Something the scanner never said."
    );
  });

  it("returns an empty string for empty input", () => {
    expect(formatScannerReasonShort(null)).toBe("");
    expect(formatScannerReasonShort("  ")).toBe("");
  });
});

describe("formatFunnelSummary", () => {
  it("labels every step", () => {
    const steps = [
      { key: "VŨ TRỤ ĐÃ QUÉT", value: 281 },
      { key: "LỌC TRẠNG THÁI", value: 281 },
      { key: "KHẢ NĂNG GIAO DỊCH", value: 67 },
      { key: "SUÝT ĐẠT", value: 5 },
      { key: "ĐẠT CỔNG 2 · A/B", value: 0 },
    ];
    expect(formatFunnelSummary(steps, String)).toBe(
      "Đã quét 281 → Qua lọc trạng thái 281 → Đủ thanh khoản 67 → Suýt đạt 5 → Đạt Hạng A/B 0"
    );
  });

  it("shows a gap for a missing value and is empty for no steps", () => {
    expect(formatFunnelSummary([{ key: "SUÝT ĐẠT", value: null }], String)).toBe("Suýt đạt —");
    expect(formatFunnelSummary([], String)).toBe("");
  });
});
