"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { logout } from "@/app/actions/auth";

/** Chữ cái đầu của email (chữ hoa) làm ảnh đại diện; thiếu email thì "?". */
export function accountInitial(email: string): string {
  const ch = email.trim().charAt(0);
  return ch ? ch.toUpperCase() : "?";
}

/**
 * Menu tài khoản trên thanh trên (máy tính): nút chữ cái đầu mở menu gồm email
 * (chỉ là chữ), liên kết Cài đặt và Đăng xuất. Esc hoặc bấm ra ngoài đóng menu;
 * Esc trả tiêu điểm về nút. Mũi tên lên/xuống di chuyển giữa các mục.
 */
export function AccountMenu({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function onPointerDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = Array.from(
        rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
      );
      if (items.length === 0) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div className="lt-account" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="lt-account__btn"
        aria-label="Tài khoản"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="account-menu-button"
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">{accountInitial(email)}</span>
      </button>
      {open ? (
        <div id={menuId} className="lt-account__menu" role="menu" aria-label="Tài khoản">
          <div className="lt-account__email" role="none" title={email}>
            {email}
          </div>
          <Link
            href="/settings"
            role="menuitem"
            className="lt-account__item"
            onClick={() => setOpen(false)}
          >
            Cài đặt
          </Link>
          <form action={logout}>
            <button
              type="submit"
              role="menuitem"
              className="lt-account__item"
              data-testid="nav-signout"
            >
              Đăng xuất
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
