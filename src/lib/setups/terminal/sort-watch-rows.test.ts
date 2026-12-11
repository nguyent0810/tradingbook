import { describe, expect, it } from "vitest";
import { ariaSortFor, nextWatchSort, sortWatchRows } from "./sort-watch-rows";

const rows = [
  { symbol: "HPG", rs20: 0.05 },
  { symbol: "ACB", rs20: null },
  { symbol: "VNM", rs20: 0.12 },
  { symbol: "FPT", rs20: 0.05 },
];
const syms = (r: { symbol: string }[]) => r.map((x) => x.symbol);

describe("sortWatchRows", () => {
  it("giữ nguyên thứ tự khi chưa chọn sắp xếp, không đổi mảng gốc", () => {
    const out = sortWatchRows(rows, null);
    expect(syms(out)).toEqual(["HPG", "ACB", "VNM", "FPT"]);
    expect(out).not.toBe(rows);
  });
  it("RS giảm dần, RS thiếu xuống cuối, bằng nhau giữ thứ tự gốc", () => {
    expect(syms(sortWatchRows(rows, { key: "rs", dir: "desc" }))).toEqual(["VNM", "HPG", "FPT", "ACB"]);
  });
  it("RS tăng dần vẫn để RS thiếu cuối", () => {
    expect(syms(sortWatchRows(rows, { key: "rs", dir: "asc" }))).toEqual(["HPG", "FPT", "VNM", "ACB"]);
  });
  it("sắp theo mã", () => {
    expect(syms(sortWatchRows(rows, { key: "symbol", dir: "asc" }))).toEqual(["ACB", "FPT", "HPG", "VNM"]);
    expect(syms(sortWatchRows(rows, { key: "symbol", dir: "desc" }))).toEqual(["VNM", "HPG", "FPT", "ACB"]);
  });
});

describe("nextWatchSort / ariaSortFor", () => {
  it("chu kỳ bấm và aria-sort", () => {
    const s1 = nextWatchSort(null, "rs");
    expect(s1).toEqual({ key: "rs", dir: "desc" });
    expect(nextWatchSort(s1, "rs")).toEqual({ key: "rs", dir: "asc" });
    expect(nextWatchSort(s1, "symbol")).toEqual({ key: "symbol", dir: "asc" });
    expect(ariaSortFor(s1, "rs")).toBe("descending");
    expect(ariaSortFor(s1, "symbol")).toBe("none");
    expect(ariaSortFor(null, "rs")).toBe("none");
  });
});
