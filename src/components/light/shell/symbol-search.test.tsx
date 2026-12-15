import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => "/dashboard",
}));

import { SymbolSearch, syncOpenWithPath } from "./symbol-search";

describe("SymbolSearch", () => {
  it("lúc đầu đóng, nút tìm có aria-expanded=false", () => {
    const html = renderToStaticMarkup(<SymbolSearch />);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("lt-search--open");
  });
});

describe("syncOpenWithPath", () => {
  it("đổi trang khi đang mở thì đóng", () => {
    expect(syncOpenWithPath(true, "/dashboard", "/setups")).toEqual({ open: false, path: "/setups" });
  });
  it("cùng trang thì giữ nguyên trạng thái mở/đóng", () => {
    expect(syncOpenWithPath(true, "/setups", "/setups")).toEqual({ open: true, path: "/setups" });
    expect(syncOpenWithPath(false, "/setups", "/setups")).toEqual({ open: false, path: "/setups" });
  });
});
