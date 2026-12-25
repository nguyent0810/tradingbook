import { GAP, fmtNum, fmtPctSigned, valueToneVar } from "@/lib/format/vn";

/**
 * Tính toán thuần cho crosshair + tooltip của biểu đồ nến trang mã (#44):
 * số liệu một phiên, chọn phiên theo vị trí con trỏ / phím, và đặt tooltip
 * sao cho không tràn khỏi khung biểu đồ.
 */

/** Số liệu thô một phiên đang vẽ; giá theo kVND. */
export type ChartSession = {
  /** `YYYY-MM-DD`. */
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** % thay đổi giá đóng cửa so với phiên liền trước; `null` khi không có phiên trước. */
  changePct: number | null;
};

export type TooltipRow = { key: string; label: string; value: string; tone?: string };

export type SessionTooltip = {
  /** `dd/MM/yyyy`. */
  title: string;
  rows: TooltipRow[];
  /** Một câu cho vùng aria-live. */
  summary: string;
};

function fullDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Dữ liệu tooltip của một phiên: ngày, O/H/L/C, % thay đổi, khối lượng. */
export function sessionTooltip(s: ChartSession): SessionTooltip {
  const rows: TooltipRow[] = [
    { key: "open", label: "Mở cửa", value: fmtNum(s.open, 2) },
    { key: "high", label: "Cao nhất", value: fmtNum(s.high, 2) },
    { key: "low", label: "Thấp nhất", value: fmtNum(s.low, 2) },
    { key: "close", label: "Đóng cửa", value: fmtNum(s.close, 2) },
    {
      key: "change",
      label: "Thay đổi",
      value: fmtPctSigned(s.changePct),
      tone: valueToneVar(s.changePct, 2),
    },
    { key: "volume", label: "Khối lượng", value: fmtNum(s.volume, 0) },
  ];
  const title = fullDate(s.date);
  const spoken = (v: string) => (v === GAP ? "không có dữ liệu" : v);
  const summary =
    `Phiên ${title}: ` +
    rows.map((r) => `${r.label.toLocaleLowerCase("vi")} ${spoken(r.value)}`).join(", ") +
    ".";
  return { title, rows, summary };
}

/**
 * Phiên gần nhất với vị trí ngang `fraction` (0 = mép trái, 1 = mép phải) khi
 * `count` nến trải đều từ x = 0 tới x = 1.
 */
export function nearestSessionIndex(fraction: number, count: number): number | null {
  if (count <= 0 || !Number.isFinite(fraction)) return null;
  if (count === 1) return 0;
  const i = Math.round(fraction * (count - 1));
  return Math.min(Math.max(i, 0), count - 1);
}

/**
 * Phiên đang chọn sau một phím. `handled: false` khi phím không thuộc biểu đồ
 * (để trình duyệt xử lý bình thường, ví dụ Tab).
 * ←/→ chuyển một phiên (chưa chọn thì bắt đầu ở phiên mới nhất), Home/End về
 * đầu/cuối, Esc bỏ chọn.
 */
export function stepSession(
  active: number | null,
  key: string,
  count: number
): { handled: boolean; next: number | null } {
  if (count <= 0) return { handled: false, next: null };
  const last = count - 1;
  switch (key) {
    case "ArrowLeft":
      return { handled: true, next: active == null ? last : Math.max(0, active - 1) };
    case "ArrowRight":
      return { handled: true, next: active == null ? last : Math.min(last, active + 1) };
    case "Home":
      return { handled: true, next: 0 };
    case "End":
      return { handled: true, next: last };
    case "Escape":
      return { handled: active != null, next: null };
    default:
      return { handled: false, next: active };
  }
}

/**
 * Toạ độ trái (px) của tooltip rộng `tipWidth` trong khung rộng `boxWidth`,
 * neo ở `anchorX`. Ưu tiên bên phải con trỏ; không đủ chỗ thì sang trái; luôn
 * kẹp trong [0, boxWidth − tipWidth] để tooltip không tràn khỏi khung.
 */
export function tooltipLeft(anchorX: number, tipWidth: number, boxWidth: number, gap = 12): number {
  const maxLeft = Math.max(0, boxWidth - tipWidth);
  let left = anchorX + gap;
  if (left + tipWidth > boxWidth) left = anchorX - gap - tipWidth;
  return Math.min(Math.max(left, 0), maxLeft);
}
