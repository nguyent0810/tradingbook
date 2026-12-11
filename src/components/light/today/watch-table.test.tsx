import { describe, expect, it } from "vitest";
import type { F1WatchRow } from "@/lib/dashboard/terminal/f1-view-model";
import { nextWatchSort, sortWatchRows } from "./watch-table";

function row(over: Partial<F1WatchRow> & { symbol: string }): F1WatchRow {
  return {
    state: "Theo dõi",
    stateColor: "var(--tm-floor)",
    stateRank: 1,
    close: null,
    changePct: null,
    rs20: null,
    rsColor: "var(--tm-text-faint)",
    ...over,
  };
}

const ROWS: F1WatchRow[] = [
  row({ symbol: "VCB", close: 91.5, changePct: -0.4, rs20: 3.1, stateRank: 2 }),
  row({ symbol: "AAA", close: 10.5, changePct: null, rs20: -2, stateRank: 0 }),
  row({ symbol: "FPT", close: 138.2, changePct: 1.6, rs20: null, stateRank: 1 }),
];

const syms = (rows: F1WatchRow[]) => rows.map((r) => r.symbol);

describe("sortWatchRows", () => {
  it("không sắp thì giữ thứ tự của bộ nạp", () => {
    expect(syms(sortWatchRows(ROWS, null))).toEqual(["VCB", "AAA", "FPT"]);
  });

  it("sắp theo mã và theo giá hai chiều", () => {
    expect(syms(sortWatchRows(ROWS, { key: "symbol", dir: "asc" }))).toEqual(["AAA", "FPT", "VCB"]);
    expect(syms(sortWatchRows(ROWS, { key: "close", dir: "desc" }))).toEqual(["FPT", "VCB", "AAA"]);
    expect(syms(sortWatchRows(ROWS, { key: "close", dir: "asc" }))).toEqual(["AAA", "VCB", "FPT"]);
  });

  it("ô trống luôn nằm cuối dù chiều nào", () => {
    expect(syms(sortWatchRows(ROWS, { key: "changePct", dir: "desc" }))).toEqual(["FPT", "VCB", "AAA"]);
    expect(syms(sortWatchRows(ROWS, { key: "changePct", dir: "asc" }))).toEqual(["VCB", "FPT", "AAA"]);
    expect(syms(sortWatchRows(ROWS, { key: "rs20", dir: "asc" }))).toEqual(["AAA", "VCB", "FPT"]);
  });

  it("trạng thái sắp theo vòng đời, không theo chữ cái", () => {
    expect(syms(sortWatchRows(ROWS, { key: "state", dir: "desc" }))).toEqual(["VCB", "FPT", "AAA"]);
  });

  it("không đổi mảng gốc", () => {
    sortWatchRows(ROWS, { key: "symbol", dir: "asc" });
    expect(syms(ROWS)).toEqual(["VCB", "AAA", "FPT"]);
  });
});

describe("nextWatchSort", () => {
  it("bấm lần đầu: mã tăng dần, cột số giảm dần; bấm lại thì đảo chiều", () => {
    expect(nextWatchSort(null, "symbol")).toEqual({ key: "symbol", dir: "asc" });
    expect(nextWatchSort(null, "changePct")).toEqual({ key: "changePct", dir: "desc" });
    expect(nextWatchSort({ key: "changePct", dir: "desc" }, "changePct")).toEqual({
      key: "changePct",
      dir: "asc",
    });
    expect(nextWatchSort({ key: "changePct", dir: "asc" }, "close")).toEqual({ key: "close", dir: "desc" });
  });
});
