import { MISSING_CAPITAL_REASON } from "@/lib/risk-locks/compute-lock-state";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RiskLockView } from "@/lib/risk-locks/view";

vi.mock("@/app/actions/risk-locks", () => ({
  engageKillSwitch: vi.fn(),
  releaseKillSwitch: vi.fn(),
  recordHaltReview: vi.fn(),
  labelClosedTradeDiscipline: vi.fn(),
}));

import { RiskLockPanel } from "./risk-lock-panel";

const BASE: RiskLockView = {
  status: "OPEN",
  locked: false,
  label: "Tạo lệnh tiền thật đang mở",
  reasons: [],
  killSwitchActive: false,
  hardCap: false,
  softHalt: null,
  summary: "Drawdown 0%",
};

const render = (v: Partial<RiskLockView>) => renderToStaticMarkup(<RiskLockPanel view={{ ...BASE, ...v }} />);
const count = (html: string, s: string) => html.split(s).length - 1;

describe("RiskLockPanel — ô số liệu so với ngưỡng", () => {
  const TILES = [
    { key: "Drawdown từ đỉnh vốn", value: "-6,5%", limit: "ngưỡng −8% · trần −15%", used: 0.81 },
    { key: "Chuỗi thua", value: "5/5", limit: "ngưỡng 5 lệnh liên tiếp", used: 1 },
  ];

  it("có ô số liệu thì hiện từng ô thay cho dòng tóm tắt; ô chạm ngưỡng nói bằng chữ", () => {
    const html = render({ tiles: TILES });
    expect(html).toContain('data-testid="risk-lock-tiles"');
    expect(html).toContain("-6,5%");
    expect(html).toContain("lt-bk-tile--warn");
    expect(html).toContain("lt-bk-tile--down");
    expect(count(html, "đã chạm")).toBe(1);
    expect(html).not.toContain("Drawdown 0%");
  });

  it("không có ô số liệu thì giữ dòng tóm tắt", () => {
    const html = render({});
    expect(html).not.toContain("risk-lock-tiles");
    expect(html).toContain("Drawdown 0%");
  });

  it("UNAVAILABLE không hiện ô số liệu", () => {
    const html = render({ status: "UNAVAILABLE", locked: true, reasons: ["x"], summary: null, tiles: TILES });
    expect(html).not.toContain("risk-lock-tiles");
  });
});

describe("RiskLockPanel", () => {
  const capital = MISSING_CAPITAL_REASON;

  it("UNAVAILABLE do thiếu vốn: chip ngắn, lý do một lần, link tới /settings", () => {
    const html = render({
      status: "UNAVAILABLE",
      locked: true,
      label: "Không tính được trạng thái khoá: tạo lệnh mới đang khoá",
      reasons: [capital],
      summary: null,
    });
    expect(html).toContain("Không xác định");
    expect(html).not.toContain("Không tính được trạng thái khoá");
    expect(count(html, capital)).toBe(1);
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Đặt vốn ở Cài đặt →");
    expect(html).not.toContain("lt-banner--error");
    expect(html).toContain("Bật kill switch");
  });

  it("UNAVAILABLE do nguyên nhân khác: không có link Cài đặt, có hướng dẫn", () => {
    const reason = "lỗi khi tính (Error: x).";
    const html = render({ status: "UNAVAILABLE", locked: true, reasons: [reason], summary: null });
    expect(count(html, reason)).toBe(1);
    expect(html).not.toContain("/settings");
    expect(html).toContain("tải lại trang");
  });

  it("SOFT_HALT: chip Tạm dừng, nhãn thiếu và form review còn hoạt động", () => {
    const html = render({
      status: "SOFT_HALT",
      locked: true,
      reasons: ["drawdown chạm ngưỡng"],
      softHalt: { lockedAt: "2026-01-01T00:00:00.000Z", unlabeledTrades: [{ id: "t1", symbol: "FPT" }] },
    });
    expect(html).toContain("Tạm dừng");
    expect(count(html, "drawdown chạm ngưỡng")).toBe(1);
    expect(html).toContain("Gán nhãn Tuân thủ cho các lệnh còn thiếu");
    expect(html).toContain("Ghi review");
    expect(html).toContain("Bật kill switch");
  });

  it("HARD_CAP: chip Đã khoá, không có kill switch hay review", () => {
    const html = render({ status: "HARD_CAP", locked: true, hardCap: true, reasons: ["chạm trần lỗ"] });
    expect(html).toContain("Đã khoá");
    expect(count(html, "chạm trần lỗ")).toBe(1);
    expect(html).toContain("lt-banner--error");
    expect(html).toContain("tài khoản học phí đã đóng");
    expect(html).not.toContain("Bật kill switch");
    expect(html).not.toContain("Ghi review");
  });

  it("KILL_SWITCH: chip Tạm dừng, có form mở lại", () => {
    const html = render({ status: "KILL_SWITCH", locked: true, killSwitchActive: true, reasons: ["bật tay"] });
    expect(html).toContain("Tạm dừng");
    expect(html).toContain("Mở lại kill switch");
  });

  it("OPEN: chip Mở, không có lead khoá, không link Cài đặt", () => {
    const html = render({});
    expect(html).toContain("Mở");
    expect(html).not.toContain("đang khoá");
    expect(html).not.toContain("/settings");
    expect(html).toContain("Bật kill switch");
    // Mở thì không có gì sai: ghi chú trung tính, không dùng nền cảnh báo.
    expect(html).toContain("lt-bk-lock__msg--calm");
    expect(html).not.toContain("lt-banner");
  });

  it("trạng thái luôn có chữ trong chip, không chỉ màu", () => {
    for (const status of ["OPEN", "SOFT_HALT", "HARD_CAP", "UNAVAILABLE"] as const) {
      const html = render({ status, locked: status !== "OPEN", hardCap: status === "HARD_CAP" });
      expect(html).toMatch(/lt-pill[^>]*>.*(Mở|Tạm dừng|Đã khoá|Không xác định)<\/span>/);
    }
  });

  it("đang khoá: lời giải thích vẫn nằm trong băng cảnh báo", () => {
    const html = render({ status: "SOFT_HALT", locked: true, reasons: ["Đã chạm ngưỡng lỗ tuần."] });
    expect(html).toContain("lt-banner lt-bk-lock__msg");
    expect(html).not.toContain("lt-bk-lock__msg--calm");
  });
});
