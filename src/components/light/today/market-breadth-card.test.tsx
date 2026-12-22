import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BreadthContext } from "@/lib/market/breadth-context";
import { MarketBreadthCard } from "./market-breadth-card";

const BASE: BreadthContext = {
  sessionDate: "2026-12-21",
  tradedN: 270,
  suppliedN: 281,
  regime: "NARROW_RALLY",
  index: { close: 1650, ma50: 1640, ma200: 1700 },
  aboveMa50: { pct: 31.5, n: 268 },
  aboveMa200: { pct: 24.1, n: 255 },
  yearExtremes: { highs: 4, lows: 37, n: 250 },
  relative: [
    { sessions: 20, equalWeightPct: -4.2, indexPct: 1.3, n: 268 },
    { sessions: 60, equalWeightPct: -11, indexPct: -2.5, n: 262 },
  ],
  limitDown: { count: 12, runOfTwoOrMore: 3, n: 240, unknownBand: 30 },
};

describe("MarketBreadthCard", () => {
  it("shows the regime, the breadth figures and the floor counts", () => {
    const html = renderToStaticMarkup(<MarketBreadthCard breadth={BASE} />);
    expect(html).toContain("Tăng hẹp");
    expect(html).toContain("31,5%");
    expect(html).toContain("4 / 37");
    expect(html).toContain("Dưới MA200");
    expect(html).toContain("12 mã");
    expect(html).toContain("3 mã");
    expect(html).toContain("30 mã chưa rõ sàn niêm yết");
    expect(html).toContain("giá đóng cửa");
  });

  it("always says it is descriptive, and never colours the regime as a signal", () => {
    const html = renderToStaticMarkup(<MarketBreadthCard breadth={{ ...BASE, regime: "BROAD_ADVANCE" }} />);
    expect(html).toContain("chưa có bằng chứng dự báo");
    expect(html).toContain("không phải chỉ dẫn giao dịch");
    expect(html).not.toContain("lt-pill--up");
    expect(html).not.toContain("lt-pill--down");
  });

  it("does not invent numbers when the universe is too thin", () => {
    const thin: BreadthContext = {
      ...BASE,
      tradedN: 40,
      regime: null,
      aboveMa50: null,
      aboveMa200: null,
      yearExtremes: null,
      relative: [],
      limitDown: { count: 0, runOfTwoOrMore: 0, n: 0, unknownBand: 40 },
    };
    const html = renderToStaticMarkup(<MarketBreadthCard breadth={thin} />);
    expect(html).toContain("Chưa đo được");
    expect(html).toContain("Chưa xếp được chế độ");
    expect(html).not.toContain(">0 mã<");
  });

  it("says so when there is no data at all", () => {
    expect(renderToStaticMarkup(<MarketBreadthCard breadth={null} />)).toContain("Chưa có dữ liệu để đo");
  });
});
