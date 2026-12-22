import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { F3ViewModel } from "@/lib/paper-lab/terminal/f3-view-model";
import { ArenaScreen } from "./arena-screen";

const EMPTY: F3ViewModel = {
  disclaimer: { agentCount: null, decisionCount: null, battleCount: null },
  agents: [],
  agentsEmptyReason: null,
  battles: [],
  battleDetails: {},
  battlesEmptyReason: null,
  hof: [],
  hofEmptyReason: null,
  humanLog: [],
  humanLogEmptyReason: null,
};

const FULL: F3ViewModel = {
  ...EMPTY,
  disclaimer: { agentCount: 2, decisionCount: 31, battleCount: 4 },
  agents: [
    {
      rank: 1,
      agentId: "kien-nhan",
      name: "Kiên nhẫn",
      agentClass: "AI",
      classLabel: "LLM",
      classColor: "var(--tm-ceil)",
      tradeCount: 18,
      winRatePct: 55.6,
      sharpeLike: 1.24,
      pnlPct: 6.42,
      maxDrawdownPct: 3.8,
      navSparkline: [100, 101, 103, 106],
    },
  ],
  battles: [
    {
      id: "b1",
      session: "15/12/2026",
      symbol: "FPT",
      status: "Xong",
      statusColor: "var(--lt-ink-2)",
      agentCount: 2,
      winner: null,
      benchmarkPct: 0.9,
      insight: "",
    },
  ],
};

function html(model: F3ViewModel) {
  return renderToStaticMarkup(<ArenaScreen model={model} loadError={null} stale={null} />);
}

describe("ArenaScreen", () => {
  it("số đếm không đo được hiện dấu gạch, không hiện 0", () => {
    const out = html(EMPTY);
    const counts = out.slice(out.indexOf('data-testid="arena-counts"'));
    expect(counts.slice(0, counts.indexOf("</dl>"))).not.toMatch(/<dd>0<\/dd>/);
    expect(out).toContain("Chưa có danh mục mô phỏng nào được khởi tạo.");
    expect(out).not.toContain('data-testid="arena-board-table"');
  });

  it("bảng xếp hạng có đủ cột số và nút mở chi tiết theo tên tác tử", () => {
    const out = html(FULL);
    const board = out.slice(out.indexOf('data-testid="arena-board-table"'), out.indexOf("</table>"));
    for (const head of ["Tác tử", "Lớp", "Lệnh", "Thắng", "Sharpe", "Sụt tối đa", "NAV", "Lãi/lỗ"]) {
      expect(board).toContain(`>${head}</th>`);
    }
    expect(board).toContain('aria-label="Chi tiết tác tử Kiên nhẫn"');
    expect(board).toContain("1,24");
  });

  it("trận chưa có người thắng ghi rõ số tác tử thay vì để trống", () => {
    const out = html(FULL);
    const start = out.indexOf('data-testid="arena-battles-table"');
    const battles = out.slice(start, out.indexOf("</table>", start));
    expect(battles).toContain("(2 tác tử)");
    expect(battles).toContain('aria-label="Chi tiết trận FPT phiên 15/12/2026"');
  });
});
