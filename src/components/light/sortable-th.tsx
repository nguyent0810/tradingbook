"use client";

import type { ReactNode } from "react";

/**
 * Ô tiêu đề cột bấm để sắp xếp. Dùng <button> nên bàn phím (Enter/Space) hoạt động;
 * `aria-sort` đặt trên <th>. Kiểu: lớp `lt-sort-btn` trong light-setups.css.
 */
export function SortableTh({
  label,
  sort,
  onSort,
  className,
}: {
  label: ReactNode;
  sort: "ascending" | "descending" | "none";
  onSort: () => void;
  className?: string;
}) {
  return (
    <th scope="col" aria-sort={sort} className={className}>
      <button type="button" className="lt-sort-btn" onClick={onSort}>
        {label}
        <span aria-hidden="true" className="lt-sort-btn__ind">
          {sort === "ascending" ? "▲" : sort === "descending" ? "▼" : ""}
        </span>
      </button>
    </th>
  );
}
