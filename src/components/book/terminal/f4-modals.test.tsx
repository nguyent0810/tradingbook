// @vitest-environment jsdom
import { Activity, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { F4ClosedRow, F4OpenRow } from "@/lib/trades/terminal/f4-view-model";

/** React 19 tự đặt lại form sau action, kể cả khi action trả về lỗi. */
const actions = vi.hoisted(() => ({
  closeTrade: vi.fn(),
  createManualTrade: vi.fn(),
  previewManualTradeLevels: vi.fn(),
  updateTradeExitNote: vi.fn(),
  updateTradeStopLoss: vi.fn(),
}));
vi.mock("@/app/actions/trades", () => actions);
vi.mock("@/components/risk-locks/risk-lock-notice", () => ({ RiskLockNotice: () => null }));

const { ClosedTradeModal, ManualTradeModal, PositionModal } = await import("./f4-modals");

const OPEN = {
  id: "t1",
  symbol: "FPT",
  direction: "MUA",
  quantity: 100,
  entryPrice: 100,
  markPrice: 110,
  markPriceInTradeUnit: 110,
  priceUnitLabel: "nghìn ₫",
  stopLoss: 95,
  takeProfit: null,
  unrealizedVnd: 1_000_000,
  unrealizedPct: 10,
  rMultiple: 2,
  holdingDays: 3,
  healthColor: "var(--tm-up)",
} as unknown as F4OpenRow;

const CLOSED: F4ClosedRow = {
  id: "t2",
  symbol: "HPG",
  entryLabel: "01/12",
  exitLabel: "10/12",
  quantity: 100,
  entryPrice: 25,
  exitPrice: 27,
  realizedPnlVnd: 200_000,
  rMultiple: 1,
  reason: "Chạm chốt lời",
  color: "var(--tm-up)",
};

const REJECTED = { success: false, message: "Máy chủ từ chối." };
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const submit = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => Object.values(actions).forEach((a) => a.mockReset()));
afterEach(cleanup);

describe("Form ở Sổ lệnh: máy chủ từ chối thì giữ nguyên những gì đã gõ", () => {
  it("đóng vị thế: giá thoát, lý do, ghi chú", async () => {
    actions.closeTrade.mockResolvedValue(REJECTED);
    const onClose = vi.fn();
    render(<PositionModal row={OPEN} onClose={onClose} />);
    type("position-exit-price", "108.5");
    type("position-exit-reason", "TIME_STOP");
    type("position-exit-note", "giữ quá lâu");
    submit("Đóng vị thế");
    await screen.findByText("Máy chủ từ chối.");

    expect(field("position-exit-price").value).toBe("108.5");
    expect(field("position-exit-reason").value).toBe("TIME_STOP");
    expect(field("position-exit-note").value).toBe("giữ quá lâu");
    expect(onClose).not.toHaveBeenCalled();

    // Gửi lại: máy chủ phải nhận đúng những gì đang hiện.
    submit("Đóng vị thế");
    await waitFor(() => expect(actions.closeTrade).toHaveBeenCalledTimes(2));
    expect(Object.fromEntries(actions.closeTrade.mock.calls[1][1] as FormData)).toEqual({
      tradeId: "t1",
      exitPrice: "108.5",
      exitReason: "TIME_STOP",
      exitNote: "giữ quá lâu",
    });
  });

  it("ghi lệnh tay: mọi ô", async () => {
    actions.createManualTrade.mockResolvedValue(REJECTED);
    render(<ManualTradeModal onClose={vi.fn()} />);
    const typed = {
      symbol: "FPT",
      entryPrice: "100",
      quantity: "200",
      stopLoss: "95",
      takeProfit: "115",
      fees: "0.3",
      notes: "khớp ngoài hệ thống",
    };
    for (const [name, value] of Object.entries(typed)) type(`manual-${name}`, value);
    submit("Ghi vào sổ");
    await screen.findByText("Máy chủ từ chối.");
    for (const [name, value] of Object.entries(typed)) expect(field(`manual-${name}`).value, name).toBe(value);
    expect(Object.fromEntries(actions.createManualTrade.mock.calls[0][1] as FormData)).toEqual(typed);
  });

  it("sửa cắt lỗ", async () => {
    actions.updateTradeStopLoss.mockResolvedValue(REJECTED);
    render(<PositionModal row={OPEN} onClose={vi.fn()} />);
    type("position-stop", "98");
    submit("Dời cắt lỗ");
    await screen.findByText("Máy chủ từ chối.");
    expect(field("position-stop").value).toBe("98");
  });

  it("sửa ghi chú lệnh đã đóng", async () => {
    actions.updateTradeExitNote.mockResolvedValue(REJECTED);
    render(<ClosedTradeModal row={CLOSED} exitNote="cũ" onClose={vi.fn()} />);
    type("closed-exit-note", "ghi chú dài mới viết");
    submit("Lưu ghi chú");
    await screen.findByText("Máy chủ từ chối.");
    expect(field("closed-exit-note").value).toBe("ghi chú dài mới viết");
  });
});

