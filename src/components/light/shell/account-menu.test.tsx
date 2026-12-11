import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountMenu, accountInitial } from "./account-menu";

vi.mock("@/app/actions/auth", () => ({ logout: async () => {} }));

describe("AccountMenu", () => {
  it("chữ cái đầu viết hoa; thiếu email thì '?'", () => {
    expect(accountInitial("tung@example.com")).toBe("T");
    expect(accountInitial("  ")).toBe("?");
  });

  it("lúc đóng: chỉ có nút, aria-haspopup/expanded, không hiện email trần", () => {
    const html = renderToStaticMarkup(<AccountMenu email="tung@example.com" />);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Tài khoản"');
    expect(html).not.toContain("tung@example.com");
    expect(html).not.toContain('role="menu"');
  });
});
