"use client";

import { useEffect, useRef } from "react";

/**
 * Ngăn chi tiết trượt từ phải (điện thoại: từ dưới lên). Dựng trên <dialog>
 * modal của trình duyệt: khoá focus, Esc để đóng, nền mờ — không tự viết lại.
 * Bấm ra ngoài (vào nền) cũng đóng.
 */
export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="lt-drawer"
      aria-labelledby="lt-drawer-title"
      onClose={onClose}
      onClick={(e) => {
        // Chỉ khi bấm đúng vào nền (chính phần tử dialog), không phải nội dung.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="lt-drawer__in">
          <div className="lt-drawer__head">
            <div>
              <h2 id="lt-drawer-title" className="lt-drawer__title">
                {title}
              </h2>
              {subtitle ? <div className="lt-card__sub">{subtitle}</div> : null}
            </div>
            <button type="button" className="lt-close" onClick={onClose} aria-label="Đóng">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="lt-drawer__body">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}

/** Danh sách "nhãn — giá trị" trong ngăn chi tiết. */
export function KeyValues({ rows }: { rows: { k: string; v: React.ReactNode }[] }) {
  return (
    <div className="lt-kv">
      {rows.map((r) => (
        <div key={r.k}>
          <span>{r.k}</span>
          <span>{r.v}</span>
        </div>
      ))}
    </div>
  );
}
