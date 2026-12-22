/**
 * Lựa chọn của người dùng trên màn Thiết lập, gắn với `?symbol=` tại lúc chọn.
 *
 * Một lựa chọn chỉ còn hiệu lực khi URL chưa đổi kể từ lúc bấm. Điều hướng phía
 * client sang `/setups?symbol=KHÁC` phải đưa mã trên URL lên lại — nếu không,
 * khung hồ sơ (có nút ghi lệnh) vẫn hiện mã cũ.
 */
export type Scoped<T> = { value: T; at: string | null };

/** Giá trị người dùng đã chọn nếu URL chưa đổi; `undefined` khi lựa chọn đã hết hiệu lực. */
export function scopedValue<T>(state: Scoped<T> | null, requested: string | null): T | undefined {
  return state && state.at === requested ? state.value : undefined;
}

/**
 * Lựa chọn còn giữ được sau lần render này: chính nó nếu URL chưa đổi, `null`
 * nếu đã đổi.
 *
 * `scopedValue` chỉ ẨN một lựa chọn cũ; nếu state vẫn còn đó thì khi URL quay
 * về đúng giá trị lúc bấm (AAA → bấm BBB → sang CCC → lùi về AAA), lựa chọn cũ
 * sống lại. Màn phải gọi hàm này mỗi lần render và ghi `null` vào state, để một
 * lựa chọn mất hiệu lực VĨNH VIỄN ngay lần đầu URL đổi.
 */
export function keepWhileUrlUnchanged<T>(state: Scoped<T> | null, requested: string | null): Scoped<T> | null {
  return state && state.at === requested ? state : null;
}

/** Mã hiện trong khung hồ sơ: mã vừa bấm → mã trên URL → dòng đầu bảng. */
export function resolveSelected({
  picked,
  requested,
  has,
  first,
}: {
  picked: Scoped<string> | null;
  requested: string | null;
  has: (symbol: string) => boolean;
  first: string | null;
}): string | null {
  const mine = scopedValue(picked, requested);
  if (mine && has(mine)) return mine;
  if (requested && has(requested)) return requested;
  return first;
}
