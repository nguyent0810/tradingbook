/**
 * Chế độ sáng/tối của giao diện nhẹ. Mặc định SÁNG; tối chỉ khi người dùng bấm
 * nút, lựa chọn lưu ở máy họ (localStorage). Không theo cài đặt hệ điều hành.
 *
 * Thuộc tính `data-theme` nằm trên lớp bọc `.lt-theme` của layout nhóm (light).
 */
export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "lt-theme";
const HOST_SELECTOR = ".lt-theme";

/**
 * Chạy đồng bộ ngay khi trình duyệt đọc tới thẻ <script> đầu lớp bọc, trước khi
 * vẽ bất cứ thứ gì bên trong: người chọn tối không thấy nháy sáng. Không phụ
 * thuộc cookie, nên server không phải đọc gì theo từng yêu cầu.
 */
export const THEME_BOOT_SCRIPT = `try{if(localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)})==="dark")document.currentScript.parentElement.setAttribute("data-theme","dark")}catch(e){}`;

const listeners = new Set<() => void>();

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function host(): HTMLElement | null {
  return document.querySelector<HTMLElement>(HOST_SELECTOR);
}

/** Chế độ đang áp trên trang. */
export function currentTheme(): Theme {
  return host()?.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

export function serverTheme(): Theme {
  return "light";
}

export function storedTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light"; // Trình duyệt chặn localStorage.
  }
}

/** Áp chế độ lên trang (không lưu). */
export function applyTheme(theme: Theme): void {
  const el = host();
  if (!el) return;
  if (theme === "dark") el.setAttribute("data-theme", "dark");
  else el.removeAttribute("data-theme");
  listeners.forEach((l) => l());
}

/** Áp và nhớ lựa chọn của người dùng. */
export function chooseTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* Không lưu được thì vẫn đổi cho lần xem này. */
  }
}
