/**
 * The hard caps applied when a trade is logged (ADR 0005, #30), next to the
 * share ceiling of ADR 0004: Tổng rủi ro mở incl. Đệm gap, open positions per
 * sector. Pure; prices kVND, money VND.
 *
 * Open risk is measured on the same basis F2 shows: open trades by
 * `openTradeRiskVnd` (entry − stop·(1 − band)), the new trade by shares × (net R
 * + Đệm gap) from `worstCaseRiskPerShare`. A trade with no stop has unknown
 * risk, not 0, and blocks.
 */
import { sectorForSymbol } from "@/lib/dashboard/rs-sector-display";
import { resolveExchange } from "@/lib/market/exchange-rules";
import type { PositionSizingCap } from "@/lib/position-sizing";
import { SIZE_BINDING_CAP_COPY } from "./trade-suggestion-copy";
import { OPEN_RISK_LIMIT_PCT, openTradeRiskVnd, type OpenTradeRisk } from "./trade-suggestion";
import { ticketWorstCaseLossVnd } from "./worst-case-risk";

/** Hard cap on Tổng rủi ro mở, percent of equity (ADR 0005). The 3% warning stays in front. */
export const OPEN_RISK_HARD_CAP_PCT = 5;
/** Most open positions in one sector (ADR 0005). */
export const MAX_POSITIONS_PER_SECTOR = 2;

export type HardCap = "open_risk" | "sector";

/** Names of the caps that can bind a log: the share caps of ADR 0004 plus the hard caps. */
export const BINDING_CAP_COPY: Record<PositionSizingCap | HardCap | "risk_budget", string> = {
  ...SIZE_BINDING_CAP_COPY,
  open_risk: `Trần tổng rủi ro mở ${OPEN_RISK_HARD_CAP_PCT}% vốn`,
  sector: `Trần ngành (${MAX_POSITIONS_PER_SECTOR} vị thế)`,
  risk_budget: "Ngân sách rủi ro",
};

/** An open trade with its symbol, so the sector can be counted. */
export type OpenTradeForCaps = OpenTradeRisk;

export type NewTradeForCaps = {
  symbol: string;
  /** `StockSymbol.exchange` as stored. */
  exchange: string | null;
  entryKvnd: number;
  stopKvnd: number;
  quantity: number;
};

/**
 * Sector of a symbol, or null when unknown. The only sector data is the
 * heuristic map of the RS workbench; its "other" means "not in the map", which
 * is missing data here, not a sector of its own.
 */
export function knownSectorOf(symbol: string): string | null {
  const s = sectorForSymbol(symbol);
  return s === "other" ? null : s;
}

export type LogCapsVerdict = {
  /** Caps that refuse the log, in order; empty = allowed. */
  blocks: { cap: HardCap; message: string }[];
  /** Does not refuse: 3% open-risk warning, sector cap not checked. */
  warnings: string[];
  openRisk: {
    totalVnd: number;
    totalPct: number;
    tradesWithoutStop: number;
  };
};

const pct1 = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 1 });

export function evaluateLogCaps(p: {
  equityVnd: number;
  openTrades: readonly OpenTradeForCaps[];
  newTrade: NewTradeForCaps;
  asOf: Date;
  sectorOf?: (symbol: string) => string | null;
}): LogCapsVerdict {
  const sectorOf = p.sectorOf ?? knownSectorOf;
  const blocks: LogCapsVerdict["blocks"] = [];
  const warnings: string[] = [];

  let openRiskVnd = 0;
  let tradesWithoutStop = 0;
  for (const t of p.openTrades) {
    const r = openTradeRiskVnd(t, p.asOf);
    if (r == null) tradesWithoutStop++;
    else openRiskVnd += r;
  }
  const newRiskVnd =
    ticketWorstCaseLossVnd({
      entryKvnd: p.newTrade.entryKvnd,
      stopKvnd: p.newTrade.stopKvnd,
      exchange: resolveExchange(p.newTrade.exchange, p.asOf).exchange,
      shares: p.newTrade.quantity,
    }) ?? 0;
  const totalVnd = openRiskVnd + newRiskVnd;
  const totalPct = p.equityVnd > 0 ? (totalVnd * 100) / p.equityVnd : Infinity;

  if (tradesWithoutStop > 0) {
    blocks.push({
      cap: "open_risk",
      message:
        `${tradesWithoutStop} lệnh đang mở chưa có cắt lỗ nên rủi ro mở là chưa biết (không phải 0) — ` +
        "chặn lệnh mới cho tới khi nhập cắt lỗ cho các lệnh đó.",
    });
  } else if (totalVnd * 100 > p.equityVnd * OPEN_RISK_HARD_CAP_PCT) {
    blocks.push({
      cap: "open_risk",
      message:
        `Tổng rủi ro mở sau lệnh này (gồm đệm gap) là ${pct1(totalPct)}% vốn, vượt trần ` +
        `${OPEN_RISK_HARD_CAP_PCT}%. Giảm khối lượng, hoặc đóng/dời cắt lỗ vị thế đang mở.`,
    });
  } else if (totalVnd * 100 > p.equityVnd * OPEN_RISK_LIMIT_PCT) {
    warnings.push(
      `Tổng rủi ro mở sau lệnh này là ${pct1(totalPct)}% vốn, trên ngưỡng cảnh báo ${OPEN_RISK_LIMIT_PCT}% ` +
        `(trần cứng ${OPEN_RISK_HARD_CAP_PCT}%).`
    );
  }

  const sector = sectorOf(p.newTrade.symbol);
  if (sector == null) {
    warnings.push(
      `Chưa biết ngành của ${p.newTrade.symbol} nên trần ${MAX_POSITIONS_PER_SECTOR} vị thế mỗi ngành CHƯA được kiểm tra cho mã này.`
    );
  } else {
    const same = p.openTrades.filter((t) => t.symbol != null && sectorOf(t.symbol) === sector).length;
    if (same >= MAX_POSITIONS_PER_SECTOR) {
      blocks.push({
        cap: "sector",
        message:
          `Đã có ${same} vị thế mở cùng ngành với ${p.newTrade.symbol} (tối đa ${MAX_POSITIONS_PER_SECTOR} mỗi ngành) — ` +
          "đóng một vị thế cùng ngành trước khi mở thêm.",
      });
    }
  }

  return { blocks, warnings, openRisk: { totalVnd, totalPct, tradesWithoutStop } };
}

/** The cap to name on the ticket: a refusing hard cap first, else the share cap that set the size. */
export function bindingCapName(
  shareBinding: PositionSizingCap | null,
  verdict: Pick<LogCapsVerdict, "blocks"> | null
): string {
  const hard = verdict?.blocks[0];
  if (hard) return BINDING_CAP_COPY[hard.cap];
  return BINDING_CAP_COPY[shareBinding ?? "risk_budget"];
}
