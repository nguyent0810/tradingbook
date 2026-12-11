"use client";

import Link from "next/link";
import { useState } from "react";
import type { F1WatchColumns, F1WatchRow } from "@/lib/dashboard/terminal/f1-view-model";
import { fmtNum, fmtPctSigned, valueToneVar } from "@/lib/format/vn";
import { symbolHref } from "@/lib/terminal/nav";

export type WatchSortKey = "symbol" | "close" | "changePct" | "rs20" | "state";
export type WatchSort = { key: WatchSortKey; dir: "asc" | "desc" } | null;

function sortValue(row: F1WatchRow, key: WatchSortKey): string | number | null {
  switch (key) {
    case "symbol":
      return row.symbol;
    case "state":
      return row.stateRank;
    default:
      return row[key];
  }
}

/**
 * Sắp xếp ổn định; ô trống (`null`) luôn nằm cuối dù chiều nào — gap không phải
 * số nhỏ nhất hay lớn nhất. `sort === null` giữ nguyên thứ tự của bộ nạp.
 */
export function sortWatchRows(rows: readonly F1WatchRow[], sort: WatchSort): F1WatchRow[] {
  if (!sort) return [...rows];
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const va = sortValue(a.row, sort.key);
      const vb = sortValue(b.row, sort.key);
      if (va == null || vb == null) {
        if (va == null && vb == null) return a.i - b.i;
        return va == null ? 1 : -1;
      }
      const cmp =
        typeof va === "string" && typeof vb === "string"
          ? va.localeCompare(vb, "vi")
          : (va as number) - (vb as number);
      return cmp !== 0 ? cmp * sign : a.i - b.i;
    })
    .map((x) => x.row);
}

/** Bấm lần đầu: chữ tăng dần, số giảm dần (số lớn đáng xem trước); bấm lại thì đảo. */
export function nextWatchSort(current: WatchSort, key: WatchSortKey): WatchSort {
  if (current?.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "symbol" ? "asc" : "desc" };
}

type Column = { key: WatchSortKey; label: string; numeric: boolean };

/**
 * Bảng danh mục theo dõi cho màn rộng (≥ 1101px). Tiêu đề cột là nút bấm, nên
 * sắp xếp được bằng chuột lẫn bàn phím (Tab rồi Enter/Space); cột đang sắp có
 * `aria-sort`. Cột không có số ở mọi dòng thì không dựng.
 */
export function WatchTable({ rows, columns }: { rows: F1WatchRow[]; columns: F1WatchColumns }) {
  const [sort, setSort] = useState<WatchSort>(null);

  const cols: Column[] = [
    { key: "symbol", label: "Mã", numeric: false },
    { key: "close", label: "Giá", numeric: true },
    ...(columns.changePct ? [{ key: "changePct" as const, label: "% ngày", numeric: true }] : []),
    ...(columns.rs20 ? [{ key: "rs20" as const, label: "RS20", numeric: true }] : []),
    { key: "state", label: "Trạng thái", numeric: false },
  ];

  const sorted = sortWatchRows(rows, sort);

  return (
    <table className="lt-wtable" data-testid="watch-table">
      <caption className="lt-sr-only">Danh mục theo dõi. Bấm tiêu đề cột để sắp xếp.</caption>
      <thead>
        <tr>
          {cols.map((c) => {
            const active = sort?.key === c.key;
            return (
              <th
                key={c.key}
                scope="col"
                className={c.numeric ? "lt-wtable__num" : undefined}
                aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
              >
                <button type="button" className="lt-wtable__sort" onClick={() => setSort(nextWatchSort(sort, c.key))}>
                  {c.label}
                  <span className="lt-wtable__arrow" aria-hidden="true">
                    {active ? (sort.dir === "asc" ? "↑" : "↓") : "↕"}
                  </span>
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {sorted.map((w) => (
          <tr key={w.symbol}>
            <th scope="row">
              <Link href={symbolHref(w.symbol)} className="lt-wtable__sym">
                {w.symbol}
              </Link>
            </th>
            <td className="lt-wtable__num lt-num">{fmtNum(w.close, 2)}</td>
            {columns.changePct ? (
              <td className="lt-wtable__num lt-num" style={{ color: valueToneVar(w.changePct) }}>
                {fmtPctSigned(w.changePct)}
              </td>
            ) : null}
            {columns.rs20 ? (
              <td className="lt-wtable__num lt-num" style={{ color: w.rsColor }}>
                {fmtPctSigned(w.rs20)}
              </td>
            ) : null}
            <td style={{ color: w.stateColor }}>{w.state}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
