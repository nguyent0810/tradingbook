import {
  GAP,
  fmtSessionDate,
  fmtNum,
  fmtPct,
  fmtSigned,
  fmtVndCompact,
  valueToneVar,
  semanticTone,
} from "@/lib/format/vn";
import { bandPct, resolveExchange, sessionBand, type SessionBand } from "@/lib/market/exchange-rules";
import { healthShortLabel, healthTone, rsTone } from "@/lib/terminal/labels";
import { CHECKPOINT_N, type TradeSuggestionResult } from "@/lib/trades/trade-suggestion";
import {
  SUGGESTION_NOT_LOADED_REASON,
  evidenceStatus,
  suggestionUnavailableText,
  type EvidenceStatus,
} from "@/lib/terminal/trade-suggestion-display";
import type { ChartSession } from "./chart-crosshair";

/**
 * View model cho màn F7 Chi tiết mã.
 *
 * Nguyên tắc như các màn khác: ô nào không có nguồn dữ liệu trong hệ thống thì
 * hiện `—`, và panel nào **hoàn toàn** không có nguồn thì không dựng (xem ghi
 * chú ở `TIN & SỰ KIỆN` trong page).
 */

export type Bar = {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type F7Candle = {
  /** Toạ độ đã chuẩn hoá về hệ 0..1 để component tự nhân theo khung vẽ. */
  x: number;
  highY: number;
  lowY: number;
  bodyTopY: number;
  bodyHeight: number;
  volumeHeight: number;
  rising: boolean;
};

/** `note`: chú thích nhỏ dưới nhãn (phiên của số liệu, phạm vi của con số). */
export type F7QuoteCell = { key: string; value: string; color: string; note?: string };
export type F7TechRow = { key: string; value: string; status: string; color: string };
export type F7HistoryRow = { time: string; message: string; color: string };

export type F7ViewModel = {
  symbol: string;
  close: number | null;
  changePct: number | null;
  tier: string | null;
  rankScore: number | null;
  /** Id ứng viên Cổng 2 mới nhất — có thì mới ghi lệnh được từ màn này. */
  setupId: string | null;
  /** Vùng vào của Gợi ý lệnh; `null` khi không có gợi ý. */
  zone: { low: number; high: number } | null;
  /** Đáy Vùng SL — nơi R xấu nhất kết thúc; `null` khi không có gợi ý. */
  stop: number | null;
  candles: F7Candle[];
  /** Min/max giá (kVND) của khung vẽ; `null` khi không vẽ nến. */
  priceMin: number | null;
  priceMax: number | null;
  /** Ngày `YYYY-MM-DD` của từng nến, cùng thứ tự `candles`. */
  candleDates: string[];
  /** Đường MA20 theo cùng hệ toạ độ 0..1; điểm chưa đủ dữ liệu là `null`. */
  ma20: (number | null)[];
  /** Đường MA50, cùng quy ước với `ma20`. */
  ma50: (number | null)[];
  /** Số liệu thô từng phiên đang vẽ (cùng thứ tự `candles`) cho tooltip. */
  sessions: ChartSession[];
  /** Dải vùng vào, lấy từ gợi ý. */
  zoneBand: { topY: number; height: number } | null;
  /** Dải vùng SL, từ `stopZone.high` xuống `stopZone.low`. */
  stopZoneBand: { topY: number; height: number } | null;
  /** Vạch ở đáy vùng SL. */
  stopY: number | null;
  /** Các vạch Mốc chốt 1R/2R/3R; rỗng khi không có gợi ý. */
  rLines: { r: 1 | 2 | 3; price: number; y: number }[];
  /**
   * "Không đủ dữ liệu — <lý do>" khi mã là thiết lập nhưng không tính được gợi ý
   * (khi đó không vẽ gì); ngược lại `null`.
   */
  suggestionUnavailable: string | null;
  /** Trạng thái kiểm chứng hiện cạnh gợi ý; `null` khi mã không phải thiết lập. */
  evidence: EvidenceStatus | null;
  chartEmptyReason: string | null;
  quote: F7QuoteCell[];
  tech: F7TechRow[];
  history: F7HistoryRow[];
  historyEmptyReason: string | null;
};

/** Biên độ dao động trong phiên theo sàn — quy ước bảng giá Việt Nam. */
export function priceBandPct(exchange: string | null, asOf?: Date): number | null {
  const resolved = resolveExchange(exchange, asOf);
  // Không biết sàn thì không suy ra biên độ — trần/sàn để gap.
  return resolved.assumed ? null : bandPct(resolved.exchange);
}

/**
 * Trần/sàn của phiên đang hiển thị, đi qua luật sàn nên cả hai là giá đặt được
 * trên bước giá (trần làm tròn xuống, sàn làm tròn lên). `null` khi không biết
 * sàn (không đoán 7%) hoặc giá tham chiếu không còn bước giá nào bên dưới.
 */
function quoteBand(
  ref: number | null,
  exchange: string | null,
  session: Date | undefined
): SessionBand | null {
  // Luật sàn của chính phiên đang hiển thị (mã HNX sang HOSE từ 24/12/2026).
  const resolved = resolveExchange(exchange, session);
  if (ref == null || resolved.assumed) return null;
  try {
    return sessionBand(ref, resolved.exchange);
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

function finite(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

/** Trung bình động đơn giản; phần tử chưa đủ cửa sổ là `null`. */
export function sma(values: readonly number[], window: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    out.push(i >= window - 1 ? sum / window : null);
  }
  return out;
}

/** RSI Wilder 14 phiên trên giá đóng cửa; `null` khi chưa đủ dữ liệu. */
export function rsi(closes: readonly number[], period = 14): number | null {
  if (closes.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const delta = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(0, delta)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -delta)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** ATR Wilder 14 phiên, trả theo % của giá đóng cửa cuối; `null` khi thiếu dữ liệu. */
export function atrPct(bars: readonly Bar[], period = 14): number | null {
  if (bars.length <= period) return null;
  const trueRanges: number[] = [];
  for (let i = 1; i < bars.length; i += 1) {
    const prevClose = bars[i - 1].close;
    trueRanges.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - prevClose),
        Math.abs(bars[i].low - prevClose)
      )
    );
  }
  if (trueRanges.length < period) return null;
  let atr = trueRanges.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trueRanges.length; i += 1) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
  }
  const lastClose = bars[bars.length - 1].close;
  return lastClose > 0 ? (atr / lastClose) * 100 : null;
}

