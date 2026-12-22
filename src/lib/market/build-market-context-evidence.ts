import type { EvidenceChipDto } from "@/lib/dashboard/decision-cockpit-dto";
import type { MarketContextUiDto, SymbolContextUiDto } from "@/lib/market/market-context-ui-dto";
import {
  formatForeignFlowNetLabel,
  formatForeignFlowVnd,
} from "@/lib/market/format-foreign-flow-vnd";

/**
 * Phạm vi của số khối ngoại: nguồn cộng cả giao dịch thoả thuận và lô lẻ, dù cột
 * lưu tên `match_foreign_*`. Mọi chip khối ngoại mang câu này trong `hint`.
 */
export const FOREIGN_SCOPE_HINT = "Gồm cả giao dịch thoả thuận và lô lẻ, không chỉ khớp lệnh.";

const FOREIGN_ROLLUP_HINT =
  "Số liệu gộp 5D/10D chỉ xuất hiện sau 5–10 phiên giao dịch tới.";

/** Chữ hiện ở ô tổng nhiều phiên khi chưa cộng được. */
export const FOREIGN_ROLLUP_PENDING_DISPLAY = "Chưa đủ phiên";

/**
 * Tổng N phiên chỉ cộng các phiên LIÊN TIẾP có dữ liệu, nên sau khi nguồn đứt
 * hoặc đổi nguồn nó là null trong N−1 phiên đầu. Phiên đã có số 1 phiên mà thiếu
 * tổng thì nói rõ lý do, không bỏ dòng và không hiện 0.
 */
function rollupPendingChip(id: string, label: string, sessions: number): EvidenceChipDto {
  return {
    id,
    label,
    display: FOREIGN_ROLLUP_PENDING_DISPLAY,
    provenance: "derived",
    hint: `Tổng ${sessions} phiên chỉ cộng các phiên liên tiếp có dữ liệu; hiện chưa đủ ${sessions} phiên.`,
  };
}

function formatCoverageDisplay(ok: number, total: number, pct: number | null): string {
  if (pct == null || !Number.isFinite(pct)) {
    return `${ok}/${total} mã`;
  }
  // DB stores ok/total as a 0–1 fraction (e.g. 159/206 ≈ 0.7718).
  const asPercent = pct <= 1 ? pct * 100 : pct;
  return `${ok}/${total} mã (${Math.round(asPercent)}%)`;
}

function formatVolRatioMa20Context(ratio: number): string {
  return `KL ${ratio.toFixed(1)}× MA20 (tham khảo)`;
}

/** Dashboard evidence chips — omits 5D/10D while null. */
export function buildMarketContextCockpitChips(
  context: MarketContextUiDto | null | undefined
): EvidenceChipDto[] {
  if (!context?.available || !context.market) return [];

  const chips: EvidenceChipDto[] = [];
  const { market } = context;

  const foreign1d = formatForeignFlowNetLabel(market.foreignNetValue1d);
  if (foreign1d != null) {
    const hasRollups =
      market.foreignNetValue5d != null || market.foreignNetValue10d != null;
    chips.push({
      id: "market_foreign_1d",
      label: "Foreign 1D",
      display: foreign1d,
      provenance: "real",
      hint: hasRollups ? FOREIGN_SCOPE_HINT : `${FOREIGN_SCOPE_HINT} ${FOREIGN_ROLLUP_HINT}`,
    });
  }

  if (market.foreignSymbolsTotal > 0) {
    chips.push({
      id: "market_foreign_coverage",
      label: "Foreign cov.",
      display: formatCoverageDisplay(
        market.foreignSymbolsOk,
        market.foreignSymbolsTotal,
        market.foreignCoveragePct
      ),
      provenance: "derived",
    });
  }

  const foreign5d = formatForeignFlowNetLabel(market.foreignNetValue5d);
  if (foreign1d == null) {
    // Thiếu số 1 phiên: không dựng tổng, kể cả khi DTO còn giữ một tổng cũ.
  } else if (foreign5d != null) {
    chips.push({
      id: "market_foreign_5d",
      label: "Foreign 5D",
      display: foreign5d,
      provenance: "real",
      hint: FOREIGN_SCOPE_HINT,
    });
  } else {
    chips.push(rollupPendingChip("market_foreign_5d", "Foreign 5D", 5));
  }

  const foreign10d = formatForeignFlowNetLabel(market.foreignNetValue10d);
  if (foreign1d == null) {
    // Thiếu số 1 phiên: không dựng tổng, kể cả khi DTO còn giữ một tổng cũ.
  } else if (foreign10d != null) {
    chips.push({
      id: "market_foreign_10d",
      label: "Foreign 10D",
      display: foreign10d,
      provenance: "real",
      hint: FOREIGN_SCOPE_HINT,
    });
  } else {
    chips.push(rollupPendingChip("market_foreign_10d", "Foreign 10D", 10));
  }

  return chips;
}

/** Neutral per-candidate context lines for Setups evidence (not Gate 2 reasons). */
export function buildSymbolContextEvidenceLines(
  symbolContext: SymbolContextUiDto | null | undefined
): string[] {
  if (!symbolContext) return [];

  const lines: string[] = [];
  const { foreignDataQuality } = symbolContext;

  if (foreignDataQuality === "ALL_ZERO") {
    lines.push("Khối ngoại: toàn bộ bằng 0");
    return lines;
  }

  if (foreignDataQuality === "PARTIAL") {
    lines.push("Khối ngoại: dữ liệu một phần");
  }

  if (foreignDataQuality === "OK") {
    const foreign1d = formatForeignFlowVnd(symbolContext.foreignNetValue1d, { compact: true });
    if (foreign1d != null) {
      lines.push(`Khối ngoại 1D: ${foreign1d} ròng`);
    }

    const foreign5d = formatForeignFlowVnd(symbolContext.foreignNetValue5d, { compact: true });
    if (foreign5d != null) {
      lines.push(`Khối ngoại 5D: ${foreign5d} ròng`);
    }

    const foreign10d = formatForeignFlowVnd(symbolContext.foreignNetValue10d, { compact: true });
    if (foreign10d != null) {
      lines.push(`Khối ngoại 10D: ${foreign10d} ròng`);
    }
  }

  if (
    symbolContext.volRatioMa20 != null &&
    Number.isFinite(symbolContext.volRatioMa20)
  ) {
    lines.push(formatVolRatioMa20Context(symbolContext.volRatioMa20));
  }

  return lines;
}
