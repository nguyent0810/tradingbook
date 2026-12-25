// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RiskLockView } from "@/lib/risk-locks/view";

/** Các form khác của giao diện nhẹ: máy chủ từ chối thì không mất những gì đã gõ. */
const a = vi.hoisted(() => ({
  engageKillSwitch: vi.fn(),
  releaseKillSwitch: vi.fn(),
  recordHaltReview: vi.fn(),
  labelClosedTradeDiscipline: vi.fn(),
  createApiKeyAction: vi.fn(),
  revokeApiKeyAction: vi.fn(),
  updateDisplayName: vi.fn(),
  updatePassword: vi.fn(),
  deleteAccount: vi.fn(),
  updateTradingSettings: vi.fn(),
}));
vi.mock("@/app/actions/risk-locks", () => a);
vi.mock("@/app/actions/api-keys", () => a);
vi.mock("@/app/actions/profile", () => a);
vi.mock("@/app/actions/trading-settings", () => a);

const { RiskLockPanel } = await import("./book/risk-lock-panel");
const { ApiKeysCard } = await import("./settings/api-keys-card");
const { ProfileCard, TradingParamsCard } = await import("./settings/settings-forms");

const REJECTED = { success: false, message: "Máy chủ từ chối." };
const BASE = {
  status: "OPEN",
  locked: false,
  label: "Mở",
  reasons: [],
  killSwitchActive: false,
  hardCap: false,
  softHalt: null,
} as unknown as RiskLockView;
const HALT = {
  ...BASE,
  status: "SOFT_HALT",
  locked: true,
  softHalt: { unlabeledTrades: [] },
} as unknown as RiskLockView;
const HALT_UNLABELED = {
  ...HALT,
  softHalt: { unlabeledTrades: [{ id: "t1", symbol: "FPT" }, { id: "t2", symbol: "HPG" }] },
} as unknown as RiskLockView;

type Field = HTMLInputElement;
const set = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const submit = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => Object.values(a).forEach((f) => f.mockReset()));
afterEach(cleanup);

describe("Khoá rủi ro", () => {
  it("review sau tạm dừng giữ nguyên nhân và điều chỉnh khi bị từ chối, xoá khi thành công", async () => {
    a.recordHaltReview.mockResolvedValueOnce(REJECTED).mockResolvedValueOnce({ success: true, message: "Đã ghi." });
    render(<RiskLockPanel view={HALT} />);
    const cause = screen.getByLabelText("Nguyên nhân") as Field;
    const adjustment = screen.getByLabelText("Điều chỉnh") as Field;
    set(cause, "vào lệnh quá dày");
    set(adjustment, "tối đa hai lệnh mỗi tuần");
    submit("Ghi review");
    await screen.findByText("Máy chủ từ chối.");
    expect(cause.value).toBe("vào lệnh quá dày");
    expect(adjustment.value).toBe("tối đa hai lệnh mỗi tuần");
    submit("Ghi review");
    await screen.findByText("Đã ghi.");
    expect(cause.value).toBe("");
  });

  it("lý do bật và mở lại kill switch", async () => {
    a.engageKillSwitch.mockResolvedValue(REJECTED);
    a.releaseKillSwitch.mockResolvedValue(REJECTED);
    render(<RiskLockPanel view={BASE} />);
    const engage = screen.getByLabelText("Lý do bật kill switch") as Field;
    set(engage, "mệt");
    submit("Bật kill switch");
    await screen.findByText("Máy chủ từ chối.");
    expect(engage.value).toBe("mệt");
    cleanup();
    render(<RiskLockPanel view={{ ...BASE, killSwitchActive: true } as RiskLockView} />);
    const release = screen.getByLabelText(/Lý do mở lại/) as Field;
    set(release, "đã nghỉ đủ");
    submit("Mở lại kill switch");
    await screen.findByText("Máy chủ từ chối.");
    expect(release.value).toBe("đã nghỉ đủ");
  });

  it("nhãn Tuân thủ: từ chối thì giữ; thành công chỉ đặt lại đúng dòng vừa gửi", async () => {
    a.labelClosedTradeDiscipline
      .mockResolvedValueOnce(REJECTED)
      .mockResolvedValueOnce({ success: true, message: "Đã gán." });
    render(<RiskLockPanel view={HALT_UNLABELED} />);
    const fpt = screen.getByLabelText("Nhãn Tuân thủ cho FPT") as Field;
    const hpg = screen.getByLabelText("Nhãn Tuân thủ cho HPG") as Field;
    set(fpt, "FOLLOWED_PLAN");
    set(hpg, "EMOTIONAL_EXIT");
    const button = () => screen.getAllByRole("button", { name: "Gán nhãn" })[0];
    fireEvent.click(button());
    await screen.findByText("Máy chủ từ chối.");
    expect(fpt.value).toBe("FOLLOWED_PLAN");
    fireEvent.click(button());
    await screen.findByText("Đã gán.");
    expect(fpt.value).toBe("");
    expect(hpg.value).toBe("EMOTIONAL_EXIT");
  });
});

