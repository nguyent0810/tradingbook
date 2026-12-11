// Short Vietnamese scanner reasons (issue #36).
//
// The Gate 2 classifier (`scanner/gate2/breakout-pullback.ts`) writes English
// reason lines that replay and the prospective registry depend on, so the
// source strings never change. This table turns each template into a one-line
// Vietnamese phrase at the display layer. Prices are kVND, as the scanner
// stores them; numbers are re-printed in vi-VN keeping the source decimals.

const NUM = "(-?\\d+(?:\\.\\d+)?)";
const DASH = "\\s*[—-]\\s*";

/** "51.09" -> "51,09": vi-VN separators, same decimals as the source text. */
function viNum(raw: string): string {
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return raw;
  const decimals = raw.includes(".") ? raw.length - raw.indexOf(".") - 1 : 0;
  return n.toLocaleString("vi-VN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** "2026-07-03" -> "03/07"; anything else is returned unchanged. */
function viDay(raw: string): string {
  const m = raw.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}/${m[1]}` : raw;
}

const re = (source: string) => new RegExp(source);

const SHORT_SCANNER_REASONS: ReadonlyArray<readonly [RegExp, (g: string[]) => string]> = [
  [/^Need at least 50 daily bars \(got (\d+)\)\.?$/, (g) => `Chưa đủ 50 phiên dữ liệu (có ${g[0]})`],
  [
    /^Latest bar date (\S+) does not match expected session (\S+?)\.?$/,
    (g) => `Dữ liệu cũ: phiên ${viDay(g[0]!)}, cần ${viDay(g[1]!)}`,
  ],
  [/^Could not compute MA20\/MA50 at evaluation bar\.?$/, () => "Không tính được MA20/MA50"],
  [
    re(`^Trend not supportive for long swings${DASH}price finished below its 50-day average \\(${NUM} vs close ${NUM}\\)\\.`),
    (g) => `Dưới MA50 (${viNum(g[0]!)} > ${viNum(g[1]!)})`,
  ],
  [/^Intermediate trend weaker than slow trend/, () => "MA20 dưới MA50"],
  [/^Trend OK for long-bias pullback/, () => "Trên MA50, MA20 ≥ MA50"],
  [
    re(`^No qualifying breakout in the last (\\d+) sessions${DASH}need a fresh push above the prior (\\d+)-day range high`),
    (g) => `Chưa có breakout trong ${g[0]} phiên (đỉnh ${g[1]} ngày)`,
  ],
  [
    re(`^Fresh breakout: cleared prior resistance ${NUM} at session offset \\d+ \\((\\d+) bars ago\\)\\.?$`),
    (g) => `Breakout mới: vượt ${viNum(g[0]!)}, ${g[1]} phiên trước`,
  ],
  [/^Need a digestion dip after the impulse/, () => "Chưa có nhịp nghỉ sau breakout"],
  [/^Pullback\/digestion observed/, () => "Đã có nhịp nghỉ sau breakout"],
  [/^Two closes in a row under the pullback zone floor/, () => "Hai phiên liền đóng dưới đáy vùng pullback"],
  [
    re(`^Setup failed${DASH}session closed back under resistance ${NUM}`),
    (g) => `Đóng cửa dưới kháng cự ${viNum(g[0]!)}`,
  ],
  [/^Mid-pullback close dipped under the 50-day line/, () => "Từng đóng dưới MA50 giữa nhịp pullback"],
  [/^Lower lows vs the breakout session with a weak finish/, () => "Đáy thấp hơn phiên breakout, đóng cửa yếu"],
  [
    re(`^Current bar does not interact with the pullback box \\(${NUM}[–-]${NUM}\\)`),
    (g) => `Chưa chạm vùng pullback (${viNum(g[0]!)}–${viNum(g[1]!)})`,
  ],
  [
    re(`^Price is interacting with the pullback zone floor–ceiling \\(${NUM}[–-]${NUM}\\)\\.?$`),
    (g) => `Giá trong vùng pullback (${viNum(g[0]!)}–${viNum(g[1]!)})`,
  ],
  [/^Cannot score participation/, () => "Không tính được khối lượng trung vị 20 phiên"],
  [
    re(`^Participation too thin${DASH}today.s volume is ${NUM}× the 20-day median \\(need ≥ ${NUM}×\\)`),
    (g) => `Khối lượng mỏng (${viNum(g[0]!)}× < ${viNum(g[1]!)}×)`,
  ],
  [
    re(`^Liquidity check passed${DASH}volume ${NUM}× the 20-day median`),
    (g) => `Khối lượng đạt (${viNum(g[0]!)}× trung vị 20 phiên)`,
  ],
  [
    re(`^Entry is ${NUM}% above the breakout level${DASH}exceeds the ${NUM}% swing cap`),
    (g) => `Cách breakout ${viNum(g[0]!)}% > giới hạn ${viNum(g[1]!)}%`,
  ],
  [
    re(`^Extension vs breakout level: ${NUM}% \\(≤ ${NUM}%\\)`),
    (g) => `Cách breakout ${viNum(g[0]!)}% (≤ ${viNum(g[1]!)}%)`,
  ],
  [
    re(`^Pullback violated ${NUM}% max depth under the breakout${DASH}retracement ${NUM}%`),
    (g) => `Pullback sâu ${viNum(g[1]!)}% > giới hạn ${viNum(g[0]!)}%`,
  ],
  [
    re(`^Pullback depth under the breakout level: ${NUM}% \\(within ${NUM}%\\)`),
    (g) => `Pullback sâu ${viNum(g[0]!)}% (≤ ${viNum(g[1]!)}%)`,
  ],
  [/^No dip materially below the breakout level/, () => "Không lùi đáng kể dưới mức breakout"],
  [
    re(`^Stop anchor: ${NUM} \\(≈${NUM}% cushion under recent swing low ${NUM}\\)`),
    (g) => `Mức dừng ${viNum(g[0]!)} (đệm ${viNum(g[1]!)}% dưới đáy ${viNum(g[2]!)})`,
  ],
  [
    re(`^Tier A${DASH}strong participation \\(${NUM}× median, ≥${NUM}×\\)`),
    (g) => `Hạng A: khối lượng ${viNum(g[0]!)}× (≥ ${viNum(g[1]!)}×)`,
  ],
  [
    re(`^Tier B${DASH}setup valid but softer .*\\(still ≥ ${NUM}× median volume\\)`),
    (g) => `Hạng B: hợp lệ, khối lượng ≥ ${viNum(g[0]!)}× yếu hơn hạng A`,
  ],
  [re(`^Incomplete setup${DASH}missing breakout`), () => "Thiết lập thiếu breakout, vùng pullback hoặc mức dừng"],
  [/^Pullback zone is malformed/, () => "Vùng pullback lỗi (đáy cao hơn trần)"],
  [/^Stop would be at or above entry/, () => "Mức dừng không thấp hơn giá vào"],
  [
    re(`^Entry→stop distance \\(${NUM}%\\) is below minimum swing risk \\(${NUM}%\\)`),
    (g) => `Mức dừng quá sát: ${viNum(g[0]!)}% < tối thiểu ${viNum(g[1]!)}%`,
  ],
];

/**
 * One short Vietnamese line for a Gate 2 reason line; the original string when
 * no template matches (so nothing is ever hidden or invented).
 */
export function formatScannerReasonShort(raw: string | null | undefined): string {
  if (!raw) return "";
  const text = raw.trim();
  for (const [pattern, build] of SHORT_SCANNER_REASONS) {
    const m = pattern.exec(text);
    if (m) return build(m.slice(1));
  }
  return text;
}
