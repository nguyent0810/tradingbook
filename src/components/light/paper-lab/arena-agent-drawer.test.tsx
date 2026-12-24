// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { F3ViewModel } from "@/lib/paper-lab/terminal/f3-view-model";
import { buildArenaSessionNotices } from "@/lib/paper-lab/terminal/session-notices";
import { ArenaScreen } from "./arena-screen";

// jsdom chưa có showModal/close của <dialog>.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const agent = (rank: number, agentId: string, name: string) => ({
  rank,
  agentId,
  name,
  agentClass: "AI" as const,
  classLabel: "LLM",
  classColor: "var(--tm-ceil)",
  tradeCount: 10,
  winRatePct: 50,
  sharpeLike: 1,
  pnlPct: 2,
  maxDrawdownPct: 3,
  navSparkline: [],
});

const MODEL: F3ViewModel = {
  disclaimer: { agentCount: 2, decisionCount: 10, battleCount: 1 },
  agents: [agent(1, "kien-nhan", "Kiên nhẫn"), agent(2, "dong-luong", "Động lượng")],
  agentsEmptyReason: null,
  battles: [],
  battleDetails: {},
  battlesEmptyReason: null,
  hof: [],
  hofEmptyReason: null,
  humanLog: [],
  humanLogEmptyReason: null,
};

const notices = buildArenaSessionNotices({
  latest: {
    sessionDate: "2026-12-23",
    decisionsNotWritten: [],
    positionsNotAdjusted: [],
    corporateActionsApplied: [
      {
        agentSlug: "kien-nhan",
        agentName: "Kiên nhẫn",
        symbol: "MWG",
        positionId: "c2",
        factor: 0.6,
        source: "adjusted_prices",
        quantityBefore: 1,
        quantityAfter: 1,
        cashVnd: 60000,
        fractionRealizedVnd: 39000,
      },
    ],
  },
  agents: [
    {
      agentSlug: "kien-nhan",
      agentName: "Kiên nhẫn",
      fractionRealizedVnd: 39000,
      realizedPnlVnd: 4_239_000,
      realizedFromTradesVnd: 4_200_000,
      performanceSession: "2026-12-23",
    },
    {
      agentSlug: "dong-luong",
      agentName: "Động lượng",
      fractionRealizedVnd: 0,
      realizedPnlVnd: -1_500_000,
      realizedFromTradesVnd: -1_500_000,
      performanceSession: "2026-12-23",
    },
  ],
});

function openAgent(name: string) {
  render(<ArenaScreen model={MODEL} loadError={null} stale={null} notices={notices} />);
  fireEvent.click(screen.getAllByRole("button", { name: `Chi tiết tác tử ${name}`, hidden: true })[0]);
}

describe("ngăn chi tiết tác tử: lãi/lỗ đã thực hiện tách theo nguồn", () => {
  it("tác tử có tiền phần lẻ: tổng, từ các lệnh, từ phần lẻ, và lời giải thích", () => {
    openAgent("Kiên nhẫn");
    const box = within(screen.getByTestId("arena-agent-realized"));
    expect(box.getByText("+4.239.000 ₫")).toBeTruthy();
    expect(box.getByText("+4.200.000 ₫")).toBeTruthy();
    expect(box.getByText("+39.000 ₫")).toBeTruthy();
    expect(box.getByText(/tính đến phiên 23\/12\/2026/)).toBeTruthy();
    expect(box.getByText(/không có trong bảng lệnh và tỉ lệ thắng/)).toBeTruthy();
  });

  it("vị thế đã quy đổi của tác tử được liệt kê, kèm lưu ý cổ tức tiền mặt", () => {
    openAgent("Kiên nhẫn");
    const box = within(screen.getByTestId("arena-agent-adjustments"));
    expect(box.getByText("MWG")).toBeTruthy();
    expect(box.getByText("1 → 1 cổ phiếu")).toBeTruthy();
    expect(box.getByText(/Nhận 60\.000 ₫ cho phần lẻ, trong đó ghi nhận lãi\/lỗ \+39\.000 ₫/)).toBeTruthy();
    expect(box.getByText(/cổ tức tiền mặt/)).toBeTruthy();
  });

  it("tác tử không có tiền phần lẻ: không vẽ khối nào", () => {
    openAgent("Động lượng");
    expect(screen.queryByTestId("arena-agent-realized")).toBeNull();
    expect(screen.queryByTestId("arena-agent-adjustments")).toBeNull();
  });

  it("phiên chỉ có tiền phần lẻ thì không có băng cảnh báo hay dấu chú thích", () => {
    render(<ArenaScreen model={MODEL} loadError={null} stale={null} notices={notices} />);
    expect(screen.queryByTestId("arena-notice-missing")).toBeNull();
    expect(screen.queryByTestId("arena-notice-unadjusted")).toBeNull();
    expect(screen.queryByTestId("arena-agent-mark")).toBeNull();
  });
});
