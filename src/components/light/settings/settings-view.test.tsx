import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/actions/auth", () => ({ logout: vi.fn() }));
vi.mock("@/app/actions/trading-settings", () => ({ updateTradingSettings: vi.fn() }));
vi.mock("@/app/actions/profile", () => ({
  deleteAccount: vi.fn(),
  updateDisplayName: vi.fn(),
  updatePassword: vi.fn(),
}));
vi.mock("@/app/actions/api-keys", () => ({ createApiKeyAction: vi.fn(), revokeApiKeyAction: vi.fn() }));

import { SETTINGS_SECTIONS, SettingsView } from "./settings-view";

const html = renderToStaticMarkup(
  <SettingsView
    trading={{ accountEquityVnd: 500_000_000, riskPerTradePct: 0.005, maxPositionPct: null, liquidityCapPct: null }}
    capital={{ hasLedger: false, correctables: [] }}
    profile={{ name: "A", email: "a@b.c" }}
    apiKeys={[]}
    maxApiKeys={5}
    systemStatus={[{ key: "Cơ sở dữ liệu", value: "12 ms", color: "var(--tm-up)" }]}
    session={{ email: "a@b.c", expiresLabel: "01/01/2027", createdLabel: "01/01/2026" }}
  />
);

describe("SettingsView", () => {
  it("mỗi mục trong mục lục trỏ tới đúng một tiêu đề thẻ có trên trang", () => {
    for (const s of SETTINGS_SECTIONS) {
      expect(html).toContain(`href="#${s.id}"`);
      expect(html.split(`<h2 id="${s.id}"`).length - 1).toBe(1);
    }
  });

  it("giữ testid của trang và nút đăng xuất cho di động", () => {
    expect(html).toContain('data-testid="f5-settings"');
    expect(html).toContain('data-testid="settings-signout"');
  });

  it("Xoá tài khoản nằm cuối cùng", () => {
    const danger = html.indexOf('<h2 id="lt-st-danger"');
    for (const s of SETTINGS_SECTIONS.slice(0, -1)) {
      expect(html.indexOf(`<h2 id="${s.id}"`)).toBeLessThan(danger);
    }
  });
});
