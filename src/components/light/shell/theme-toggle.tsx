"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import {
  applyTheme,
  chooseTheme,
  currentTheme,
  serverTheme,
  storedTheme,
  subscribeTheme,
} from "./theme";

/**
 * Áp lại lựa chọn đã lưu khi vào nhóm (light) bằng điều hướng phía client (ví dụ
 * ngay sau đăng nhập): lúc đó thẻ <script> của layout không chạy. useLayoutEffect
 * chạy trước lần vẽ, nên cũng không nháy sáng.
 */
export function ThemeSync() {
  useLayoutEffect(() => {
    const saved = storedTheme();
    if (saved !== currentTheme()) applyTheme(saved);
  }, []);
  return null;
}

/** Nút chuyển sáng/tối ở thanh trên. */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, serverTheme);
  const dark = theme === "dark";
  return (
    <button
      type="button"
      className="lt-themebtn"
      onClick={() => chooseTheme(dark ? "light" : "dark")}
      aria-pressed={dark}
      aria-label={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
    >
      <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
      <span className="lt-themebtn__k">{dark ? "Sáng" : "Tối"}</span>
    </button>
  );
}
