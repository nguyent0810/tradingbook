import { describe, expect, it } from "vitest";
import { dataFreshness, healthTone, rsTone } from "./labels";

describe("độ tươi dữ liệu — ba trạng thái", () => {
  it("khớp phiên ⇒ TRỰC TIẾP, có đèn", () => {
    expect(dataFreshness(true)).toMatchObject({ label: "Trực tiếp", led: true });
  });

  it("biết chắc lệch phiên ⇒ DỮ LIỆU CŨ", () => {
    expect(dataFreshness(false)).toMatchObject({ label: "Dữ liệu cũ", led: false });
  });

  it("CHƯA BIẾT ⇒ gap trung tính, KHÔNG nói là dữ liệu cũ", () => {
    // Thiếu mốc phiên hoặc đọc lỗi thì không đo được gì — khẳng định "cũ" ở đây
    // là nói thay dữ liệu, đúng lớp lỗi mà cả gate này đang chống.
    const f = dataFreshness(null);
    expect(f.label).not.toContain("Cũ");
    expect(f.label).not.toContain("Trực tiếp");
    expect(f.color).toBe("var(--tm-text-faint)");
    expect(f.led).toBe(false);
    expect(f.title).toBeTruthy();
  });
});

describe("quy tắc màu: xanh = tốt, đỏ = xấu, xám = 0/trung tính, vàng chỉ cảnh báo", () => {
  it("rsTone: dương xanh (mọi mức dương), âm đỏ, 0 và thiếu xám", () => {
    expect(rsTone(8)).toBe("var(--tm-up)");
    expect(rsTone(2.5)).toBe("var(--tm-up)");
    expect(rsTone(-0.1)).toBe("var(--tm-down)");
    expect(rsTone(0)).toBe("var(--tm-text-faint)");
    expect(rsTone(null)).toBe("var(--tm-text-faint)");
    expect(rsTone(undefined)).toBe("var(--tm-text-faint)");
    expect(rsTone(Number.NaN)).toBe("var(--tm-text-faint)");
  });

  it("healthTone: chỉ cảnh báo thật mới vàng; không mức nào dùng màu tham chiếu", () => {
    expect(healthTone("HEALTHY")).toBe("var(--tm-up)");
    expect(healthTone("WARNING")).toBe("var(--tm-accent)");
    expect(healthTone("DEAD")).toBe("var(--tm-down)");
    expect(healthTone(null)).toBe("var(--tm-text-faint)");
    for (const level of ["HEALTHY", "WARNING", "AT_RISK", "DEAD", null]) {
      expect(healthTone(level)).not.toBe("var(--tm-ref)");
    }
  });
});
