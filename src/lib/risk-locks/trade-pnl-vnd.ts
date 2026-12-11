/**
 * Lãi lỗ thực hiện của một lệnh, quy về ĐỒNG.
 *
 * Quy ước của app: giá, `fees` và `realizedPnl` của `Trade` lưu theo NGHÌN ₫
 * (`computePnl` nhân thẳng chênh giá × khối lượng). Nhưng có lệnh cũ được nhập
 * theo ĐỒNG (ví dụ HHV giá vào 12.900, P&L −4.517.415 = 4,5 tr ₫ thật). Repo không
 * có cờ đơn vị trên `Trade`, và `detectTradePriceUnitMismatch` cần giá đóng cửa
 * thị trường nên không dùng được ở đây.
 *
 * Heuristic: giá vào ≥ 1.000 ⇒ lệnh nhập theo đồng (giá, phí, P&L đều là đồng);
 * ngược lại là nghìn ₫ và nhân 1.000. Giá cổ phiếu VN theo nghìn ₫ trên thực tế
 * đều dưới 1.000 (tức dưới 1 triệu ₫/cp), còn giá theo đồng thì trên 1.000.
 * Trả null khi thiếu P&L hoặc giá vào không hợp lệ.
 */
export const VND_ENTRY_PRICE_THRESHOLD = 1000;

/**
 * Hệ số đưa giá của một lệnh về NGHÌN ₫ (kVND): lệnh nhập theo đồng (giá vào ≥ 1.000)
 * chia 1.000, lệnh nghìn ₫ giữ nguyên. Cùng heuristic với `tradePnlVnd`.
 */
export function tradePriceToKvndFactor(entryPrice: number): number {
  return Number.isFinite(entryPrice) && entryPrice >= VND_ENTRY_PRICE_THRESHOLD ? 1 / 1000 : 1;
}

export function tradePnlVnd(trade: { entryPrice: number; realizedPnl: number | null }): number | null {
  const { entryPrice, realizedPnl } = trade;
  if (realizedPnl == null || !Number.isFinite(realizedPnl)) return null;
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return null;
  return entryPrice >= VND_ENTRY_PRICE_THRESHOLD ? realizedPnl : realizedPnl * 1000;
}
