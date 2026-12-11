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

/** Bước "đẹp" kế tiếp nhỏ hơn `step` trong dãy 1, 2, 2.5, 5 × 10^n. */
function smallerNiceStep(step: number): number {
  const pow = 10 ** Math.floor(Math.log10(step) + 1e-9);
  const f = step / pow;
  const lower = [5, 2.5, 2, 1].find((m) => m < f - 1e-9);
  return lower != null ? lower * pow : 5 * (pow / 10);
}

/** Số chữ số thập phân đủ để hiện đúng mọi bội của `step` (2,5 → 1; 0,25 → 2). */
function stepDigits(step: number): number {
  for (let d = 0; d < 4; d++) {
    const scaled = step * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6) return d;
  }
  return 4;
}

function ticksAt(min: number, max: number, step: number): PriceTick[] {
  const digits = stepDigits(step);
  const eps = step * 1e-9;
  const out: PriceTick[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + eps; v += step) {
    const value = Number(v.toFixed(6));
    out.push({ value, label: fmtNum(value, digits) });
  }
  return out;
}

/**
 * Vạch giá tròn nằm TRONG [min,max] (kVND), khoảng `target` vạch và không dưới
 * `minCount` (#44: biểu đồ nhỏ trên di động từng chỉ còn 2 vạch khi bước làm
 * tròn lên 10 × 10^n). Nhãn dùng số vi-VN (dấu phẩy thập phân). Trả mảng rỗng
 * nếu khoảng giá không hợp lệ.
 */
export function priceTicks(min: number, max: number, target = 5, minCount = 3): PriceTick[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  let step = niceStep(max - min, target);
  let out = ticksAt(min, max, step);
  for (let guard = 0; out.length < minCount && guard < 8; guard++) {
    step = smallerNiceStep(step);
    out = ticksAt(min, max, step);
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

export type LegendKey = "ma20" | "ma50" | "zone" | "stopZone" | "rLines" | "volume";

export type LegendItem = { key: LegendKey; label: string };

const LEGEND_LABEL: Record<LegendKey, string> = {
  ma20: "MA20",
  ma50: "MA50",
  zone: "Vùng vào",
  stopZone: "Vùng cắt lỗ",
  rLines: "Mốc 1R/2R/3R",
  volume: "Khối lượng",
};

const LEGEND_ORDER: LegendKey[] = ["ma20", "ma50", "zone", "stopZone", "rLines", "volume"];

/** Chú giải chỉ gồm các lớp thực sự được vẽ, theo thứ tự cố định. */
export function legendItems(drawn: Record<LegendKey, boolean>): LegendItem[] {
  return LEGEND_ORDER.filter((k) => drawn[k]).map((key) => ({ key, label: LEGEND_LABEL[key] }));
}

/**
 * Đường SVG qua các điểm (toạ độ đã nhân theo khung). Điểm `null` (chưa đủ dữ
 * liệu cho MA) làm ngắt đường: chỉ vẽ các đoạn có giá trị, không nối qua chỗ
 * trống. Trả chuỗi rỗng khi không có đoạn nào ≥ 2 điểm.
 */
export function linePath(points: readonly ({ x: number; y: number } | null)[]): string {
  const parts: string[] = [];
  let run: { x: number; y: number }[] = [];
  const flush = () => {
    if (run.length >= 2) parts.push(run.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" "));
    run = [];
  };
  for (const p of points) {
    if (p == null || !Number.isFinite(p.x) || !Number.isFinite(p.y)) flush();
    else run.push(p);
  }
  flush();
  return parts.join(" ");
}
