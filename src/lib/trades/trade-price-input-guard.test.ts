import { describe, expect, it } from "vitest";
import { priceUnitMismatchError, tradePriceUnitLabel } from "./trade-price-input-guard";

const check = (entryPrice: number, price: number) =>
  priceUnitMismatchError({ field: "Giá thoát", entryPrice, price });

describe("priceUnitMismatchError", () => {
  it("lệnh nhập theo đồng: gõ giá theo nghìn ₫ bị từ chối, nêu đơn vị ₫", () => {
    const err = check(20_000, 21);
    expect(err).toContain("nhỏ hơn giá vào");
    expect(err).toContain("Lệnh này ghi giá theo ₫");
    expect(err).toContain("hãy nhập giá thoát theo ₫");
  });

  it("lệnh nghìn ₫: gõ giá theo đồng bị từ chối, nêu đơn vị nghìn ₫", () => {
    const err = check(27.2, 27_850);
    expect(err).toContain("lớn hơn giá vào");
    expect(err).toContain("Lệnh này ghi giá theo nghìn ₫");
  });

  it("giá hợp lệ của cả hai loại lệnh đi qua", () => {
    // Nghìn ₫: thoát lãi, thoát lỗ, trần/sàn nhiều phiên liên tiếp.
    for (const p of [27.85, 25.8, 13.6, 54.4, 81.6]) expect(check(27.2, p), String(p)).toBeNull();
    // Đồng.
    for (const p of [21_350, 19_000, 12_000, 60_000]) expect(check(20_000, p), String(p)).toBeNull();
    // Cổ phiếu giá thấp và giá cao.
    expect(check(0.9, 1.2)).toBeNull();
    expect(check(250, 310)).toBeNull();
  });

  it("biên: lệch đúng 100 lần bị chặn, 99 lần thì chưa", () => {
    expect(check(20, 2_000)).not.toBeNull();
    expect(check(20, 1_980)).toBeNull();
    expect(check(2_000, 20)).not.toBeNull();
    expect(check(1_980, 20)).toBeNull();
  });

  it("không chặn mù khi giá vào không dùng được để so", () => {
    for (const entry of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) expect(check(entry, 21)).toBeNull();
  });

  it("câu lỗi dùng đúng tên trường", () => {
    const err = priceUnitMismatchError({ field: "Cắt lỗ", entryPrice: 20_000, price: 19 });
    expect(err).toMatch(/^Cắt lỗ 19 nhỏ hơn giá vào \(20\.000 ₫\)/);
    expect(err).toContain("hãy nhập cắt lỗ theo ₫");
  });
});

describe("tradePriceUnitLabel", () => {
  it("giá vào từ 1.000 là đồng, dưới đó là nghìn ₫", () => {
    expect(tradePriceUnitLabel(1_000)).toBe("₫");
    expect(tradePriceUnitLabel(999.9)).toBe("nghìn ₫");
  });
});
