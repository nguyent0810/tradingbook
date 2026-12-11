import { fmtNum } from "@/lib/format/vn";

/** Bước "đẹp" (1, 2, 2.5, 5 × 10^n) sao cho khoảng [min,max] có ~target vạch. */
function niceStep(range: number, target: number): number {
  const raw = range / Math.max(target - 1, 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return m * pow;
}

export type PriceTick = { value: number; label: string };

/**
 * 4–5 vạch giá tròn nằm TRONG [min,max] (kVND). Nhãn dùng số vi-VN (dấu phẩy
 * thập phân). Trả mảng rỗng nếu khoảng giá không hợp lệ.
 */
export function priceTicks(min: number, max: number, target = 5): PriceTick[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const step = niceStep(max - min, target);
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const eps = step * 1e-9;
  const out: PriceTick[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + eps; v += step) {
    const value = Number(v.toFixed(6));
    out.push({ value, label: fmtNum(value, digits) });
  }
  return out;
}

export type DateLabel = { index: number; label: string };

/** `YYYY-MM-DD` → `dd/MM`. */
function shortDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** Nhãn ngày thưa: `count` nhãn cách đều, gồm phiên đầu và phiên cuối. */
export function dateLabels(isoDates: string[], count = 4): DateLabel[] {
  const n = isoDates.length;
  if (n === 0) return [];
  if (n === 1) return [{ index: 0, label: shortDate(isoDates[0]) }];
  const k = Math.min(Math.max(count, 2), n);
  const seen = new Set<number>();
  const out: DateLabel[] = [];
  for (let i = 0; i < k; i++) {
    const index = Math.round((i * (n - 1)) / (k - 1));
    if (seen.has(index)) continue;
    seen.add(index);
    out.push({ index, label: shortDate(isoDates[index]) });
  }
  return out;
}

export type LegendKey = "ma20" | "zone" | "stopZone" | "rLines" | "volume";

export type LegendItem = { key: LegendKey; label: string };

const LEGEND_LABEL: Record<LegendKey, string> = {
  ma20: "MA20",
  zone: "Vùng vào",
  stopZone: "Vùng cắt lỗ",
  rLines: "Mốc 1R/2R/3R",
  volume: "Khối lượng",
};

const LEGEND_ORDER: LegendKey[] = ["ma20", "zone", "stopZone", "rLines", "volume"];

/** Chú giải chỉ gồm các lớp thực sự được vẽ, theo thứ tự cố định. */
export function legendItems(drawn: Record<LegendKey, boolean>): LegendItem[] {
  return LEGEND_ORDER.filter((k) => drawn[k]).map((key) => ({ key, label: LEGEND_LABEL[key] }));
}
