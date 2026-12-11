import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

/**
 * Ma trận bề rộng cho giao diện nhẹ (#34).
 *
 * Mọi màn `(light)` phải vừa khít viewport — `scrollWidth === innerWidth`, không
 * dung sai — ở 360/390 (điện thoại), 768 (máy tính bảng) và 1440 (máy tính),
 * cùng 1366/1280 là hai bề rộng laptop hay gặp.
 *
 * ≤ 640px khung đổi: thanh trên một hàng (thương hiệu · nút kính lúp), 4 mục
 * thành thanh đáy cố định, email ẩn, Đăng xuất chuyển vào Cài đặt.
 */
const VIEWPORTS = [
  { name: "360x780", width: 360, height: 780, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "768x1024", width: 768, height: 1024, mobile: false },
  { name: "1280x800", width: 1280, height: 800, mobile: false },
  { name: "1366x768", width: 1366, height: 768, mobile: false },
  { name: "1440x900", width: 1440, height: 900, mobile: false },
] as const;

type Route = { slug: string; path: string; readySelector: string };

const ROUTES: Route[] = [
  { slug: "dashboard", path: "/dashboard", readySelector: '[data-testid="today-screen"]' },
  { slug: "setups", path: "/setups", readySelector: '[data-testid="setups-screen"]' },
  { slug: "paper-lab", path: "/paper-lab", readySelector: '[data-testid="f3-arena"]' },
  { slug: "book", path: "/book", readySelector: '[data-testid="book-screen"]' },
  { slug: "settings", path: "/settings", readySelector: '[data-testid="f5-settings"]' },
  { slug: "states", path: "/states", readySelector: '[data-testid="f8-states"]' },
  // `/symbol/<mã>` cần mã có trong DB (không thì notFound); trang trống dùng cùng khung.
  { slug: "symbol", path: "/symbol", readySelector: "main h1" },
];

async function openRoute(page: Page, route: Route, vp: { width: number; height: number }) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(route.path);
  // KHÔNG nuốt lỗi chờ selector. Các màn này luôn dựng phần tử gốc kể cả khi
  // dữ liệu rỗng hoặc có lỗi nạp — trạng thái rỗng/lỗi nằm BÊN TRONG màn,
  // không thay thế màn. Nuốt lỗi ở đây sẽ cho pass giả: chuyển hướng về đăng
  // nhập hay một trang lỗi cũng "không tràn ngang".
  await expect(page.locator(route.readySelector).first()).toBeVisible({ timeout: 30_000 });
}

test.describe("Ma trận bề rộng — các màn cần đăng nhập", () => {
  for (const route of ROUTES) {
    for (const vp of VIEWPORTS) {
      test(`${route.slug} @ ${vp.name} — không tràn ngang`, async ({ page }) => {
        await openRoute(page, route, vp);

        const size = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));

        await page.screenshot({
          path: path.join("screenshots", "responsive-matrix", `${route.slug}-${vp.name}.png`),
          fullPage: true,
        });

        expect(
          size.scrollWidth,
          `tràn ngang ở ${route.slug} @ ${vp.name}: scrollWidth=${size.scrollWidth} innerWidth=${size.innerWidth}`
        ).toBe(size.innerWidth);
      });
    }
  }
});

