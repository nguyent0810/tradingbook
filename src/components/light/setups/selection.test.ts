import { describe, expect, it } from "vitest";
import { resolveSelected, scopedValue } from "./selection";

const has = (s: string) => ["FPT", "HPG", "MWG"].includes(s);

describe("resolveSelected", () => {
  it("chưa bấm gì: lấy mã trên URL, không có thì dòng đầu", () => {
    expect(resolveSelected({ picked: null, requested: "HPG", has, first: "FPT" })).toBe("HPG");
    expect(resolveSelected({ picked: null, requested: null, has, first: "FPT" })).toBe("FPT");
  });

  it("mã vừa bấm thắng mã trên URL khi URL chưa đổi", () => {
    const picked = { value: "MWG", at: "HPG" };
    expect(resolveSelected({ picked, requested: "HPG", has, first: "FPT" })).toBe("MWG");
  });

  it("URL đổi sang mã khác sau khi đã bấm: theo URL mới, không giữ mã cũ", () => {
    const picked = { value: "MWG", at: null };
    expect(resolveSelected({ picked, requested: "HPG", has, first: "FPT" })).toBe("HPG");
  });

  it("URL bỏ ?symbol sau khi đã bấm: về dòng đầu", () => {
    const picked = { value: "MWG", at: "HPG" };
    expect(resolveSelected({ picked, requested: null, has, first: "FPT" })).toBe("FPT");
  });

  it("mã không còn trong danh sách thì bỏ qua", () => {
    expect(resolveSelected({ picked: { value: "XXX", at: null }, requested: null, has, first: "FPT" })).toBe("FPT");
    expect(resolveSelected({ picked: null, requested: "XXX", has, first: "FPT" })).toBe("FPT");
    expect(resolveSelected({ picked: null, requested: null, has, first: null })).toBeNull();
  });
});

describe("scopedValue", () => {
  it("phân biệt 'đã đóng ngăn' (null) với 'hết hiệu lực' (undefined)", () => {
    expect(scopedValue({ value: null, at: "FPT" }, "FPT")).toBeNull();
    expect(scopedValue({ value: null, at: "FPT" }, "HPG")).toBeUndefined();
    expect(scopedValue(null, "FPT")).toBeUndefined();
  });
});
