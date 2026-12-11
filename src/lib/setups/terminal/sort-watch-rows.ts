export type WatchSortKey = "symbol" | "rs";
export type SortDir = "asc" | "desc";
export type WatchSort = { key: WatchSortKey; dir: SortDir };

/** Lần bấm tiếp theo: cùng cột thì đảo chiều, cột mới thì RS giảm dần, mã tăng dần. */
export function nextWatchSort(current: WatchSort | null, key: WatchSortKey): WatchSort {
  if (current && current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "rs" ? "desc" : "asc" };
}

/** Sắp xếp bản sao; RS thiếu luôn xuống cuối; ổn định theo thứ tự gốc. Không có sort → giữ nguyên. */
export function sortWatchRows<T extends { symbol: string; rs20: number | null }>(
  rows: readonly T[],
  sort: WatchSort | null,
): T[] {
  if (!sort) return [...rows];
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      let c = 0;
      if (sort.key === "symbol") {
        c = sign * a.r.symbol.localeCompare(b.r.symbol);
      } else {
        const x = a.r.rs20;
        const y = b.r.rs20;
        if (x == null && y == null) c = 0;
        else if (x == null) return 1;
        else if (y == null) return -1;
        else c = sign * (x - y);
      }
      return c || a.i - b.i;
    })
    .map((e) => e.r);
}

export function ariaSortFor(sort: WatchSort | null, key: WatchSortKey): "ascending" | "descending" | "none" {
  if (!sort || sort.key !== key) return "none";
  return sort.dir === "asc" ? "ascending" : "descending";
}