test.describe("Khung di động — thanh trên một hàng, thanh đáy", () => {
  for (const vp of VIEWPORTS.filter((v) => v.mobile)) {
    test(`thanh trên một hàng, tiêu đề không bị che @ ${vp.name}`, async ({ page }) => {
      await openRoute(page, ROUTES[0], vp);

      const header = page.locator("header.lt-top");
      const headerBox = await header.boundingBox();
      expect(headerBox, "thiếu thanh trên").not.toBeNull();
      // Một hàng: 56px + viền. Trước #34 thanh trên gói thành ~150px.
      expect(headerBox!.height).toBeLessThanOrEqual(64);

      const title = page.locator("main h1").first();
      await expect(title).toBeInViewport();
      const titleBox = await title.boundingBox();
      expect(titleBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height);

      // Email và Đăng xuất không còn ở thanh trên.
      await expect(header.getByTestId("nav-signout")).toBeHidden();
      await expect(header.getByTestId("account-menu-button")).toBeHidden();
    });

    test(`thanh đáy: 4 mục, vùng chạm ≥ 44px, aria-current @ ${vp.name}`, async ({ page }) => {
      await openRoute(page, ROUTES[3], vp); // /book

      const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
      const navBox = await nav.boundingBox();
      expect(navBox, "thiếu thanh đáy").not.toBeNull();
      // Ghim sát đáy viewport, phủ hết bề ngang.
      expect(Math.round(navBox!.y + navBox!.height)).toBe(vp.height);
      expect(Math.round(navBox!.width)).toBe(vp.width);

      const links = nav.getByRole("link");
      await expect(links).toHaveCount(4);
      for (let i = 0; i < 4; i++) {
        const box = await links.nth(i).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.width).toBeGreaterThanOrEqual(44);
      }
      await expect(nav.getByRole("link", { name: "Sổ lệnh" })).toHaveAttribute("aria-current", "page");
      expect(await nav.getByRole("link", { name: "Hôm nay" }).getAttribute("aria-current")).toBeNull();

      // Nội dung có đệm đáy: phần tử cuối của <main> không nằm dưới thanh đáy khi cuộn hết.
      const mainPadBottom = await page
        .locator("main#main-content")
        .evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
      expect(mainPadBottom).toBeGreaterThanOrEqual(navBox!.height);
    });

    test(`nút tìm dạng icon mở ô tìm, Esc đóng @ ${vp.name}`, async ({ page }) => {
      await openRoute(page, ROUTES[0], vp);

      const input = page.locator("#lt-symbol-search");
      await expect(input).toBeHidden();

      const toggle = page.getByRole("button", { name: "Tìm mã cổ phiếu" });
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const box = await toggle.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);

      await toggle.click();
      await expect(input).toBeVisible();
      await expect(input).toBeFocused();
      await expect(page.getByRole("button", { name: "Đóng ô tìm mã" })).toHaveAttribute(
        "aria-expanded",
        "true"
      );

      // Mở ô tìm không làm tràn ngang.
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBe(vp.width);

      await page.keyboard.press("Escape");
      await expect(input).toBeHidden();
      await expect(toggle).toBeFocused();
    });

    test(`Đăng xuất nằm trong Cài đặt @ ${vp.name}`, async ({ page }) => {
      await openRoute(page, ROUTES[4], vp); // /settings
      await expect(page.getByTestId("settings-signout")).toBeVisible();
    });
  }

  test("bàn phím: tab qua thanh trên và thanh đáy, focus nhìn thấy @ 390", async ({ page }) => {
    await openRoute(page, ROUTES[0], { width: 390, height: 844 });
    // Bắt đầu từ link "Bỏ qua tới nội dung" (phần tử đầu tiên nhận focus của khung).
    await page.locator("a.lt-skip").focus();

    const reached = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          name: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "",
          outline: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0,
        };
      });
      if (!info) continue;
      if (["TradeLog — Hôm nay", "Hôm nay", "Thiết lập", "Sổ lệnh", "Cài đặt", "Tìm mã cổ phiếu"].includes(info.name)) {
        expect(info.outline, `không thấy focus ở "${info.name}"`).toBe(true);
        reached.add(info.name);
      }
    }
    for (const name of ["TradeLog — Hôm nay", "Hôm nay", "Thiết lập", "Sổ lệnh", "Cài đặt", "Tìm mã cổ phiếu"]) {
      expect(reached.has(name), `tab không tới "${name}"`).toBe(true);
    }
  });
});

test.describe("Khung máy tính — giữ nguyên", () => {
  test("thanh trên có 4 mục, ô tìm, menu tài khoản @ 1440", async ({ page }) => {
    await openRoute(page, ROUTES[0], { width: 1440, height: 900 });
    const header = page.locator("header.lt-top");
    await expect(header.getByRole("navigation", { name: "Điều hướng chính" })).toBeVisible();
    await expect(header.locator("#lt-symbol-search")).toBeVisible();
    await expect(header.getByRole("button", { name: "Tìm mã cổ phiếu" })).toBeHidden();
    const menuButton = header.getByTestId("account-menu-button");
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await menuButton.click();
    await expect(header.getByTestId("nav-signout")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(header.getByTestId("nav-signout")).toBeHidden();
    await expect(menuButton).toBeFocused();
    const headerBox = await header.boundingBox();
    expect(headerBox!.height).toBeLessThanOrEqual(72);
  });

  for (const width of [641, 768, 1000]) {
    test(`thanh trên máy tính bảng giữ một hàng @ ${width}`, async ({ page }) => {
      await openRoute(page, ROUTES[0], { width, height: 900 });
      const headerBox = await page.locator("header.lt-top").boundingBox();
      expect(headerBox, "thiếu thanh trên").not.toBeNull();
      // Một hàng ≈ 60px; trước #39 gói thành hai hàng (~109px ở 768).
      expect(headerBox!.height).toBeLessThanOrEqual(72);
      await expect(page.getByTestId("account-menu-button")).toBeVisible();
    });
  }

  test("thẻ Đăng xuất trong Cài đặt ẩn @ 1440", async ({ page }) => {
    await openRoute(page, ROUTES[4], { width: 1440, height: 900 });
    await expect(page.getByTestId("settings-signout")).toBeHidden();
  });
});
