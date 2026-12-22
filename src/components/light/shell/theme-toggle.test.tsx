// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { THEME_BOOT_SCRIPT, THEME_STORAGE_KEY } from "./theme";
import { ThemeSync, ThemeToggle } from "./theme-toggle";

function mount(ui: React.ReactNode) {
  const host = document.createElement("div");
  host.className = "lt-theme";
  document.body.appendChild(host);
  render(ui, { container: host });
  return host;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

describe("ThemeToggle", () => {
  it("mặc định là sáng: không có thuộc tính, nút mời chuyển sang tối", () => {
    const host = mount(<ThemeToggle />);
    const button = screen.getByRole("button");
    expect(host.hasAttribute("data-theme")).toBe(false);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("Chuyển sang giao diện tối");
    expect(button.textContent).toContain("Tối");
  });

  it("bấm thì đổi thuộc tính, nhớ lựa chọn, đổi nhãn và aria", () => {
    const host = mount(<ThemeToggle />);
    const button = screen.getByRole("button");

    fireEvent.click(button);
    expect(host.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("Chuyển sang giao diện sáng");
    expect(button.textContent).toContain("Sáng");

    fireEvent.click(button);
    expect(host.hasAttribute("data-theme")).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("ThemeSync", () => {
  it("áp lại lựa chọn tối đã lưu khi vào bằng điều hướng phía client", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const host = mount(
      <>
        <ThemeSync />
        <ThemeToggle />
      </>,
    );
    expect(host.getAttribute("data-theme")).toBe("dark");
    expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("true");
  });

  it("chưa chọn gì thì giữ sáng", () => {
    const host = mount(<ThemeSync />);
    expect(host.hasAttribute("data-theme")).toBe(false);
  });
});

describe("THEME_BOOT_SCRIPT (chạy trước lần vẽ đầu)", () => {
  function boot(stored: string | null, throwOnRead = false) {
    const parent = document.createElement("div");
    const fakeDocument = { currentScript: { parentElement: parent } };
    const fakeStorage = {
      getItem: (key: string) => {
        if (throwOnRead) throw new Error("blocked");
        return key === THEME_STORAGE_KEY ? stored : null;
      },
    };
    new Function("localStorage", "document", THEME_BOOT_SCRIPT)(fakeStorage, fakeDocument);
    return parent;
  }

  it("đã chọn tối thì đặt data-theme lên phần tử bọc", () => {
    expect(boot("dark").getAttribute("data-theme")).toBe("dark");
  });

  it("chưa chọn hoặc chọn sáng thì không đặt gì", () => {
    expect(boot(null).hasAttribute("data-theme")).toBe(false);
    expect(boot("light").hasAttribute("data-theme")).toBe(false);
  });

  it("trình duyệt chặn localStorage thì không ném lỗi và giữ sáng", () => {
    expect(boot(null, true).hasAttribute("data-theme")).toBe(false);
  });
});