/** Số khối ngoại của nguồn gồm cả giao dịch thoả thuận và lô lẻ, không chỉ khớp lệnh. */
export const FOREIGN_SCOPE_NOTE = "gồm cả thoả thuận";

/** Lý do một ô thống kê theo phiên bị để trống. */
export const NO_SESSION_DATA_NOTE = "Chưa có dữ liệu phiên này";

function sameUtcDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

export type ForeignPoint = { netVnd: number; sessionDate: Date };

/**
 * Chọn số khối ngoại để hiện, từ các nguồn theo thứ tự ưu tiên. Nguồn nào đúng
 * phiên của nến mới nhất và có giá trị (0 vẫn là giá trị) thì thắng, dù nguồn
 * đứng trước nó có một dòng cũ hơn. Không nguồn nào đúng phiên thì trả dòng có
 * giá trị gần đây nhất, để ô nêu được "số gần nhất thuộc phiên nào".
 */
export function pickForeignPoint(
  sources: readonly ({ netVnd: number | null; sessionDate: Date } | null)[],
  barDate: Date | null,
): ForeignPoint | null {
  const usable = sources.filter(
    (s): s is ForeignPoint => s != null && s.netVnd != null && Number.isFinite(s.netVnd),
  );
  if (usable.length === 0) return null;
  const current = barDate ? usable.find((s) => sameUtcDay(s.sessionDate, barDate)) : undefined;
  if (current) return current;
  return usable.reduce((a, b) => (b.sessionDate.getTime() > a.sessionDate.getTime() ? b : a));
}

/**
 * Ô "Khối ngoại" của bảng giá phiên. Số của một phiên khác phiên đang xem bị ẩn
 * (kèm ngày của số gần nhất) thay vì hiện như số hiện tại.
 */
