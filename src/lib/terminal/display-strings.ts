/**
 * Dùng cho test chặn hồi quy: gom mọi chuỗi trong một view model để kiểm rằng
 * không có mã nội bộ (snake_case, tên enum, ngày ISO) lọt ra giao diện.
 *
 * `skipKeys` là các trường KHÔNG hiển thị (khoá tra cứu, id, đường dẫn): mỗi
 * view model tự khai báo, để một trường hiển thị mới không mặc nhiên được miễn.
 */
export type DisplayString = { path: string; value: string };

export function collectDisplayStrings(
  value: unknown,
  skipKeys: ReadonlySet<string> = new Set(),
  path = "",
): DisplayString[] {
  if (typeof value === "string") return [{ path, value }];
  if (value == null || typeof value !== "object" || value instanceof Date) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => collectDisplayStrings(item, skipKeys, `${path}[${i}]`));
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    skipKeys.has(key) ? [] : collectDisplayStrings(child, skipKeys, path ? `${path}.${key}` : key),
  );
}

/** Mã kiểu snake_case: `pullback_zone_interaction`, `ALL_ZERO`. */
const SNAKE_CASE = /[A-Za-z]+_[A-Za-z_]+/;
/** Ngày ISO `2026-12-21`. */
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
/** Tên enum trần của bộ quét. */
const BARE_ENUM = /\b(PASS|FAIL|WARNING|HEALTHY|AT_RISK|NO_DATA|INVALID|PENDING)\b/;

/** Các chuỗi hiển thị còn dính mã nội bộ; rỗng nghĩa là sạch. */
export function findInternalCodes(strings: DisplayString[]): DisplayString[] {
  return strings.filter(
    ({ value }) => SNAKE_CASE.test(value) || ISO_DATE.test(value) || BARE_ENUM.test(value),
  );
}
