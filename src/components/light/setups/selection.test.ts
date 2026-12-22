import { describe, expect, it } from "vitest";
import { keepWhileUrlUnchanged, resolveSelected, scopedValue, type Scoped } from "./selection";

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

describe("keepWhileUrlUnchanged", () => {
  it("giữ nguyên lựa chọn khi URL chưa đổi, kể cả khi không có ?symbol=", () => {
    const a: Scoped<string> = { value: "HPG", at: "FPT" };
    const b: Scoped<string> = { value: "HPG", at: null };
    expect(keepWhileUrlUnchanged(a, "FPT")).toBe(a);
    expect(keepWhileUrlUnchanged(b, null)).toBe(b);
    expect(keepWhileUrlUnchanged(null, "FPT")).toBeNull();
  });

  it("lựa chọn cũ không sống lại khi URL quay về giá trị lúc bấm", () => {
    // Mô phỏng đúng thứ tự render của màn: mỗi lần URL đổi, state đi qua hàm này.
    let picked: Scoped<string> | null = null;
    let open: Scoped<{ kind: "setup"; symbol: string } | null> | null = null;
    const render = (requested: string | null) => {
      picked = keepWhileUrlUnchanged(picked, requested);
      open = keepWhileUrlUnchanged(open, requested);
      return resolveSelected({ picked, requested, has, first: "FPT" });
    };

    expect(render("FPT")).toBe("FPT");
    picked = { value: "HPG", at: "FPT" }; // bấm HPG khi URL là ?symbol=FPT
    open = { value: { kind: "setup", symbol: "HPG" }, at: "FPT" };
    expect(render("FPT")).toBe("HPG");
    expect(render("MWG")).toBe("MWG"); // sang ?symbol=MWG
    expect(render("FPT")).toBe("FPT"); // lùi về ?symbol=FPT: HPG không được thắng lại
    expect(picked).toBeNull();
    expect(open).toBeNull();
    expect(scopedValue(open, "FPT")).toBeUndefined();
  });
});
