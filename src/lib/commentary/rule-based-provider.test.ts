import { describe, expect, it } from "vitest";
import { checkCommentaryCopy } from "./copy-guard";
import type { CommentaryInput } from "./provider";
import { buildRuleBasedCommentary, RuleBasedProvider } from "./rule-based-provider";
import { INPUT } from "./test-fixtures";

describe("RuleBasedProvider", () => {
  it("describes the session from the numbers", async () => {
    const res = await new RuleBasedProvider().generate(INPUT);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.text).toContain("Phiên 14/12/2026");
    expect(res.text).toContain("1.250,35 điểm");
    expect(res.text).toContain("tăng 0,83%");
    expect(res.text).toContain("cao hơn MA20 1,2%");
    expect(res.text).toContain("thấp hơn MA50 0,8%");
    expect(res.text).toContain("1,42 lần trung bình 20 phiên, cao hơn mức thường");
    expect(res.text).toContain("210 mã tăng, 150 mã giảm, 40 mã đứng giá");
    expect(res.text).toContain("bán ròng 458,4 tỷ đồng trong phiên");
    expect(res.text).toContain("mua ròng 120,0 tỷ đồng lũy kế 5 phiên");
    expect(res.text).toContain("Cổng 1 (chế độ thị trường) ở mức Cảnh báo");
    expect(res.text).toContain("không phải chỉ dẫn giao dịch");
    expect(res.attempts).toEqual([]);
  });

  it("is deterministic", () => {
    expect(buildRuleBasedCommentary(INPUT)).toBe(buildRuleBasedCommentary(INPUT));
  });

  it("omits what it does not know instead of printing gaps", () => {
    const sparse: CommentaryInput = {
      sessionDate: "2026-12-14",
      vnindex: {
        close: 1200,
        prevClose: null,
        changePct: null,
        ma20: null,
        ma50: null,
        closeVsMa20Pct: null,
        closeVsMa50Pct: null,
        volRatioMa20: null,
      },
      gate1: { level: null },
      foreign: { net1dBn: null, net5dBn: null, net10dBn: null, coveragePct: null },
      breadth: null,
      structure: null,
    };
    const text = buildRuleBasedCommentary(sparse);
    expect(text).toBe(
      "Phiên 14/12/2026: VN-Index đóng cửa 1.200,00 điểm. Đoạn này mô tả số liệu, không phải chỉ dẫn giao dịch."
    );
  });

  it("thiếu số khối ngoại của phiên: không nhắc khối ngoại, kể cả khi có tổng 5 phiên", () => {
    const text = buildRuleBasedCommentary({
      ...INPUT,
      foreign: { net1dBn: null, net5dBn: -1242.9, net10dBn: null, coveragePct: null },
    });
    expect(text).not.toContain("Khối ngoại");
    expect(text).not.toContain("lũy kế 5 phiên");
    expect(text).not.toContain("1.242,9");
  });

  it("có số của phiên: vẫn nhắc cả tổng 5 phiên", () => {
    const text = buildRuleBasedCommentary({
      ...INPUT,
      foreign: { net1dBn: -30, net5dBn: -1242.9, net10dBn: null, coveragePct: null },
    });
    expect(text).toContain("trong phiên");
    expect(text).toContain("lũy kế 5 phiên");
  });

  it.each([
    ["falling, FAIL", { changePct: -2.4, closeVsMa20Pct: -3, closeVsMa50Pct: -5, volRatioMa20: 0.5 }, "FAIL"],
    ["flat, PASS", { changePct: 0.01, closeVsMa20Pct: 0.01, closeVsMa50Pct: 4, volRatioMa20: 1 }, "PASS"],
  ] as const)("passes the imperative-copy guard (%s)", (_label, v, gate) => {
    const input: CommentaryInput = {
      ...INPUT,
      vnindex: { ...INPUT.vnindex, ...v },
      gate1: { level: gate },
      foreign: { net1dBn: 0.01, net5dBn: -50, net10dBn: 10, coveragePct: 90 },
    };
    expect(checkCommentaryCopy(buildRuleBasedCommentary(input))).toEqual({ ok: true });
  });
});