function foreignCell(
  netVnd: number | null,
  sessionDate: Date | null | undefined,
  barDate: Date | null,
): F7QuoteCell {
  const key = "Khối ngoại";
  // Không có nến thì không có phiên nào để đối chiếu: không hiện số của một phiên
  // không xác định như số đang xem.
  if (netVnd == null || barDate == null) {
    return { key, value: GAP, color: valueToneVar(null), note: "Chưa có dữ liệu" };
  }
  if (sessionDate != null && !sameUtcDay(sessionDate, barDate)) {
    return {
      key,
      value: GAP,
      color: valueToneVar(null),
      note: `${NO_SESSION_DATA_NOTE}; số gần nhất thuộc phiên ${fmtSessionDate(sessionDate)}`,
    };
  }
  return {
    key,
    value: fmtVndCompact(netVnd),
    // Ròng bằng 0 là CÂN BẰNG, không phải mua ròng ⇒ vàng tham chiếu.
    color: valueToneVar(netVnd),
    note:
      sessionDate != null
        ? `Phiên ${fmtSessionDate(sessionDate)} · ${FOREIGN_SCOPE_NOTE}`
        : sentenceCase(FOREIGN_SCOPE_NOTE),
  };
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type F7ViewModelInput = {
  symbol: string;
  exchange: string | null;
  /** Nến ngày theo thứ tự thời gian tăng dần. */
  bars: Bar[];
  /**
   * Số phiên cuối được vẽ lên biểu đồ; các phiên trước đó chỉ là dữ liệu khởi
   * động cho MA20/MA50. Bỏ trống = vẽ toàn bộ `bars`.
   */
  chartSessions?: number;
  /** Ứng viên Cổng 2 mới nhất của mã (nếu có). */
  candidate: {
    id: string;
    quality: string;
    rankScore: number;
    healthLevel: string | null;
    healthScore: number | null;
    baseSessions: number | null;
  } | null;
  /**
   * Gợi ý lệnh của ứng viên, từ cùng bộ nạp với F1 và F2; `null` khi không có
   * ứng viên hoặc không nạp được. Mọi mức giá biểu đồ vẽ (vùng vào, vùng SL, các
   * mốc R) đều lấy từ đây, không bao giờ từ hàng thô của bộ quét.
   */
  suggestion: TradeSuggestionResult | null;
  /** Số quan sát prospective; `null` = không đọc được ("N không rõ"). */
  prospectiveN: number | null;
  /** Giá trị khớp bình quân 20 phiên (đồng) và tỉ lệ khối lượng so với MA20. */
  avgValue20Vnd: number | null;
  volumeRatioMa20: number | null;
  /** Khối ngoại mua ròng phiên gần nhất (đồng). */
  foreignNetVnd: number | null;
  /**
   * Phiên của `foreignNetVnd`. Khác phiên của nến mới nhất thì con số KHÔNG được
   * hiện như số của phiên đang xem: ô để trống và ghi rõ số gần nhất thuộc phiên
   * nào. Bỏ trống (`undefined`) = nơi gọi không biết phiên, ô không ghi ngày.
   */
  foreignSessionDate?: Date | null;
  /** RS20 vs VNINDEX (điểm phần trăm). */
  rs20SpreadPct: number | null;
  /** Lịch sử mã xuất hiện trong các lần quét. */
  scanHistory: {
    sessionDate: Date;
    quality: string;
    rankScore: number;
  }[];
};

const CHART_VOLUME_FRACTION = 0.22;

function buildCandles(
  bars: Bar[],
  /**
   * Chỉ số phiên đầu tiên được vẽ. Các phiên trước đó chỉ làm dữ liệu khởi động
   * cho MA (MA50 cần 49 phiên trước phiên đầu khung) và cho % thay đổi phiên đầu.
   */
  visibleStart: number,
  /**
   * Mức giá bắt buộc phải nằm trong khung: vùng mua và cắt lỗ. Nếu chỉ lấy
   * min/max của nến, một cắt lỗ nằm dưới đáy 64 phiên sẽ bị cắt mất hoặc rơi
   * xuống dải khối lượng — người đọc thấy vạch cắt lỗ ở sai chỗ.
   */
  extraLevels: number[]
): {
  candles: F7Candle[];
  ma20: (number | null)[];
  ma50: (number | null)[];
  sessions: ChartSession[];
  priceMin: number;
  priceMax: number;
} {
  const visible = bars.slice(visibleStart);
  const closes = bars.map((b) => b.close);
  const ma20Raw = sma(closes, 20).slice(visibleStart);
  const ma50Raw = sma(closes, 50).slice(visibleStart);
  // Đường MA cũng phải nằm trong khung: MA50 tụt hậu có thể nằm ngoài dải nến
  // (xu hướng giảm mạnh) và sẽ vẽ đè xuống dải khối lượng.
  const maLevels = [...ma20Raw, ...ma50Raw].filter(
    (v): v is number => v != null && Number.isFinite(v)
  );
  const finiteExtras = extraLevels.filter((v) => Number.isFinite(v));
  const priceMin = Math.min(...visible.map((b) => b.low), ...finiteExtras, ...maLevels);
  const priceMax = Math.max(...visible.map((b) => b.high), ...finiteExtras, ...maLevels);
  const range = priceMax - priceMin || 1;
  const maxVolume = Math.max(...visible.map((b) => b.volume), 1);
  const priceArea = 1 - CHART_VOLUME_FRACTION;

  // y = 0 ở đỉnh khung. Vùng giá chiếm phần trên, khối lượng chiếm dải dưới.
  const py = (v: number) => ((priceMax - v) / range) * priceArea;

  const candles = visible.map((bar, i) => {
    const bodyTop = Math.max(bar.open, bar.close);
    const bodyBottom = Math.min(bar.open, bar.close);
    return {
      x: visible.length > 1 ? i / (visible.length - 1) : 0.5,
      highY: py(bar.high),
      lowY: py(bar.low),
      bodyTopY: py(bodyTop),
      bodyHeight: Math.max(py(bodyBottom) - py(bodyTop), 0.002),
      volumeHeight: (bar.volume / maxVolume) * CHART_VOLUME_FRACTION,
      rising: bar.close >= bar.open,
    };
  });

  const sessions = visible.map((bar, i) => {
    // Phiên liền trước có thể nằm ngoài khung (dữ liệu khởi động) — vẫn dùng được.
    const prevBar = visibleStart + i > 0 ? bars[visibleStart + i - 1] : null;
    return {
      date: bar.date.toISOString().slice(0, 10),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      changePct:
        prevBar && prevBar.close > 0 ? ((bar.close - prevBar.close) / prevBar.close) * 100 : null,
    };
  });

  const toY = (v: number | null) => (v == null ? null : py(v));
  return {
    candles,
    ma20: ma20Raw.map(toY),
    ma50: ma50Raw.map(toY),
    sessions,
    priceMin,
    priceMax,
  };
}

export function buildF7ViewModel(input: F7ViewModelInput): F7ViewModel {
  const { bars, candidate } = input;
  const last = bars.length > 0 ? bars[bars.length - 1] : null;
  const prev = bars.length > 1 ? bars[bars.length - 2] : null;

  const close = last ? finite(last.close) : null;
  const changePct =
    last && prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : null;

  const suggested = candidate && input.suggestion?.ok ? input.suggestion.suggestion : null;
  const zone = suggested ? { ...suggested.entryZone } : null;
  const stopZone = suggested ? suggested.stopZone : null;
  const stop = stopZone ? finite(stopZone.low) : null;
  const targets = suggested ? suggested.targets : [];

  // Thang đo bao luôn vùng vào, vùng SL và các mốc R để mọi thứ nằm đúng vị trí
  // tương đối — mốc 3R thường nằm trên đỉnh nến.
  const extraLevels = [
    zone?.low,
    zone?.high,
    stopZone?.low,
    stopZone?.high,
    ...targets.map((t) => t.price),
  ].filter((v): v is number => v != null && Number.isFinite(v));
  const visibleStart =
    input.chartSessions != null ? Math.max(0, bars.length - Math.max(input.chartSessions, 2)) : 0;
  const chart = bars.length >= 2 ? buildCandles(bars, visibleStart, extraLevels) : null;
  const priceMin = chart?.priceMin ?? 0;
  const priceMax = chart?.priceMax ?? 1;
  const range = priceMax - priceMin || 1;
  const priceArea = 1 - CHART_VOLUME_FRACTION;
  const py = (v: number) => ((priceMax - v) / range) * priceArea;

  // Chỉ dựng dải khi có cả mức giá lẫn khung vẽ.
  const bandBetween = (low: number, high: number) => ({
    topY: py(high),
    height: Math.max(py(low) - py(high), 0.002),
  });
  const band = zone != null && chart != null ? bandBetween(zone.low, zone.high) : null;
  const stopZoneBand =
    stopZone != null && chart != null ? bandBetween(stopZone.low, stopZone.high) : null;
  // Cùng bộ lọc hữu hạn với `extraLevels`: một giá NaN sẽ thành vạch NaN.
  const rLines =
    chart != null
      ? targets
          .filter((t) => finite(t.price) != null)
          .map((t) => ({ r: t.r, price: t.price, y: py(t.price) }))
      : [];
  const suggestionUnavailable =
    candidate && !suggested
      ? suggestionUnavailableText(
          input.suggestion && !input.suggestion.ok
            ? input.suggestion.detail
            : SUGGESTION_NOT_LOADED_REASON
        )
      : null;

  // ── Bảng giá ─────────────────────────────────────────────────────────────
  const ref = prev ? prev.close : null;
  const sessionLimits = quoteBand(ref, input.exchange, last?.date);
  const ceiling = sessionLimits?.ceiling ?? null;
  const floor = sessionLimits?.floor ?? null;
  const turnoverVnd = last ? last.close * 1000 * last.volume : null;

  const quote: F7QuoteCell[] = [
    {
      key: "Mở cửa",
      value: fmtNum(last?.open, 2),
      color: semanticTone(last?.open, "var(--tm-text-value)"),
    },
    { key: "Cao nhất", value: fmtNum(last?.high, 2), color: semanticTone(last?.high, "var(--tm-up)") },
    { key: "Thấp nhất", value: fmtNum(last?.low, 2), color: semanticTone(last?.low, "var(--tm-down)") },
    { key: "Tham chiếu", value: fmtNum(ref, 2), color: semanticTone(ref, "var(--tm-px-ref)") },
    {
      key: "Trần",
      value: fmtNum(ceiling, 2),
      color: semanticTone(ceiling, "var(--tm-px-ceil)"),
    },
    {
      key: "Sàn",
      value: fmtNum(floor, 2),
      color: semanticTone(floor, "var(--tm-px-floor)"),
    },
    {
      key: "KL khớp",
      value: last ? fmtNum(last.volume, 0) : GAP,
      color: semanticTone(last?.volume, "var(--tm-text-value)"),
    },
    {
      key: "GTGD",
      value: turnoverVnd != null ? fmtVndCompact(turnoverVnd) : GAP,
      color: semanticTone(turnoverVnd, "var(--tm-text-value)"),
    },
    {
      key: "GTGD 20N",
      value: input.avgValue20Vnd != null ? fmtVndCompact(input.avgValue20Vnd) : GAP,
      color: input.avgValue20Vnd != null ? "var(--tm-text-value)" : "var(--tm-text-faint)",
      // Ô trống phải có lý do: bối cảnh của mã chưa có dòng cho phiên đang xem.
      ...(input.avgValue20Vnd == null ? { note: NO_SESSION_DATA_NOTE } : {}),
    },
    foreignCell(input.foreignNetVnd, input.foreignSessionDate, last?.date ?? null),
    {
      // Ngày của bar đang hiển thị — người đọc phải biết bảng giá này là phiên nào.
      key: "Phiên",
      value: last ? last.date.toISOString().slice(0, 10) : GAP,
      color: last ? "var(--tm-text-value)" : "var(--tm-text-faint)",
    },
    {
      key: "Sức khoẻ",
      value: candidate
        ? `${healthShortLabel(candidate.healthLevel)}${
            candidate.healthScore != null ? ` ${fmtNum(candidate.healthScore, 0)}` : ""
          }`
        : GAP,
      color: candidate ? healthTone(candidate.healthLevel) : "var(--tm-text-faint)",
    },
  ];

  // ── Chỉ báo kỹ thuật ─────────────────────────────────────────────────────
  const closes = bars.map((b) => b.close);
  const ma = (window: number) => {
    const series = sma(closes, window);
    return series.length > 0 ? series[series.length - 1] : null;
  };
  const maRow = (label: string, window: number): F7TechRow => {
    const value = ma(window);
    const above = value != null && close != null ? close >= value : null;
    return {
      key: label,
      value: fmtNum(value, 2),
      status: above == null ? GAP : above ? "Trên" : "Dưới",
      color:
        above == null ? "var(--tm-text-faint)" : above ? "var(--tm-up)" : "var(--tm-down)",
    };
  };

  const rsiValue = rsi(closes);
  const atr = atrPct(bars);

  const tech: F7TechRow[] = [
    maRow("MA20", 20),
    maRow("MA50", 50),
    maRow("MA200", 200),
    {
      key: "RSI14",
      value: fmtNum(rsiValue, 1),
      status:
        rsiValue == null ? GAP : rsiValue >= 70 ? "Quá mua" : rsiValue <= 30 ? "Quá bán" : "Trung tính",
      color:
        rsiValue == null
          ? "var(--tm-text-faint)"
          : rsiValue >= 70 || rsiValue <= 30
            ? "var(--tm-accent)"
            : "var(--tm-ref)",
    },
    {
      key: "ATR14",
      value: atr != null ? fmtPct(atr, 1) : GAP,
      status: atr == null ? GAP : atr <= 4.5 ? "Trong ngưỡng" : "Cao",
      color:
        atr == null ? "var(--tm-text-faint)" : atr <= 4.5 ? "var(--tm-up)" : "var(--tm-down)",
    },
    {
      key: "RS20 vs VNINDEX",
      value: input.rs20SpreadPct != null ? fmtSigned(input.rs20SpreadPct, 1) : GAP,
      status:
        input.rs20SpreadPct == null
          ? GAP
          : input.rs20SpreadPct >= 6
            ? "Đạt ngưỡng"
            : "Dưới ngưỡng",
      color: rsTone(input.rs20SpreadPct),
    },
    {
      key: "KL vs B/Q 20N",
      value:
        input.volumeRatioMa20 != null ? fmtPct((input.volumeRatioMa20 - 1) * 100, 0) : GAP,
      status:
        input.volumeRatioMa20 == null
          ? NO_SESSION_DATA_NOTE
          : input.volumeRatioMa20 < 1
            ? "Nén"
            : "Bung",
      color:
        input.volumeRatioMa20 == null
          ? "var(--tm-text-faint)"
          : input.volumeRatioMa20 < 1
            ? "var(--tm-up)"
            : "var(--tm-accent)",
    },
    {
      key: "Số phiên nền",
      value: candidate?.baseSessions != null ? fmtNum(candidate.baseSessions, 0) : GAP,
      status: candidate?.baseSessions == null ? GAP : candidate.baseSessions >= 8 ? "Đủ" : "Chưa đủ",
      color:
        candidate?.baseSessions == null
          ? "var(--tm-text-faint)"
          : candidate.baseSessions >= 8
            ? "var(--tm-up)"
            : "var(--tm-accent)",
    },
  ];

  // ── Lịch sử bộ quét ──────────────────────────────────────────────────────
  const history: F7HistoryRow[] = input.scanHistory.map((row) => ({
    time: row.sessionDate.toISOString().slice(0, 10),
    message: `Đạt Cổng 2 · Hạng ${row.quality} · điểm ${fmtNum(row.rankScore, 1)}`,
    color: row.quality === "A" ? "var(--tm-up)" : "var(--tm-ref)",
  }));

  return {
    symbol: input.symbol,
    close,
    changePct,
    tier: candidate?.quality ?? null,
    rankScore: candidate ? finite(candidate.rankScore) : null,
    setupId: candidate?.id ?? null,
    zone,
    stop,
    candles: chart?.candles ?? [],
    priceMin: chart?.priceMin ?? null,
    priceMax: chart?.priceMax ?? null,
    candleDates: chart ? chart.sessions.map((sess) => sess.date) : [],
    ma20: chart?.ma20 ?? [],
    ma50: chart?.ma50 ?? [],
    sessions: chart?.sessions ?? [],
    zoneBand: band,
    stopZoneBand,
    stopY: stop != null && chart != null ? py(stop) : null,
    rLines,
    suggestionUnavailable,
    // Đọc N giống hệt F1: số của bộ nạp, không lấy từ từng gợi ý.
    evidence: candidate ? evidenceStatus(input.prospectiveN, CHECKPOINT_N) : null,
    chartEmptyReason:
      bars.length >= 2
        ? null
        : `Chỉ có ${fmtNum(bars.length, 0)} phiên giá đã lưu cho ${input.symbol} — cần tối thiểu 2 phiên để vẽ nến.`,
    quote,
    tech,
    history,
    historyEmptyReason:
      history.length === 0
        ? `${input.symbol} chưa từng đạt Cổng 2 trong các lần quét đã lưu.`
        : null,
  };
}
