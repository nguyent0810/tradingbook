import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LIGHT_NAV, LIGHT_NAV_MORE, LightNavView, isNavActive } from "./light-nav";

describe("LightNavView", () => {
  it("một landmark, đủ 5 mục chính và mục phụ có nhãn chữ, biểu tượng ẩn với trình đọc màn hình", () => {
    const html = renderToStaticMarkup(<LightNavView pathname="/dashboard" />);
    expect(html.match(/<nav /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Điều hướng chính"');
    expect(LIGHT_NAV).toHaveLength(5);
    for (const item of [...LIGHT_NAV, ...LIGHT_NAV_MORE]) {
      expect(html).toContain(`href="${item.href}"`);
      expect(html).toContain(`<span>${item.label}</span>`);
    }
    expect(html.match(/class="lt-nav__icon" aria-hidden="true"/g)).toHaveLength(
      LIGHT_NAV.length + LIGHT_NAV_MORE.length,
    );
    expect(html.match(/class="lt-nav__more"/g)).toHaveLength(LIGHT_NAV_MORE.length);
  });

  it("aria-current chỉ ở mục của trang hiện tại, kể cả trang con", () => {
    const html = renderToStaticMarkup(<LightNavView pathname="/book/abc" />);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain(`aria-current="page" href="/book"`);
  });

  it("isNavActive không khớp tiền tố giả (/bookmarks ≠ /book)", () => {
    expect(isNavActive("/book", "/book")).toBe(true);
    expect(isNavActive("/book/1", "/book")).toBe(true);
    expect(isNavActive("/bookmarks", "/book")).toBe(false);
  });
});
