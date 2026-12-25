// @vitest-environment jsdom
import { Activity, startTransition, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  softHalt: { lockedAt: "2026-12-20T08:00:00.000Z", unlabeledTrades: [] },
} as unknown as RiskLockView;
const HALT_UNLABELED = {
  ...HALT,
  softHalt: { lockedAt: "2026-12-20T08:00:00.000Z", unlabeledTrades: [{ id: "t1", symbol: "FPT" }, { id: "t2", symbol: "HPG" }] },
} as unknown as RiskLockView;

type Field = HTMLInputElement;
const set = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const submit = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

// Mặc định 1 giây không đủ khi máy bận chạy cả bộ test.
configure({ asyncUtilTimeout: 5000 });

beforeEach(() => Object.values(a).forEach((f) => f.mockReset()));
afterEach(cleanup);

/** Next (cacheComponents) giữ trang cũ trong <Activity> ẩn khi chuyển trang. */
const page = (visible: boolean, children: React.ReactNode) => (
  <Activity mode={visible ? "visible" : "hidden"}>{children}</Activity>
);

describe("Rời trang rồi quay lại", () => {
  it("form đã lưu thành công không bị đặt lại lần nữa; lưu lần hai vẫn đặt lại", async () => {
    a.createApiKeyAction
      .mockResolvedValueOnce({ success: true, key: "khoa-1" })
      .mockResolvedValueOnce({ success: true, key: "khoa-2" });
    const card = <ApiKeysCard keys={[]} max={5} />;
    const { rerender } = render(page(true, card));
    const key = screen.getByLabelText("Tên khoá mới") as Field;
    set(key, "Máy một");
    submit("Tạo khoá");
    await screen.findByText("khoa-1");
    await waitFor(() => expect(key.value).toBe(""));

    set(key, "đang gõ dở");
    rerender(page(false, card));
    rerender(page(true, card));
    expect((screen.getByLabelText("Tên khoá mới") as Field).value).toBe("đang gõ dở");

    submit("Tạo khoá");
    await screen.findByText("khoa-2");
    await waitFor(() => expect(key.value).toBe(""));
  });
});

