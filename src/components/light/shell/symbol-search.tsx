"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SYMBOL_COMMAND_PATTERN, symbolHref } from "@/lib/terminal/nav";

/**
 * Ô "Tìm mã": gõ 3–4 chữ cái rồi Enter để mở trang chi tiết mã.
 *
 * Máy tính: ô nhập luôn hiện, nút kính lúp ẩn. ≤ 640px: chỉ còn nút kính lúp
 * trong thanh trên; bấm nút mở ô nhập thành một hàng ngay dưới thanh (không
 * làm thanh trên cao thêm), Esc hoặc bấm lại nút để đóng.
 */
export function SymbolSearch() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [seenPath, setSeenPath] = useState(pathname);
  // Đổi trang (bấm mục điều hướng, liên kết mã...) thì đóng hàng tìm kiếm di động.
  const synced = syncOpenWithPath(open, seenPath, pathname);
  if (synced.path !== seenPath) setSeenPath(synced.path);
  if (synced.open !== open) setOpen(synced.open);
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const symbol = value.trim().toUpperCase();
  const valid = SYMBOL_COMMAND_PATTERN.test(symbol);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) toggleRef.current?.focus();
  }

  return (
    <div className={`lt-search${open ? " lt-search--open" : ""}`}>
      <button
        ref={toggleRef}
        type="button"
        className="lt-search__toggle"
        aria-label={open ? "Đóng ô tìm mã" : "Tìm mã cổ phiếu"}
        aria-expanded={open}
        aria-controls="lt-symbol-search-form"
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <svg
          aria-hidden="true"
          focusable="false"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {open ? (
            <path d="M6 6l12 12M18 6 6 18" />
          ) : (
            <>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </>
          )}
        </svg>
      </button>
      <form
        id="lt-symbol-search-form"
        role="search"
        className="lt-search__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          router.push(symbolHref(symbol));
          setValue("");
          setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            close(true);
          }
        }}
      >
        <label htmlFor="lt-symbol-search" className="lt-skip">
          Tìm mã cổ phiếu
        </label>
        <input
          ref={inputRef}
          id="lt-symbol-search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Tìm mã…"
          maxLength={4}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={value.length > 0 && !valid ? true : undefined}
        />
      </form>
    </div>
  );
}

/** Hàng tìm kiếm đang mở thì đóng khi đường dẫn đổi; trả cả đường dẫn đã thấy. */
export function syncOpenWithPath(
  open: boolean,
  seenPath: string,
  pathname: string,
): { open: boolean; path: string } {
  if (pathname === seenPath) return { open, path: seenPath };
  return { open: false, path: pathname };
}
