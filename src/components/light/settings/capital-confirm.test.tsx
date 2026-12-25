// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fakeRiskDb } from "@/lib/risk-locks/fake-risk-db.test-helper";

/**
 * Form vốn nối với server action THẬT trên DB trong bộ nhớ: điều được ghi vào sổ
 * vốn phải đúng là điều màn hình vừa hỏi.
 */
const getSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", async () => ({
  prisma: (await import("@/lib/risk-locks/fake-risk-db.test-helper")).fakeRiskDb.prisma,
}));
vi.mock("@/lib/trades/symbol-adv", () => ({ loadSymbolAdvVnd: vi.fn() }));
vi.mock("@/lib/terminal/load-terminal-verdict", () => ({ loadTerminalVerdict: vi.fn() }));
vi.mock("@/lib/trades/load-screen-trade-suggestions", () => ({ loadSetupTradeSuggestion: vi.fn() }));
vi.mock("@/app/actions/profile", () => ({ deleteAccount: vi.fn(), updateDisplayName: vi.fn(), updatePassword: vi.fn() }));

const { updateTradingSettings } = await import("@/app/actions/trading-settings");
const { closeTrade } = await import("@/app/actions/trades");
const { TradingParamsCard } = await import("./settings-forms");

const db = fakeRiskDb.prisma;
const HOUR = 3_600_000;
/** Thứ Hai 2026-11-02, 09:00 giờ VN. */
const T0 = new Date("2026-11-02T02:00:00Z").getTime();
const at = (ms: number) => vi.setSystemTime(new Date(ms));
const formData = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};

type Field = HTMLInputElement;
const equity = () => screen.getByLabelText("Vốn tài khoản") as Field;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const pick = (mode: "FLOW" | "CORRECTION") =>
  fireEvent.click(document.querySelector(`input[name="capitalChangeMode"][value="${mode}"]`)!);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const banner = () => screen.queryByTestId("capital-lock-confirm");
const token = () => document.querySelector<Field>('input[name="confirmLockChange"]')?.value;

// Mặc định 1 giây không đủ khi máy bận chạy cả bộ test.
configure({ asyncUtilTimeout: 5000 });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("TRADING_ACCOUNT_EQUITY_VND", "");
  fakeRiskDb.reset();
  getSession.mockResolvedValue({ userId: "u1", email: "a@b.c" });

  // Vốn 500 tr, một lệnh lỗ 4,5 tr: sửa vốn xuống 30 tr thì lỗ thành −15%, chạm trần cứng.
  await db.trade.create({
    data: {
      id: "aaa",
      userId: "u1",
      symbol: "AAA",
      direction: "LONG",
      status: "OPEN",
      entryDate: new Date(T0 - 24 * HOUR),
      entryPrice: 20,
      quantity: 10_000,
      fees: 0,
      stopLoss: 19,
      initialStopLoss: 19,
      takeProfit: 24,
      stopLoosenedAt: null,
      createdAt: new Date(T0 - 24 * HOUR),
    },
  });
  at(T0 - 24 * HOUR);
  const first = await updateTradingSettings(undefined, formData({ accountEquityVnd: "500000000" }));
  if (first?.needsConfirmation) {
    await updateTradingSettings(
      undefined,
      formData({ accountEquityVnd: "500000000", confirmLockChange: first.needsConfirmation.token }),
    );
  }
  at(T0 - 23 * HOUR);
  await closeTrade(
    undefined,
    formData({ tradeId: "aaa", exitPrice: "19.55", exitReason: "", exitDiscipline: "FOLLOWED_PLAN", exitNote: "" }),
  );
  at(T0 - 22 * HOUR);
  expect(db.capitalEvent.rows).toHaveLength(1);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Mở form, chọn sửa lần nhập 500 tr xuống 30 tr, và để server hỏi. */
async function askedAboutCorrection() {
  const row = db.capitalEvent.rows[0];
  render(
    <TradingParamsCard
      initial={{ accountEquityVnd: 500_000_000, riskPerTradePct: null, maxPositionPct: null, liquidityCapPct: null }}
      capital={{
        hasLedger: true,
        correctables: [
          {
            id: String(row.id),
            kind: "INITIAL",
            amountVnd: 500_000_000,
            effectiveAmountVnd: 500_000_000,
            recordedAt: new Date(T0 - 24 * HOUR).toISOString(),
            deadline: new Date(T0).toISOString(),
          },
        ],
      }}
    />,
  );
  type(equity(), "30000000");
  pick("CORRECTION");
  type(screen.getByLabelText(/^Lý do/), "Vốn thật là 30 triệu.");
  press("Lưu tham số");
  await waitFor(() => expect(banner()).toBeTruthy());
  expect(banner()!.textContent).toContain("Trần lỗ cứng");
  nothingWritten();
  return token()!;
}
function nothingWritten() {
  expect(db.capitalEvent.rows).toHaveLength(1);
  expect(db.userTradingSettings.rows[0]).toMatchObject({ accountEquityVnd: 500_000_000 });
}