describe("Khoá API vừa tạo", () => {
  const FAKE = "tl_KHOA_GIA_CHO_TEST";
  const card = <ApiKeysCard keys={[]} max={5} />;

  it("hiện một lần rồi mất khi rời trang; không gửi ngược lên máy chủ, không nằm trong bộ nhớ trình duyệt", async () => {
    a.createApiKeyAction.mockImplementation(async () => ({ success: true, key: FAKE }));
    const { rerender, container } = render(page(true, card));
    set(screen.getByLabelText("Tên khoá mới"), "Máy một");
    submit("Tạo khoá");
    await screen.findByText(FAKE);
    // Vẽ lại khi vẫn ở trên trang thì khoá còn đó để sao chép.
    rerender(page(true, card));
    expect(screen.getByText(FAKE)).toBeTruthy();

    rerender(page(false, card));
    await waitFor(() => expect(container.innerHTML).not.toContain(FAKE));
    rerender(page(true, card));
    expect(container.innerHTML).not.toContain(FAKE);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(FAKE);

    set(screen.getByLabelText("Tên khoá mới"), "Máy hai");
    submit("Tạo khoá");
    await waitFor(() => expect(a.createApiKeyAction).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(a.createApiKeyAction.mock.calls[1][0] ?? null)).not.toContain(FAKE);
  });

  it("khoá vừa tạo được cuộn cho lộ ra, một lần", async () => {
    const shown: string[] = [];
    Element.prototype.scrollIntoView = function () {
      shown.push(this.textContent ?? "");
    };
    try {
      a.createApiKeyAction.mockImplementation(async () => ({ success: true, key: FAKE }));
      const { rerender } = render(card);
      submit("Tạo khoá");
      await screen.findByText(FAKE);
      await waitFor(() => expect(shown).toHaveLength(1));
      expect(shown[0]).toContain(FAKE);
      rerender(card);
      expect(shown).toHaveLength(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("rời trang khi đang tạo: khoá hiện ở lần quay lại đầu tiên, vì chưa ai thấy nó", async () => {
    let done!: (v: unknown) => void;
    a.createApiKeyAction.mockReturnValue(new Promise((r) => (done = r)));
    const { rerender } = render(page(true, card));
    submit("Tạo khoá");
    await screen.findByText("Đang tạo…");
    rerender(page(false, card));
    done({ success: true, key: FAKE });
    rerender(page(true, card));
    await screen.findByText(FAKE);
    rerender(page(false, card));
    rerender(page(true, card));
    expect(screen.queryByText(FAKE)).toBeNull();
  });
});

/** Màn Sổ lệnh như Next vẽ: kết quả của action và trạng thái mới tới cùng một lượt. */
let setView: (v: RiskLockView) => void;
function Live({ first }: { first: RiskLockView }) {
  const [view, set] = useState(first);
  useEffect(() => {
    setView = set;
  }, []);
  return <RiskLockPanel view={view} />;
}
const reply = (result: object, view?: object) => async () => {
  if (view) startTransition(() => setView(view as RiskLockView));
  return { ...result };
};

describe("Khoá rủi ro", () => {
  it("review xong: câu xác nhận còn thấy sau khi khối review biến mất, và không hiện lại ở lần tạm dừng sau", async () => {
    const DONE = "Đã ghi review; soft halt đã mở.";
    a.recordHaltReview.mockImplementation(reply({ success: true, message: DONE }, BASE));
    render(<Live first={HALT} />);
    set(screen.getByLabelText("Nguyên nhân"), "x");
    set(screen.getByLabelText("Điều chỉnh"), "y");
    submit("Ghi review");
    await screen.findByText(DONE);
    expect(screen.queryByLabelText("Nguyên nhân")).toBeNull();
    const later = { lockedAt: "2027-01-05T08:00:00.000Z", unlabeledTrades: [] };
    act(() => setView({ ...HALT, softHalt: later } as RiskLockView));
    expect(screen.queryByText(DONE)).toBeNull();
  });

  it("trạng thái đổi khỏi câu báo một lần thì bỏ hẳn, kể cả khi quay lại giá trị cũ từ nơi khác", async () => {
    const ON = "Kill switch đã bật: tạo lệnh tiền thật mới đang khoá.";
    a.engageKillSwitch.mockImplementation(async () => ({ success: true, message: ON }));
    const at = (killSwitchActive: boolean) => <RiskLockPanel view={{ ...BASE, killSwitchActive } as RiskLockView} />;
    const { rerender } = render(at(false));
    submit("Bật kill switch");
    await waitFor(() => expect(a.engageKillSwitch).toHaveBeenCalled());
    rerender(at(true));
    await screen.findByText(ON);
    rerender(at(false));
    expect(screen.queryByText(ON)).toBeNull();
    rerender(at(true));
    expect(screen.queryByText(ON)).toBeNull();
  });

  it("một khoá khác đổi thì câu 'đã mở' cũ bị bỏ; báo lỗi cũ cũng không quay lại", async () => {
    const OFF = "Kill switch đã mở.";
    a.releaseKillSwitch.mockImplementation(async () => ({ success: true, message: OFF }));
    a.engageKillSwitch.mockImplementation(async () => ({ ...REJECTED }));
    const on = { ...BASE, killSwitchActive: true } as RiskLockView;
    const { rerender } = render(<RiskLockPanel view={on} />);
    set(screen.getByLabelText(/Lý do mở lại/), "x");
    submit("Mở lại kill switch");
    await waitFor(() => expect(a.releaseKillSwitch).toHaveBeenCalled());
    rerender(<RiskLockPanel view={BASE} />);
    await screen.findByText(OFF);
    rerender(<RiskLockPanel view={HALT} />);
    expect(screen.queryByText(OFF)).toBeNull();
    rerender(<RiskLockPanel view={BASE} />);
    expect(screen.queryByText(OFF)).toBeNull();

    submit("Bật kill switch");
    await screen.findByText("Máy chủ từ chối.");
    rerender(<RiskLockPanel view={on} />);
    rerender(<RiskLockPanel view={BASE} />);
    expect(screen.queryByText("Máy chủ từ chối.")).toBeNull();
  });

  it.each([
    ["review", HALT, "Ghi review", "recordHaltReview", { cause: "a", adjustment: "b" }],
    ["gán nhãn", HALT_UNLABELED, "Gán nhãn", "labelClosedTradeDiscipline", { tradeId: "t1" }],
    ["bật kill switch", BASE, "Bật kill switch", "engageKillSwitch", { reason: "a" }],
    ["mở kill switch", { ...BASE, killSwitchActive: true }, "Mở lại kill switch", "releaseKillSwitch", { reason: "a" }],
  ] as const)("form %s khoá khi đang gửi và vẫn gửi đủ", async (_name, view, button, action, values) => {
    let done!: (v: unknown) => void;
    a[action].mockImplementation(() => new Promise((r) => (done = r)));
    render(<RiskLockPanel view={view as unknown as RiskLockView} />);
    const form = screen.getAllByRole("button", { name: button })[0].closest("form")!;
    for (const [name, value] of Object.entries(values)) {
      set(form.querySelector(`[name="${name}"]`)!, value);
    }
    fireEvent.click(form.querySelector("button")!);
    await waitFor(() => expect(a[action]).toHaveBeenCalled());
    const open = () => [...form.querySelectorAll("input, select, textarea, button")].filter((e) => !e.matches(":disabled"));
    await waitFor(() => expect(open()).toEqual([]));
    expect(Object.fromEntries(a[action].mock.calls[0][1] as FormData)).toMatchObject(values);
    done(REJECTED);
    await screen.findByText("Máy chủ từ chối.");
    expect(open()).not.toEqual([]);
  });

  it("mở kill switch khi chưa có vốn: câu 'vẫn khoá' bị bỏ khi trạng thái chung đổi sang Mở", async () => {
    const STILL = "Kill switch đã mở; tạo lệnh vẫn khoá vì một khoá khác đang hiệu lực.";
    const noCapital = { ...BASE, status: "UNAVAILABLE", locked: true } as RiskLockView;
    a.releaseKillSwitch.mockImplementation(reply({ success: true, message: STILL }, noCapital));
    render(<Live first={{ ...noCapital, killSwitchActive: true }} />);
    set(screen.getByLabelText(/Lý do mở lại/), "x");
    submit("Mở lại kill switch");
    await screen.findByText(STILL);
    act(() => setView(BASE));
    expect(screen.queryByText(STILL)).toBeNull();
    act(() => setView(noCapital));
    expect(screen.queryByText(STILL)).toBeNull();
  });

  it("review ghi rồi mà vẫn tạm dừng: câu đó bị bỏ khi lần tạm dừng được mở từ nơi khác", async () => {
    const STILL = "Đã ghi review, nhưng soft halt vẫn hiệu lực.";
    a.recordHaltReview.mockImplementation(reply({ success: true, message: STILL }));
    render(<Live first={HALT} />);
    set(screen.getByLabelText("Nguyên nhân"), "x");
    set(screen.getByLabelText("Điều chỉnh"), "y");
    submit("Ghi review");
    await screen.findByText(STILL);
    act(() => setView(BASE));
    expect(screen.queryByText(STILL)).toBeNull();
  });

  it("hai kết quả tới cùng lúc: review bị từ chối vẫn thấy, cạnh form của nó", async () => {
    const ON = "Kill switch đã bật: tạo lệnh tiền thật mới đang khoá.";
    let review!: (v: unknown) => void;
    let engage!: (v: unknown) => void;
    a.recordHaltReview.mockImplementation(() => new Promise((r) => (review = r)));
    a.engageKillSwitch.mockImplementation(() => new Promise((r) => (engage = r)));
    render(<Live first={HALT} />);
    set(screen.getByLabelText("Nguyên nhân"), "x");
    set(screen.getByLabelText("Điều chỉnh"), "y");
    submit("Ghi review");
    submit("Bật kill switch");
    await waitFor(() => expect(a.engageKillSwitch).toHaveBeenCalled());
    await act(async () => {
      review(REJECTED);
      startTransition(() => setView({ ...HALT, killSwitchActive: true }));
      engage({ success: true, message: ON });
    });
    await screen.findByText(ON);
    expect(screen.getByText("Máy chủ từ chối.")).toBeTruthy();
    expect((screen.getByLabelText("Nguyên nhân") as Field).value).toBe("x");
  });

  it("review bị từ chối rồi mới bật kill switch: câu từ chối không bị kết quả sau che mất", async () => {
    a.recordHaltReview.mockImplementation(reply(REJECTED));
    a.engageKillSwitch.mockImplementation(reply({ success: true, message: "Đã bật." }, { ...HALT, killSwitchActive: true }));
    render(<Live first={HALT} />);
    set(screen.getByLabelText("Nguyên nhân"), "x");
    set(screen.getByLabelText("Điều chỉnh"), "y");
    submit("Ghi review");
    await screen.findByText("Máy chủ từ chối.");
    submit("Bật kill switch");
    await screen.findByText("Đã bật.");
    expect(screen.getByText("Máy chủ từ chối.")).toBeTruthy();
  });

  it.each([
    ["mở kill switch", "Mở lại kill switch", "releaseKillSwitch", { ...BASE, killSwitchActive: true }],
    ["review", "Ghi review", "recordHaltReview", HALT],
  ] as const)("%s bị từ chối đúng lúc form biến mất (đã mở từ nơi khác): vẫn thấy lý do", async (_n, button, action, first) => {
    a[action].mockImplementation(reply(REJECTED, BASE));
    render(<Live first={first as RiskLockView} />);
    document.querySelectorAll("textarea").forEach((t) => set(t, "x"));
    submit(button);
    await screen.findByText("Máy chủ từ chối.");
    expect(screen.queryByRole("button", { name: button })).toBeNull();
  });

  it("form biến mất cùng lúc có kết quả: tiêu điểm về câu báo thành công", async () => {
    const DONE = "Đã ghi review; soft halt đã mở.";
    // Như Next: kết quả và trạng thái mới tới trong cùng một lần vẽ.
    function Page() {
      const [halted, setHalted] = useState(true);
      a.recordHaltReview.mockImplementation(async () => {
        startTransition(() => setHalted(false));
        return { success: true, message: DONE };
      });
      return <RiskLockPanel view={halted ? HALT : BASE} />;
    }
    render(<Page />);
    set(screen.getByLabelText("Nguyên nhân"), "x");
    set(screen.getByLabelText("Điều chỉnh"), "y");
    screen.getByRole("button", { name: "Ghi review" }).focus();
    submit("Ghi review");
    const done = await screen.findByText(DONE);
    expect(screen.queryByLabelText("Nguyên nhân")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(done));
  });

  it("gán nhãn cho lệnh cuối cùng: câu xác nhận còn thấy sau khi danh sách biến mất", async () => {
    a.labelClosedTradeDiscipline.mockImplementation(async () => ({ success: true, message: "Đã gán cho FPT." }));
    const { rerender } = render(<RiskLockPanel view={HALT_UNLABELED} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Gán nhãn" })[0]);
    await screen.findByText("Đã gán cho FPT.");
    rerender(<RiskLockPanel view={HALT} />);
    expect(screen.getByText("Đã gán cho FPT.")).toBeTruthy();
  });

  it("mở kill switch khi còn tạm dừng, rồi review: chỉ còn kết quả mới nhất", async () => {
    const OLD = "Kill switch đã mở; tạo lệnh vẫn khoá vì một khoá khác đang hiệu lực.";
    a.releaseKillSwitch.mockImplementation(async () => ({ success: true, message: OLD }));
    a.recordHaltReview.mockImplementation(async () => ({ success: true, message: "Đã ghi review; soft halt đã mở." }));
    const { rerender } = render(<RiskLockPanel view={{ ...HALT, killSwitchActive: true } as RiskLockView} />);
    set(screen.getByLabelText(/Lý do mở lại/), "đã nghỉ đủ");
    submit("Mở lại kill switch");
    await waitFor(() => expect(a.releaseKillSwitch).toHaveBeenCalled());
    rerender(<RiskLockPanel view={HALT} />);
    await screen.findByText(OLD);
    set(screen.getByLabelText("Nguyên nhân"), "x");
    set(screen.getByLabelText("Điều chỉnh"), "y");
    submit("Ghi review");
    await screen.findByText("Đã ghi review; soft halt đã mở.");
    rerender(<RiskLockPanel view={BASE} />);
    expect(screen.queryByText(OLD)).toBeNull();
  });

  it("câu báo của kill switch khớp trạng thái đang có, và vẫn thấy xác nhận sau khi bật/mở", async () => {
    const ON = "Kill switch đã bật: tạo lệnh tiền thật mới đang khoá.";
    const OFF = "Đã mở lại kill switch.";
    // Mỗi lần gọi trả một object MỚI, như máy chủ thật.
    a.engageKillSwitch.mockImplementation(async () => ({ success: true, message: ON }));
    a.releaseKillSwitch.mockResolvedValueOnce(REJECTED).mockImplementation(async () => ({ success: true, message: OFF }));
    const view = (killSwitchActive: boolean) => <RiskLockPanel view={{ ...BASE, killSwitchActive } as RiskLockView} />;
    const { rerender } = render(view(false));

    submit("Bật kill switch");
    await waitFor(() => expect(a.engageKillSwitch).toHaveBeenCalled());
    rerender(view(true));
    await screen.findByText(ON);

    set(screen.getByLabelText(/Lý do mở lại/), "đã nghỉ đủ");
    submit("Mở lại kill switch");
    await screen.findByText("Máy chủ từ chối.");
    submit("Mở lại kill switch");
    await waitFor(() => expect(a.releaseKillSwitch).toHaveBeenCalledTimes(2));
    rerender(view(false));
    await screen.findByText(OFF);
    expect(screen.queryByText(ON)).toBeNull();

    submit("Bật kill switch");
    await waitFor(() => expect(a.engageKillSwitch).toHaveBeenCalledTimes(2));
    rerender(view(true));
    await screen.findByText(ON);
    expect(screen.queryByText(OFF)).toBeNull();

    // Mở lại từ nơi khác: câu "đã bật" không còn đúng nên không được hiện.
    rerender(view(false));
    expect(screen.queryByText(ON)).toBeNull();
  });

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
    await waitFor(() => expect(cause.value).toBe(""));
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
    await waitFor(() => expect(fpt.value).toBe(""));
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

  it("đang lưu thì không ô nào đổi được; giá trị gửi vẫn đủ, kể cả lần bấm Xác nhận lưu", async () => {
    let done!: (v: unknown) => void;
    a.updateTradingSettings.mockImplementation(() => new Promise((r) => (done = r)));
    submitCorrection();
    await screen.findByText("Đang lưu…");
    const form = document.querySelector("form")!;
    const controls = () => [...form.querySelectorAll("input:not([type=hidden]), select, button")];
    expect(controls().length).toBeGreaterThanOrEqual(10);
    expect(controls().filter((el) => !el.matches(":disabled"))).toEqual([]);
    const full = {
      accountEquityVnd: "480000000",
      riskPerTradePct: "",
      maxPositionPct: "",
      liquidityCapPct: "",
      capitalChangeMode: "CORRECTION",
      capitalCorrectsEventId: "e2",
      capitalReason: "gõ thừa",
    };
    expect(sent(0)).toEqual(full);

    done({
      success: false,
      needsConfirmation: {
        token: "v1:dau",
        accountEquityVnd: "480000000",
        capitalChangeMode: "CORRECTION",
        capitalCorrectsEventId: "e2",
        description: "Khoá sẽ mở.",
      },
    });
    await screen.findByTestId("capital-lock-confirm");
    expect(controls().filter((el) => el.matches(":disabled"))).toEqual([]);
    submit("Xác nhận lưu");
    await screen.findByText("Đang lưu…");
    expect(controls().filter((el) => !el.matches(":disabled"))).toEqual([]);
    expect(sent(1)).toEqual({ ...full, confirmLockChange: "v1:dau" });
    done({ success: true, message: "Đã lưu." });
    await screen.findByText("Đã lưu.");
  });

  it("lưu xong thì tiêu điểm về chỗ cũ; cần xác nhận thì vào khối cảnh báo, không vào nút", async () => {
    let done!: (v: unknown) => void;
    a.updateTradingSettings.mockImplementation(() => new Promise((r) => (done = r)));
    submitCorrection();
    await screen.findByText("Đang lưu…");
    done(REJECTED);
    await screen.findByText("Máy chủ từ chối.");
    // Trình duyệt thật bỏ tiêu điểm khỏi ô bị khoá; jsdom thì không, nên tự bỏ.
    const save = async (from: HTMLElement, result: unknown) => {
      from.focus();
      submit("Lưu tham số");
      await screen.findByText("Đang lưu…");
      (document.activeElement as HTMLElement).blur();
      done(result);
      await waitFor(() => expect(screen.queryByText("Đang lưu…")).toBeNull());
    };
    const reason = screen.getByLabelText(/^Lý do/);
    await save(reason, REJECTED);
    await waitFor(() => expect(document.activeElement).toBe(reason));

    // Người dùng đã sang chỗ khác trong lúc chờ thì không kéo họ về.
    const elsewhere = document.body.appendChild(document.createElement("button"));
    reason.focus();
    submit("Lưu tham số");
    await screen.findByText("Đang lưu…");
    elsewhere.focus();
    done(REJECTED);
    await waitFor(() => expect(screen.queryByText("Đang lưu…")).toBeNull());
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();

    await save(reason, {
      success: false,
      needsConfirmation: {
        token: "v1:dau",
        accountEquityVnd: "480000000",
        capitalChangeMode: "CORRECTION",
        capitalCorrectsEventId: "e2",
        description: "Khoá sẽ mở.",
      },
    });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("capital-lock-confirm")));
  });

  it("không ô nào giữ tiêu điểm lúc gửi (Safari): khối cảnh báo vẫn được nhận, trừ khi người dùng đã sang chỗ khác", async () => {
    const ask = {
      success: false,
      needsConfirmation: {
        token: "v1:dau",
        accountEquityVnd: "480000000",
        capitalChangeMode: "CORRECTION",
        capitalCorrectsEventId: "e2",
        description: "Khoá sẽ mở.",
      },
    };
    a.updateTradingSettings.mockImplementation(async () => ({ ...ask }));
    expect(document.activeElement).toBe(document.body);
    submitCorrection();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("capital-lock-confirm")));
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    submit("Xác nhận lưu");
    await waitFor(() => expect(a.updateTradingSettings).toHaveBeenCalledTimes(2));
    await screen.findByRole("button", { name: "Xác nhận lưu" });
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("giữ phím Enter: phím lặp sau khi gửi bị chặn cho tới khi nhả", async () => {
    a.updateTradingSettings.mockImplementation(async () => ({ ...REJECTED }));
    submitCorrection();
    await screen.findByText("Máy chủ từ chối.");
    const save = screen.getByRole("button", { name: "Lưu tham số" });
    // fireEvent trả false khi hành vi mặc định (bấm nút) đã bị chặn.
    expect(fireEvent.keyDown(save, { key: "Enter", repeat: true })).toBe(false);
    fireEvent.keyUp(save, { key: "Enter" });
    expect(fireEvent.keyDown(save, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(save, { key: "Enter", repeat: true })).toBe(true);
  });

  it("đổi vốn ngay sau khi lần lưu trước xong: lựa chọn sửa nhập nhầm và lý do được giữ và gửi đúng", async () => {
    let done!: (v: unknown) => void;
    a.updateTradingSettings.mockImplementation(() => new Promise((r) => (done = r)));
    const card = (equity: number) => (
      <TradingParamsCard
        initial={{ accountEquityVnd: equity, riskPerTradePct: null, maxPositionPct: null, liquidityCapPct: null }}
        capital={{ hasLedger: true, correctables: [entry("e1", 100_000_000), entry("e2", 50_000_000)] }}
      />
    );
    const { rerender } = render(card(500_000_000));
    set(screen.getByLabelText("Vốn tài khoản"), "550000000");
    submit("Lưu tham số");
    await screen.findByText("Đang lưu…");
    // Lựa chọn trong lúc chờ không lọt vào được (`click()` tôn trọng ô bị khoá,
    // còn `fireEvent.click` thì không).
    document.querySelector<Field>('input[value="CORRECTION"]')!.click();
    expect((document.querySelector('input[value="FLOW"]') as Field).checked).toBe(true);
    done({ success: true, message: "Đã lưu." });
    await screen.findByText("Đã lưu.");
    rerender(card(550_000_000));

    set(screen.getByLabelText("Vốn tài khoản"), "530000000");
    fireEvent.click(document.querySelector('input[value="CORRECTION"]')!);
    set(screen.getByLabelText("Lần nhập cần sửa"), "e2");
    set(screen.getByLabelText(/^Lý do/), "gõ thừa");
    submit("Lưu tham số");
    await waitFor(() => expect(a.updateTradingSettings).toHaveBeenCalledTimes(2));
    expect(sent(1)).toMatchObject({
      accountEquityVnd: "530000000",
      capitalChangeMode: "CORRECTION",
      capitalCorrectsEventId: "e2",
      capitalReason: "gõ thừa",
    });
    done(REJECTED);
    await screen.findByText("Máy chủ từ chối.");
  });

  it("bấm ngay khoảnh khắc kết quả vừa vẽ ra: lựa chọn mới không bị lần lưu trước xoá", async () => {
    a.updateTradingSettings.mockImplementation(async () => ({ success: true, message: "Đã lưu." }));
    render(
      <TradingParamsCard
        initial={{ accountEquityVnd: 500_000_000, riskPerTradePct: null, maxPositionPct: null, liquidityCapPct: null }}
        capital={{ hasLedger: true, correctables: [entry("e1", 100_000_000)] }}
      />,
    );
    set(screen.getByLabelText("Vốn tài khoản"), "480000000");
    // Observer chạy ngay sau khi DOM đổi, trước mọi effect thường của React.
    let clicked = false;
    const watch = new MutationObserver(() => {
      if (clicked || !document.body.textContent!.includes("Đã lưu.")) return;
      clicked = true;
      document.querySelector<Field>('input[value="CORRECTION"]')!.click();
    });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    submit("Lưu tham số");
    await waitFor(() => expect(clicked).toBe(true));
    watch.disconnect();
    await act(async () => {});
    expect((document.querySelector('input[value="CORRECTION"]') as Field).checked).toBe(true);
  });

  it("lưu xong một bản sửa vốn: lần đổi vốn tiếp theo trở về nạp/rút, không mang lý do và lần nhập cũ", async () => {
    a.updateTradingSettings.mockResolvedValue({ success: true, message: "Đã lưu." });
    submitCorrection();
    await screen.findByText("Đã lưu.");
    set(screen.getByLabelText("Vốn tài khoản"), "450000000");
    await waitFor(() => expect((document.querySelector('input[value="FLOW"]') as Field).checked).toBe(true));
    submit("Lưu tham số");
    await waitFor(() => expect(a.updateTradingSettings).toHaveBeenCalledTimes(2));
    expect(sent(1)).toMatchObject({ capitalChangeMode: "FLOW", capitalReason: "" });
    expect(sent(1)).not.toHaveProperty("capitalCorrectsEventId");
  });

  it("lưu xong, chọn sửa nhập nhầm cho lần mới, rời trang rồi quay lại: lựa chọn còn nguyên", async () => {
    a.updateTradingSettings.mockResolvedValue({ success: true, message: "Đã lưu." });
    const card = (
      <TradingParamsCard
        initial={{ accountEquityVnd: 500_000_000, riskPerTradePct: null, maxPositionPct: null, liquidityCapPct: null }}
        capital={{ hasLedger: true, correctables: [entry("e1", 100_000_000)] }}
      />
    );
    const { rerender } = render(page(true, card));
    submit("Lưu tham số");
    await screen.findByText("Đã lưu.");
    set(screen.getByLabelText("Vốn tài khoản"), "480000000");
    fireEvent.click(document.querySelector('input[value="CORRECTION"]')!);
    set(screen.getByLabelText(/^Lý do/), "gõ thừa");
    rerender(page(false, card));
    rerender(page(true, card));
    expect((document.querySelector('input[value="CORRECTION"]') as Field).checked).toBe(true);
    expect((screen.getByLabelText(/^Lý do/) as Field).value).toBe("gõ thừa");
  });

  it("tham số vốn cần xác nhận: 'Xác nhận lưu' ghi đúng thay đổi đã xem, không thành nạp/rút", async () => {
    a.updateTradingSettings.mockResolvedValue({
      needsConfirmation: {
        token: "v1:dau",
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
    expect(sent(1)).toEqual({ ...sent(0), confirmLockChange: "v1:dau" });
  });
});
