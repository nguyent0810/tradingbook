/**
 * Chốt chặn nhầm đơn vị cho giá người dùng nhập vào MỘT lệnh đã có.
 *
 * Sổ lệnh chứa cả lệnh nhập theo nghìn ₫ (giá vào 27,2) lẫn lệnh nhập theo đồng
 * (giá vào 20.000). `closeTrade` và `updateTradeStopLoss` tính trực tiếp trên số
 * thô, nên gõ 21 cho một lệnh giá vào 20.000 (hoặc 21.000 cho lệnh giá vào 20)
 * sẽ ghi vào sổ một khoản lãi/lỗ hay một mức cắt lỗ sai cỡ 1.000 lần.
 *
 * Quy tắc: từ chối khi giá mới lệch giá vào TỪ 100 LẦN trở lên theo một trong
 * hai chiều. Không có cổ phiếu nào đi 100 lần giữa lúc vào và lúc thoát của một
 * lệnh, còn nhầm đơn vị thì luôn lệch khoảng 1.000 lần — hai trường hợp không
 * chồng lên nhau. Hàm chỉ TỪ CHỐI và nói rõ đơn vị mong đợi; không tự sửa giá hộ
 * người dùng.
 */
import { VND_ENTRY_PRICE_THRESHOLD } from "@/lib/risk-locks/trade-pnl-vnd";

/** Tỉ lệ lệch so với giá vào, từ đó trở lên thì coi là nhầm đơn vị. */
export const PRICE_UNIT_MISMATCH_RATIO = 100;

/** Đơn vị mà giá của lệnh đang dùng, suy từ giá vào — cùng quy tắc với khoá rủi ro. */
export function tradePriceUnitLabel(entryPrice: number): "₫" | "nghìn ₫" {
  return Number.isFinite(entryPrice) && entryPrice >= VND_ENTRY_PRICE_THRESHOLD ? "₫" : "nghìn ₫";
}

const fmt = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });

/**
 * @returns câu lỗi tiếng Việt khi `price` lệch `entryPrice` từ 100 lần trở lên;
 *   `null` khi hợp lệ hoặc khi giá vào không dùng được để so (không chặn mù).
 */
export function priceUnitMismatchError(params: {
  /** Tên trường trong câu lỗi, ví dụ "Giá thoát" hoặc "Cắt lỗ". */
  field: string;
  entryPrice: number;
  price: number;
}): string | null {
  const { field, entryPrice, price } = params;
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return null;
  if (!Number.isFinite(price) || price <= 0) return null;
  const ratio = price / entryPrice;
  if (ratio < PRICE_UNIT_MISMATCH_RATIO && ratio > 1 / PRICE_UNIT_MISMATCH_RATIO) return null;
  const unit = tradePriceUnitLabel(entryPrice);
  const how = ratio >= PRICE_UNIT_MISMATCH_RATIO ? "lớn hơn" : "nhỏ hơn";
  return (
    `${field} ${fmt(price)} ${how} giá vào (${fmt(entryPrice)} ${unit}) từ ${PRICE_UNIT_MISMATCH_RATIO} lần trở lên — ` +
    `có vẻ nhầm đơn vị. Lệnh này ghi giá theo ${unit}; hãy nhập ${field.toLowerCase()} theo ${unit}.`
  );
}