describe("Form ở Sổ lệnh: thành công thì như cũ", () => {
  it("đóng vị thế xong, mở hộp thoại khác, rời trang rồi quay lại: hộp thoại không tự đóng", async () => {
    actions.closeTrade.mockResolvedValue({ success: true, message: "ok" });
    function Page() {
      const [id, setId] = useState<string | null>("t1");
      return (
        <>
          <button onClick={() => setId("t9")}>Mở lệnh khác</button>
          {id ? <PositionModal row={{ ...OPEN, id }} onClose={() => setId(null)} /> : null}
        </>
      );
    }
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Page />
      </Activity>
    );
    const { rerender } = render(page("visible"));
    submit("Đóng vị thế");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    submit("Mở lệnh khác");
    type("position-exit-note", "đang gõ dở");
    rerender(page("hidden"));
    rerender(page("visible"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(field("position-exit-note").value).toBe("đang gõ dở");
  });

  it.each([
    ["đóng vị thế", "closeTrade", "Đóng vị thế", "position-exit-note", "exitNote"],
    ["ghi lệnh tay", "createManualTrade", "Ghi vào sổ", "manual-notes", "notes"],
  ] as const)("%s: cả form khoá khi đang gửi, vẫn gửi đủ, xong thì trả tiêu điểm", async (_n, action, button, id, name) => {
    let done!: (v: unknown) => void;
    actions[action].mockReturnValue(new Promise((r) => (done = r)));
    render(action === "closeTrade" ? <PositionModal row={OPEN} onClose={vi.fn()} /> : <ManualTradeModal onClose={vi.fn()} />);
    type(id, "chữ đã gõ");
    const trigger = screen.getByRole("button", { name: button });
    trigger.focus();
    submit(button);
    await waitFor(() => expect(field(id).matches(":disabled")).toBe(true));
    const form = field(id).closest("form")!;
    expect([...form.querySelectorAll("input, select, button")].filter((e) => !e.matches(":disabled"))).toEqual([]);
    expect((actions[action].mock.calls[0][1] as FormData).get(name)).toBe("chữ đã gõ");
    (document.activeElement as HTMLElement).blur();
    done(REJECTED);
    await screen.findByText("Máy chủ từ chối.");
    expect(field(id).matches(":disabled")).toBe(false);
    expect(field(id).value).toBe("chữ đã gõ");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("ghi chú: không gõ thêm được trong lúc đang lưu, nên không có chữ nào bị mất", async () => {
    let done!: (v: unknown) => void;
    actions.updateTradeExitNote.mockReturnValue(new Promise((r) => (done = r)));
    render(<ClosedTradeModal row={CLOSED} exitNote="cũ" onClose={vi.fn()} />);
    expect(field("closed-exit-note").readOnly).toBe(false);
    submit("Lưu ghi chú");
    await screen.findByText("Đang lưu…");
    expect(field("closed-exit-note").readOnly).toBe(true);
    done(REJECTED);
    await screen.findByText("Máy chủ từ chối.");
    expect(field("closed-exit-note").readOnly).toBe(false);
  });

  it("đóng vị thế và ghi lệnh tay: đóng hộp thoại", async () => {
    actions.closeTrade.mockResolvedValue({ success: true, message: "ok" });
    actions.createManualTrade.mockResolvedValue({ success: true, message: "ok" });
    const closePosition = vi.fn();
    render(<PositionModal row={OPEN} onClose={closePosition} />);
    submit("Đóng vị thế");
    await waitFor(() => expect(closePosition).toHaveBeenCalled());
    cleanup();
    const closeManual = vi.fn();
    render(<ManualTradeModal onClose={closeManual} />);
    submit("Ghi vào sổ");
    await waitFor(() => expect(closeManual).toHaveBeenCalled());
  });

  it("sửa cắt lỗ: form về giá trị máy chủ đưa xuống", async () => {
    actions.updateTradeStopLoss.mockResolvedValue({ success: true, message: "Đã dời cắt lỗ." });
    const { rerender } = render(<PositionModal row={OPEN} onClose={vi.fn()} />);
    type("position-stop", "98.004");
    submit("Dời cắt lỗ");
    await screen.findByText("Đã dời cắt lỗ.");
    rerender(<PositionModal row={{ ...OPEN, stopLoss: 98 }} onClose={vi.fn()} />);
    expect(field("position-stop").value).toBe("98");
  });
});
