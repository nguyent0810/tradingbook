import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { F3ViewModel } from "@/lib/paper-lab/terminal/f3-view-model";
import { buildArenaSessionNotices } from "@/lib/paper-lab/terminal/session-notices";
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

  describe("chú thích về phiên", () => {
    const notices = buildArenaSessionNotices({
      latest: {
        sessionDate: "2026-12-23",
        decisionsNotWritten: [{ agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "HPG" }],
        positionsNotAdjusted: [
          { agentSlug: "khac", agentName: "Động lượng", symbol: "SSI", positionId: "p1", factor: null, why: "adjustment_unknown", valuation: null, markKvnd: null },
        ],
      },
    });
    const withNotices = (n: typeof notices) =>
      renderToStaticMarkup(<ArenaScreen model={FULL} loadError={null} stale={null} notices={n} />);

    it("không có chú thích thì HTML giống hệt lúc chưa có tính năng", () => {
      expect(withNotices(null)).toBe(html(FULL));
    });

    it("không đọc được tình trạng phiên: băng lỗi sẵn có nói ra, không có băng chú thích", () => {
      const out = renderToStaticMarkup(
        <ArenaScreen
          model={FULL}
          loadError="loadPaperLabSessionStatus() → Error: connection refused"
          stale={null}
          notices={null}
        />,
      );
      expect(out).toContain("Một phần dữ liệu đấu trường không nạp được");
      expect(out).toContain("loadPaperLabSessionStatus() → Error: connection refused");
      expect(out).not.toContain("arena-notice-");
      // Bảng xếp hạng vẫn còn nguyên.
      expect(out).toContain('data-testid="arena-board-table"');
    });

    it("phiên thường không vẽ thêm gì", () => {
      for (const out of [html(FULL), withNotices(null)]) {
        expect(out).not.toContain("arena-notice-");
        expect(out).not.toContain("arena-agent-mark");
      }
    });

    it("phiên thiếu quyết định và vị thế chưa điều chỉnh giá mỗi thứ một băng", () => {
      const out = withNotices(notices);
      expect(out).toContain('data-testid="arena-notice-missing"');
      expect(out).toContain("Phiên 23/12/2026 thiếu 1 quyết định");
      expect(out).toContain('data-testid="arena-notice-unadjusted"');
      expect(out).toContain("1 vị thế đứng ngoài phiên 23/12/2026");
    });

    it("chỉ có một loại thì chỉ một băng", () => {
      const out = withNotices(
        buildArenaSessionNotices({
          latest: {
            sessionDate: "2026-12-23",
            decisionsNotWritten: [{ agentSlug: "kien-nhan", agentName: "Kiên nhẫn", symbol: "HPG" }],
            positionsNotAdjusted: null,
          },
        }),
      );
      expect(out).toContain('data-testid="arena-notice-missing"');
      expect(out).not.toContain('data-testid="arena-notice-unadjusted"');
    });

    it("dòng của tác tử liên quan có dấu chú thích, đọc được bằng trình đọc màn hình", () => {
      const out = withNotices(notices);
      // Bảng và danh sách di động mỗi nơi một dấu cho "kien-nhan"; "khac" không có dòng.
      expect(out.match(/data-testid="arena-agent-mark"/g)).toHaveLength(2);
      expect(out).toContain("Có chú thích về phiên: Kết quả phiên 23/12/2026 không gồm quyết định trên HPG.");
    });

    it("không in slug hay mã lý do", () => {
      const out = withNotices(notices);
      expect(out).not.toContain("adjustment_unknown");
      expect(out).not.toContain("2026-12-23");
    });
  });
});