describe("Cài đặt", () => {
  it("tên khoá API và tên hiển thị", async () => {
    a.createApiKeyAction.mockResolvedValue(REJECTED);
    a.updateDisplayName.mockResolvedValue(REJECTED);
    render(<ApiKeysCard keys={[]} max={5} />);
    const key = screen.getByLabelText("Tên khoá mới") as Field;
    set(key, "Máy ở nhà");
    submit("Tạo khoá");
    await screen.findByText("Máy chủ từ chối.");
    expect(key.value).toBe("Máy ở nhà");
    cleanup();
    render(<ProfileCard name="Cũ" email="a@example.test" />);
    const name = screen.getByLabelText("Tên hiển thị") as Field;
    set(name, "Tên mới");
    submit("Lưu tên");
    await screen.findByText("Máy chủ từ chối.");
    expect(name.value).toBe("Tên mới");
  });

  const entry = (id: string, amountVnd: number) => ({
    id,
    kind: "DEPOSIT" as const,
    amountVnd,
    effectiveAmountVnd: amountVnd,
    recordedAt: "2026-12-24T02:00:00.000Z",
    deadline: "2026-12-25T02:00:00.000Z",
  });
  const sent = (n: number) => Object.fromEntries(a.updateTradingSettings.mock.calls[n][1] as FormData);
  /** Chọn "sửa nhập nhầm" cho lần nhập e2 rồi gửi. */
  function submitCorrection() {
    render(
      <TradingParamsCard
        initial={{ accountEquityVnd: 500_000_000, riskPerTradePct: null, maxPositionPct: null, liquidityCapPct: null }}
        capital={{ hasLedger: true, correctables: [entry("e1", 100_000_000), entry("e2", 50_000_000)] }}
      />,
    );
    set(screen.getByLabelText("Vốn tài khoản"), "480000000");
    fireEvent.click(document.querySelector('input[value="CORRECTION"]')!);
    set(screen.getByLabelText("Lần nhập cần sửa"), "e2");
    set(screen.getByLabelText(/^Lý do/), "gõ thừa");
    submit("Lưu tham số");
  }

  it("tham số vốn bị từ chối: gửi lại vẫn là sửa nhập nhầm, đúng lần nhập đã chọn", async () => {
    a.updateTradingSettings.mockResolvedValue(REJECTED);
    submitCorrection();
    await screen.findByText("Máy chủ từ chối.");
    submit("Lưu tham số");
    await waitFor(() => expect(a.updateTradingSettings).toHaveBeenCalledTimes(2));
    expect(sent(0)).toMatchObject({ capitalChangeMode: "CORRECTION", capitalCorrectsEventId: "e2" });
    expect(sent(1)).toEqual(sent(0));
  });

  it("tham số vốn cần xác nhận: 'Xác nhận lưu' ghi đúng thay đổi đã xem, không thành nạp/rút", async () => {
    a.updateTradingSettings.mockResolvedValue({
      needsConfirmation: {
        description: "Khoá sẽ mở.",
        accountEquityVnd: "480000000",
        capitalChangeMode: "CORRECTION",
        capitalCorrectsEventId: "e2",
      },
    });
    submitCorrection();
    await screen.findByTestId("capital-lock-confirm");
    submit("Xác nhận lưu");
    await waitFor(() => expect(a.updateTradingSettings).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual({ ...sent(0), confirmLockChange: "1" });
  });
});