describe("Xác nhận đổi vốn, từ form tới sổ", () => {
  it("hỏi, bấm Xác nhận lưu: ghi đúng một sự kiện, đúng điều đã hỏi", async () => {
    expect(await askedAboutCorrection()).toMatch(/^v1:/);
    press("Xác nhận lưu");
    await screen.findByText(/Đã ghi bản sửa nhập nhầm/);
    expect(db.capitalEvent.rows).toHaveLength(2);
    expect(db.capitalEvent.rows[1]).toMatchObject({ kind: "CORRECTION", amountVnd: -470_000_000 });
  });

  it.each([
    ["số tiền", () => type(equity(), "40000000"), /bản sửa nhập nhầm, giảm 460\.000\.000 ₫/, "CORRECTION", -460_000_000],
    ["kiểu", () => pick("FLOW"), /một lần rút vốn 470\.000\.000 ₫\. Trạng thái khoá rủi ro không đổi/, "WITHDRAWAL", -470_000_000],
  ] as const)("đổi %s sau khi được hỏi: hỏi lại điều mới, chưa ghi; bấm lần nữa thì ghi điều mới", async (_n, change, text, kind, amountVnd) => {
    const old = await askedAboutCorrection();
    change();
    // Câu hỏi cũ không còn nói về điều đang có trên form.
    expect(banner()).toBeNull();
    press("Lưu tham số");
    await waitFor(() => expect(banner()?.textContent).toMatch(text));
    expect(banner()!.textContent).toContain("Cần xác nhận thay đổi vốn");
    nothingWritten();
    expect(token()).toMatch(/^v1:/);
    expect(token()).not.toBe(old);

    press("Xác nhận lưu");
    await waitFor(() => expect(db.capitalEvent.rows).toHaveLength(2));
    expect(db.capitalEvent.rows[1]).toMatchObject({ kind, amountVnd });
    await screen.findByText(/^Đã ghi/);
  });

  it.each([
    [
      "sai % rủi ro",
      () => type(screen.getByLabelText("Rủi ro mỗi lệnh"), "abc"),
      () => type(screen.getByLabelText("Rủi ro mỗi lệnh"), "1"),
      /phải là phần trăm/,
    ],
    [
      "hết phiên",
      () => getSession.mockResolvedValue(null),
      () => getSession.mockResolvedValue({ userId: "u1", email: "a@b.c" }),
      /Phiên đăng nhập đã hết hạn/,
    ],
  ] as const)("một lần bị từ chối xen giữa (%s) không làm mất câu hỏi: đổi sang nạp/rút vẫn được hỏi lại", async (_n, breakIt, fixIt, error) => {
    const old = await askedAboutCorrection();
    pick("FLOW");
    breakIt();
    press("Lưu tham số");
    await screen.findByText(error);
    expect(token()).toBe(old);
    fixIt();
    press("Lưu tham số");
    await waitFor(() => expect(banner()?.textContent).toMatch(/một lần rút vốn 470\.000\.000 ₫/));
    nothingWritten();
    expect(token()).not.toBe(old);
  });

  it("bị từ chối ngay ở lần Xác nhận lưu: thấy lỗi, câu hỏi còn đó, xác nhận lại thì ghi đúng", async () => {
    await askedAboutCorrection();
    getSession.mockResolvedValue(null);
    press("Xác nhận lưu");
    await screen.findByText(/Phiên đăng nhập đã hết hạn/);
    expect(banner()).toBeTruthy();
    nothingWritten();
    getSession.mockResolvedValue({ userId: "u1", email: "a@b.c" });
    press("Xác nhận lưu");
    await screen.findByText(/Đã ghi bản sửa nhập nhầm/);
    expect(db.capitalEvent.rows).toHaveLength(2);
    expect(db.capitalEvent.rows[1]).toMatchObject({ kind: "CORRECTION", amountVnd: -470_000_000 });
    expect(token()).toBeUndefined();
  });

  it("Hoàn tác bỏ luôn câu hỏi: một lần nạp sau đó được lưu thẳng", async () => {
    await askedAboutCorrection();
    press("Hoàn tác");
    expect(banner()).toBeNull();
    expect(token()).toBeUndefined();
    type(equity(), "510000000");
    press("Lưu tham số");
    await screen.findByText(/Đã ghi một lần nạp vốn/);
    expect(db.capitalEvent.rows[1]).toMatchObject({ kind: "DEPOSIT", amountVnd: 10_000_000 });
  });
});
