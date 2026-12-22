import { GAP, fmtClock, fmtNum, fmtSessionDate } from "@/lib/format/vn";
import type { Gate1Level } from "@/lib/scanner/gate2/types";
import type { DailyScanGate2Notes, Gate2ClosestSymbolRow } from "@/lib/scanner/gate2-scan-diagnostics";
import {
  computeClosestExecutionStatus,
  computeDistanceToPullbackZoneFrac,
  isStructureBrokenCategory,
} from "@/lib/scanner/closest-execution-metrics";
import type { MarketFreshnessDto } from "@/lib/market/market-freshness-dto";
import { buildMarketContextCockpitChips } from "@/lib/market/build-market-context-evidence";
import type { MarketContextUiDto } from "@/lib/market/market-context-ui-dto";
import {
  computeDailyTradingDecision,
  type DailyTradingDecision,
  type DailyTradingDecisionLevel,
} from "@/lib/scanner/trading-decision";
import {
  rejectionBucketLabel,
  rejectionBucketTraderGuide,
} from "@/lib/scanner/setups-trader-copy";
import type { SetupHealthFlag, SetupHealthLevelValue } from "@/lib/setup-health/types";
import { healthFlagSummary } from "@/lib/setup-health/health-ui-copy";
import {
  buildVerdictUxCopy,
  computeGateFunnelSnapshot,
  formatGateFunnelSummaryLine,
  type GateFunnelSnapshot,
} from "@/lib/dashboard/gate-funnel-copy";
import type { RsDiagnosticUi } from "@/lib/scanner/gate2/rs-diagnostic-format";
import type { RsNearMissWatchlistPanelDto } from "@/lib/scanner/gate2/rs-near-miss-watchlist";
import { buildRsNearMissWatchlistPanel } from "@/lib/scanner/gate2/rs-near-miss-watchlist";
import {
  displayGate1ScanLevel,
  displayNearMissDiagnosticStatus,
  nearMissDiagnosticActionHint,
} from "@/lib/trading-display-labels";

export type { RsDiagnosticUi } from "@/lib/scanner/gate2/rs-diagnostic-format";

export type { GateFunnelSnapshot } from "@/lib/dashboard/gate-funnel-copy";

/** How a cockpit field is sourced (UX spec §10). */
export type DataProvenance = "real" | "derived" | "static_copy" | "config" | "gap";

/** Trader-facing verdict (NORMAL → TRADE in UI only). */
export type VerdictUxLevel = "NO_TRADE" | "PROBE" | "TRADE";

export type ConfidenceBand = "high" | "medium" | "low";

export type SetupLadderStage =
  | "tier_a"
  | "tier_b"
  | "watch"
  | "extended"
  | "invalid"
  | "avoid";

export type BlockerSeverity = "market_off" | "structure_broken" | "timing" | "extension" | "info";

export type Gate1CanonicalSource = "scan_run" | "live_regime" | "none";

/** DC-1: which Gate 1 drives verdict + evidence primary chip. */
export type Gate1Resolution = {
  canonical: Gate1Level;
  source: Gate1CanonicalSource;
  scanGate1: Gate1Level | null;
  liveRegimeGate1: Gate1Level;
  mismatch: boolean;
  /**
   * True when the live regime is WORSE than the persisted scan-run Gate 1
   * (e.g. scan said PASS, live has since dropped to WARNING/FAIL). When true,
   * `canonical` is the live (worse) value and the verdict is recomputed from
   * it rather than trusting the persisted decision — see `resolveDecision`.
   * We never override toward a BETTER live reading; a stale NO_TRADE staying
   * cautious is safe, a stale TRADE staying optimistic is not.
   */
  liveOverrideApplied: boolean;
  note: string;
};

export type DecisionCockpitScanSnapshot = {
  id: string;
  runAt: Date;
  gate1Level: Gate1Level;
  candidateCountA: number;
  candidateCountB: number;
  candidateCountSurfaced: number;
  universeScannedCount?: number | null;
};

export type DecisionCockpitRegimeSnapshot = {
  level: Gate1Level;
  symbol: string;
  latestBar: { date: Date; close: number } | null;
};

export type DecisionCockpitCandidateSnapshot = {
  id: string;
  symbolKey: string;
  quality: "A" | "B";
  lifecycleSortLabel: "READY" | "WATCHING";
  healthLevel: SetupHealthLevelValue;
  healthScore: number;
  healthScoreLabel: string;
  healthFlags: SetupHealthFlag[];
  healthSummary: string | null;
  reasons: unknown[];
  /** One-line rank decomposition when persisted on candidate (dashboard summary). */
  rankSummary: string | null;
  close: number;
  pullbackZoneLow: number;
  pullbackZoneHigh: number;
  stopLevel: number;
  rankScore: number;
};

export type DecisionCockpitWatchSnapshot = {
  symbol: string;
  lifecycleStatus: string;
  healthLevel: SetupHealthLevelValue | null;
  pullbackZoneLow: number;
  pullbackZoneHigh: number;
};

export type DecisionCockpitInput = {
  latestScan: DecisionCockpitScanSnapshot | null;
  scanNotes: DailyScanGate2Notes | null;
  liveRegime: DecisionCockpitRegimeSnapshot;
  freshness: MarketFreshnessDto;
  surfacedCandidates: DecisionCockpitCandidateSnapshot[];
  watchlist: DecisionCockpitWatchSnapshot[];
  /** When set, used for scan-age confidence (tests). */
  now?: Date;
  /** Batch D1 — computed on demand; does not affect verdict or Gate 2. */
  rsDiagnosticsBySymbol?: Record<string, RsDiagnosticUi>;
  /** Batch D2.3 — INVALID + RS20>0 diagnostic lane; does not affect Gate 2 or verdict. */
  rsNearMissWatchlist?: RsNearMissWatchlistPanelDto;
  /** Phase 1B — read-only market context; does not affect verdict, risk, or opportunity. */
  marketContext?: MarketContextUiDto | null;
};

export type ProvenanceField<T> = {
  value: T;
  provenance: DataProvenance;
};

export type EvidenceChipDto = {
  id: string;
  label: string;
  display: string;
  provenance: DataProvenance;
  /** Optional tooltip detail (e.g. rollup accumulation note). */
  hint?: string;
};

export type VerdictDto = {
  uxLevel: ProvenanceField<VerdictUxLevel>;
  persistedLevel: ProvenanceField<DailyTradingDecisionLevel>;
  headline: ProvenanceField<string>;
  /** Clarifies UX headline vs persisted book stance (Batch F). */
  subtitle: ProvenanceField<string>;
  persistedLevelNote: ProvenanceField<string>;
  explanation: ProvenanceField<string>;
  allocation: ProvenanceField<string>;
  perTradeGuidance: ProvenanceField<string>;
  confidenceBand: ProvenanceField<ConfidenceBand>;
  gate1Resolution: Gate1Resolution;
};

export type OpportunityCandidateDto = {
  candidateId: string;
  symbol: string;
  quality: "A" | "B";
  ladderStage: SetupLadderStage;
  healthLevel: SetupHealthLevelValue;
  healthSummary: string | null;
  primaryReasons: string[];
  rankSummary: string | null;
  /** RS vs VNINDEX diagnostic (Batch D1); null when not computed or unavailable. */
  rsDiagnostic: RsDiagnosticUi | null;
  actionHint: string;
  provenance: DataProvenance;
  /** Gate 2 rank score at time of scan — same value backing rankSummary's text. */
  rankScore: number;
};

export type OpportunityNearMissDto = {
  symbol: string;
  terminalCategory: string;
  terminalCode: string | null;
  ladderStage: SetupLadderStage;
  executionStatus: ReturnType<typeof computeClosestExecutionStatus>;
  /** Trader-facing diagnostic label (not trade READY). */
  executionStatusLabel: string;
  waitFor: string;
  distanceToZonePct: number | null;
  rsDiagnostic: RsDiagnosticUi | null;
  actionHint: string;
  provenance: DataProvenance;
  /**
   * Gate 2 "how close to valid" pipeline-depth score (stageRank*100 + reasonLineCount).
   * NOT the same field as `OpportunityCandidateDto.rankScore` — INVALID-quality
   * evaluations always have `rankScore` hardcoded to 0 (see gate2/breakout-pullback.ts
   * `invalidBase()`), so near-miss rows must rank on `partialPipelineScore` instead.
   */
  partialPipelineScore: number;
};

export type OpportunityBoardDto = {
  mode: "candidates" | "near_miss" | "empty";
  candidates: OpportunityCandidateDto[];
  nearMiss: OpportunityNearMissDto[];
  emptyReason: string | null;
};

export type LadderRowDto = {
  symbol: string;
  ladderStage: SetupLadderStage;
  quality: string;
  healthLevel: string;
  provenance: DataProvenance;
};

/** Ordered pipeline stages for the setup quality ladder panel (S5). */
export const SETUP_LADDER_STAGE_ORDER: SetupLadderStage[] = [
  "tier_a",
  "tier_b",
  "watch",
  "extended",
  "invalid",
  "avoid",
];

export type LadderStageGroupDto = {
  stage: SetupLadderStage;
  label: string;
  subtitle: string;
  count: number;
  sampleSymbols: string[];
  provenance: DataProvenance;
};

export type SetupQualityLadderDto = {
  stages: LadderStageGroupDto[];
  /** Sum of per-stage counts (each symbol counted once in one stage). */
  totalClassified: number;
  /** Plain-language "what happened today" lead line — see buildScanPulseSummary. */
  summary: string;
};

export type BestSetupsPanelMode = "full_table" | "compact_empty";

export type BestSetupsPanelPresentation = {
  mode: BestSetupsPanelMode;
  emptyTitle: string;
  emptyReason: string;
};

export type TomorrowPlanDto = {
  watchSymbols: ProvenanceField<string[]>;
  /** Set when watch list is empty — honest fallback copy (derived/static). */
  watchNote: ProvenanceField<string | null>;
  /** Per-symbol reason, keyed by symbol — same reason text already shown on
   *  the Opportunity board / near-miss cards above, reused here instead of
   *  discarded when the symbol gets flattened into watchSymbols. */
  watchReasons: Record<string, string>;
  triggerLine: ProvenanceField<string>;
  avoidLine: ProvenanceField<string>;
};

export type ActionableBlockerDto = {
  severity: BlockerSeverity;
  title: string;
  /** Plain-language meaning (trader copy mapped from scanner category). */
  meaning: string;
  count: number;
  sampleSymbols: string[];
  waitFor: string;
  provenance: DataProvenance;
};

export type ActionableDiagnosticsDto = {
  blockers: ActionableBlockerDto[];
  maxShown: number;
  emptyReason: string | null;
};

export type DecisionCockpitDto = {
  verdict: VerdictDto;
  /** Gate 2 qualified vs Gate 1 surfaced counts from latest scan row. */
  gateFunnel: GateFunnelSnapshot | null;
  evidence: EvidenceChipDto[];
  opportunity: OpportunityBoardDto;
  ladder: LadderRowDto[];
  /** Grouped pipeline counts + sample symbols (S5). */
  setupQualityLadder: SetupQualityLadderDto;
  tomorrow: TomorrowPlanDto;
  /** Dashboard compact blockers (max 3); same source as `blockers`. */
  actionableDiagnostics: ActionableDiagnosticsDto;
  blockers: ActionableBlockerDto[];
  scanRunId: string | null;
  /** Diagnostic RS leaders that failed Gate 2 — separate from Tier A/B opportunity board. */
  rsNearMissWatchlist: RsNearMissWatchlistPanelDto;
};

const LADDER_STAGE_UI: Record<SetupLadderStage, { label: string; subtitle: string }> = {
  tier_a: { label: "Hạng A", subtitle: "Có thể giao dịch" },
  tier_b: { label: "Hạng B", subtitle: "Khối lượng giảm" },
  watch: { label: "Theo dõi", subtitle: "Suýt đạt" },
  extended: { label: "Đã mở rộng", subtitle: "Mã tốt, điểm vào xấu" },
  invalid: { label: "Không hợp lệ", subtitle: "Vi phạm quy tắc" },
  avoid: { label: "Tránh", subtitle: "Rủi ro quá cao" },
};

/** Trader-facing ladder stage label (shared with dashboard panels). */
export function formatSetupLadderStageLabel(stage: SetupLadderStage): string {
  return LADDER_STAGE_UI[stage]?.label ?? stage;
}

/** Trader-facing severity group for dashboard blockers. */
export function formatBlockerSeverity(severity: BlockerSeverity): string {
  switch (severity) {
    case "market_off":
      return "Thị trường bất lợi";
    case "structure_broken":
      return "Vỡ cấu trúc";
    case "extension":
      return "Mở rộng / đuổi giá";
    case "timing":
      return "Thời điểm / chờ";
    default:
      return "Dữ liệu / thanh khoản";
  }
}

const EXTENSION_FLAGS: SetupHealthFlag[] = ["EXTENDED", "TOO_EXTENDED", "CHASE"];
const EXTENSION_CATEGORIES = new Set(["extension_cap", "volume_ratio"]);

export function mapDecisionLevelToUxVerdict(
  level: DailyTradingDecisionLevel
): VerdictUxLevel {
  if (level === "NORMAL") return "TRADE";
  return level;
}

const GATE1_SEVERITY: Record<Gate1Level, number> = { PASS: 0, WARNING: 1, FAIL: 2 };

/** Higher-severity (more cautious) of two Gate 1 levels. */
function worseGate1Level(a: Gate1Level, b: Gate1Level): Gate1Level {
  return GATE1_SEVERITY[a] >= GATE1_SEVERITY[b] ? a : b;
}

export function resolveCanonicalGate1(input: {
  scanGate1: Gate1Level | null;
  liveRegimeGate1: Gate1Level;
}): Gate1Resolution {
  const { scanGate1, liveRegimeGate1 } = input;
  if (scanGate1 != null) {
    const mismatch = scanGate1 !== liveRegimeGate1;
    const canonical = worseGate1Level(scanGate1, liveRegimeGate1);
    const liveOverrideApplied = canonical !== scanGate1;
    return {
      canonical,
      source: "scan_run",
      scanGate1,
      liveRegimeGate1,
      mismatch,
      liveOverrideApplied,
      note: liveOverrideApplied
        ? "Chế độ trực tiếp xấu hơn Gate 1 tại thời điểm quét — phán quyết bị hạ theo dữ liệu trực tiếp; quyết định quét đã lưu chỉ hiển thị để tham khảo."
        : mismatch
          ? "Phán quyết dùng Gate 1 tại thời điểm quét; chế độ trực tiếp có khác nhưng không xấu hơn — xem các chip bằng chứng."
          : "Phán quyết dùng Gate 1 tại thời điểm quét (khớp với trang Thiết lập).",
    };
  }
  return {
    canonical: liveRegimeGate1,
    source: "live_regime",
    scanGate1: null,
    liveRegimeGate1,
    mismatch: false,
    liveOverrideApplied: false,
    note: "Chưa có lần quét hằng ngày — phán quyết chỉ dùng chế độ VNINDEX trực tiếp.",
  };
}

export function resolveSetupLadderStage(
  candidate: DecisionCockpitCandidateSnapshot
): SetupLadderStage {
  /** No bar data to evaluate — never eligible for Tier A/B, treat like an invalid setup. */
  if (candidate.healthLevel === "NO_DATA") return "invalid";
  if (candidate.healthLevel === "DEAD") return "invalid";
  if (candidate.healthLevel === "AT_RISK") return "avoid";
  if (candidate.healthFlags.some((f) => EXTENSION_FLAGS.includes(f))) return "extended";
  if (
    candidate.quality === "A" &&
    candidate.lifecycleSortLabel === "READY" &&
    candidate.healthLevel === "HEALTHY"
  ) {
    return "tier_a";
  }
  if (candidate.quality === "B" && candidate.lifecycleSortLabel === "READY") {
    return "tier_b";
  }
  return "watch";
}

function resolveNearMissLadderStage(
  row: Gate2ClosestSymbolRow,
  status: ReturnType<typeof computeClosestExecutionStatus>
): SetupLadderStage {
  if (status === "INVALID" || isStructureBrokenCategory(row.terminalCategory)) {
    return "invalid";
  }
  if (row.terminalCategory === "extension_cap") return "extended";
  return "watch";
}

function classifyBlockerSeverity(category: string, gate1: Gate1Level): BlockerSeverity {
  if (gate1 === "FAIL") return "market_off";
  if (isStructureBrokenCategory(category)) return "structure_broken";
  if (EXTENSION_CATEGORIES.has(category)) return "extension";
  if (
    category === "insufficient_bars" ||
    category === "stale_or_session_mismatch" ||
    category === "volume_median_bad"
  ) {
    return "info";
  }
  return "timing";
}

/**
 * True when a newer trading session's data has been imported since this scan
 * ran — i.e. the scan itself is behind the latest available session. Session
 * dates (`YYYY-MM-DD`) are compared, not wall-clock hours, so a Friday-evening
 * scan viewed Monday morning is NOT stale by this measure (no newer session
 * existed yet). A weekend/holiday gap alone never trips this.
 */
export function isNewSessionAvailableSinceScan(
  scanRunAt: Date | null,
  latestAvailableSessionDate: string | null
): boolean {
  if (scanRunAt == null || latestAvailableSessionDate == null) return false;
  const scanDay = scanRunAt.toISOString().slice(0, 10);
  return latestAvailableSessionDate > scanDay;
}

/**
 * Absolute failsafe only — deliberately long enough to span the longest
 * realistic VN market closure (Tet, ~9 calendar days) without false-flagging
 * a legitimate holiday gap. `isNewSessionAvailableSinceScan` is the primary
 * staleness signal; this only catches a pipeline that's been silently broken
 * far longer than any holiday would explain.
 */
export const ABSOLUTE_STALE_FAILSAFE_DAYS = 10;

function isScanOlderThanFailsafe(now: Date, scanRunAt: Date | null): boolean {
  if (scanRunAt == null) return false;
  const ageDays = (now.getTime() - scanRunAt.getTime()) / (1000 * 60 * 60 * 24);
  return ageDays > ABSOLUTE_STALE_FAILSAFE_DAYS;
}

export function computeConfidenceBand(params: {
  hasScan: boolean;
  freshness: MarketFreshnessDto;
  gate1: Gate1Level;
  surfacedCount: number;
  now: Date;
  scanRunAt: Date | null;
}): ConfidenceBand {
  const { hasScan, freshness, gate1, surfacedCount, now, scanRunAt } = params;

  if (!hasScan || freshness.staleFlags.some((f) => f.severity === "error")) {
    return "low";
  }

  const latestAvailableSession = [freshness.benchmarkDate, freshness.equityMaxDate]
    .filter((d): d is string => d != null)
    .sort()
    .pop() ?? null;
  const scanStale =
    isNewSessionAvailableSinceScan(scanRunAt, latestAvailableSession) ||
    isScanOlderThanFailsafe(now, scanRunAt);

  const weakSessionCoverage =
    freshness.scanSessionCoverage?.weakCoverage === true ||
    freshness.staleFlags.some((f) => f.code === "scan_weak_session_coverage");

  // "info"-severity stale flags are cosmetic/observational, not safety-critical —
  // only "warning"/"error" flags should be able to force "low" (which gates
  // trade recommendations via canShowGo / buildRecommendedPositionSizing).
  // "error" flags already force "low" above; this also covers "warning".
  const hasBlockingStaleFlag = freshness.staleFlags.some(
    (f) => f.severity === "warning" || f.severity === "error"
  );

  if (
    freshness.delayedBackdrop ||
    hasBlockingStaleFlag ||
    scanStale ||
    gate1 === "FAIL" ||
    weakSessionCoverage
  ) {
    return "low";
  }

  if (
    !freshness.delayedBackdrop &&
    !hasBlockingStaleFlag &&
    gate1 === "PASS" &&
    surfacedCount > 0
  ) {
    return "high";
  }

  return "medium";
}

/**
 * Fail-closed: when the live regime is worse than what was persisted at scan
 * time (`gate1.liveOverrideApplied`), recompute from the live-worsened Gate 1
 * instead of trusting the persisted (now-stale-optimistic) decision. We only
 * ever override toward a MORE conservative outcome — see `resolveCanonicalGate1`.
 */
export function resolveDecision(
  scanNotes: DailyScanGate2Notes | null,
  gate1: Gate1Resolution,
  latestScan: DecisionCockpitScanSnapshot | null
): DailyTradingDecision {
  if (gate1.liveOverrideApplied) {
    const recomputed = computeDailyTradingDecision({
      gate1Level: gate1.canonical,
      candidateCountA: latestScan?.candidateCountA ?? 0,
      candidateCountB: latestScan?.candidateCountB ?? 0,
    });
    const persisted = scanNotes?.decision;
    return {
      ...recomputed,
      explanation: persisted
        ? `${recomputed.explanation} Chế độ trực tiếp bị hạ so với quyết định tại thời điểm quét (trước đó là ${persisted.level} ${persisted.allocation}).`
        : recomputed.explanation,
    };
  }
  if (scanNotes?.decision) return scanNotes.decision;
  if (latestScan) {
    return computeDailyTradingDecision({
      gate1Level: gate1.canonical,
      candidateCountA: latestScan.candidateCountA,
      candidateCountB: latestScan.candidateCountB,
    });
  }
  return {
    level: "NO_TRADE",
    allocation: "0%",
    explanation: "Chưa có lần quét nào.",
  };
}

/**
 * The decision as it was actually persisted at scan time (or would have been,
 * from the scan-time Gate 1) — deliberately NEVER recomputed from the live
 * override. `resolveDecision` above intentionally swaps in the live-worsened
 * decision as the ACTIVE one (drives headline/uxLevel/allocation), which means
 * it can no longer be used for the "Persisted stance: ..." reference copy —
 * that copy exists specifically to let the trader compare "what the scan
 * said" against "what's active now", so it must reflect the scan-time value
 * even when a live override is in effect. Bug found in acceptance audit:
 * before this function existed, `persistedLevel`/`persistedLevelNote` silently
 * echoed the overridden value instead, making the "Persisted stance" line
 * misreport NO_TRADE when the scan had actually persisted NORMAL/TRADE.
 */
function resolvePersistedDecision(
  scanNotes: DailyScanGate2Notes | null,
  gate1: Gate1Resolution,
  latestScan: DecisionCockpitScanSnapshot | null
): DailyTradingDecision {
  if (scanNotes?.decision) return scanNotes.decision;
  if (latestScan) {
    return computeDailyTradingDecision({
      gate1Level: gate1.scanGate1 ?? gate1.liveRegimeGate1,
      candidateCountA: latestScan.candidateCountA,
      candidateCountB: latestScan.candidateCountB,
    });
  }
  return {
    level: "NO_TRADE",
    allocation: "0%",
    explanation: "Chưa có lần quét nào.",
  };
}

function perTradeGuidanceForLevel(level: DailyTradingDecisionLevel): string {
  return level === "PROBE" ? "10–15% vốn" : level === "NORMAL" ? "10–20% vốn" : "Không có";
}

/**
 * Thời điểm bộ quét chạy (giờ Việt Nam, không giây) kèm phiên mà nó quét. Lần quét
 * chạy sau nửa đêm nên ngày chạy thường là hôm sau của phiên: ghi rõ cả hai để
 * không ai đọc ngày chạy thành ngày phiên.
 */
function scanRunDisplay(scanRunAt: string, expectedSessionDate: string | null | undefined): string {
  const ranAt = `Quét lúc ${fmtClock(scanRunAt).slice(0, 5)} ${fmtSessionDate(scanRunAt)}`;
  const session = expectedSessionDate ? fmtSessionDate(expectedSessionDate) : GAP;
  return session === GAP ? ranAt : `${ranAt} · cho phiên ${session}`;
}

/**
 * Tên mức Cổng 1 cho dòng "Nguồn số liệu". `displayGate1ScanLevel` cố ý giữ tiếng
 * Anh vì mã cũ so chuỗi theo nó, nên dòng hiển thị này có bảng tên riêng.
 */
function gate1EvidenceLabel(level: string): string {
  if (level === "PASS") return "Đạt";
  if (level === "WARNING") return "Cảnh báo";
  if (level === "FAIL") return "Không đạt";
  return displayGate1ScanLevel(level);
}

function buildEvidenceStack(
  gate1: Gate1Resolution,
  latestScan: DecisionCockpitScanSnapshot | null,
  liveRegime: DecisionCockpitRegimeSnapshot,
  freshness: MarketFreshnessDto,
  gateFunnel: GateFunnelSnapshot | null,
  marketContext?: MarketContextUiDto | null
): EvidenceChipDto[] {
  const chips: EvidenceChipDto[] = [
    {
      id: "gate1",
      label: "Cổng 1",
      display: gate1EvidenceLabel(gate1.canonical),
      provenance: gate1.source === "scan_run" ? "real" : "derived",
    },
  ];

  if (gate1.mismatch) {
    chips.push({
      id: "gate1_live",
      label: "Cổng 1 (trực tiếp)",
      display: gate1EvidenceLabel(gate1.liveRegimeGate1),
      provenance: "real",
    });
  }

  if (liveRegime.latestBar) {
    chips.push({
      id: "vnindex",
      label: "VN-Index",
      display: `${fmtNum(liveRegime.latestBar.close, 2)} · ${fmtSessionDate(liveRegime.latestBar.date)}`,
      provenance: "real",
    });
  }

  if (latestScan && gateFunnel) {
    chips.push(
      {
        id: "gate2_qualified",
        label: "Đạt Cổng 2",
        display: `A ${gateFunnel.qualifiedCountA} · B ${gateFunnel.qualifiedCountB} (trước chế độ)`,
        provenance: "real",
      },
      {
        id: "gate2_surfaced",
        label: "Đã lọc ra",
        display: `A ${gateFunnel.surfacedCountA} · B ${gateFunnel.surfacedCountB} (sau Cổng 1)`,
        provenance: "real",
      }
    );
    if (gateFunnel.suppressedTotal > 0) {
      chips.push({
        id: "gate2_suppressed",
        label: "Bị chặn",
        display:
          gateFunnel.suppressedCountB > 0
            ? `${gateFunnel.suppressedTotal} (gồm ${gateFunnel.suppressedCountB} Hạng B bị ẩn)`
            : String(gateFunnel.suppressedTotal),
        provenance: "derived",
      });
    }
    if (latestScan.universeScannedCount != null) {
      chips.push({
        id: "universe",
        label: "Vũ trụ đã quét",
        display: String(latestScan.universeScannedCount),
        provenance: "real",
      });
    }
  }

  chips.push(...buildMarketContextCockpitChips(marketContext));

  chips.push({
    id: "aligned",
    label: "Dữ liệu đồng bộ",
    display:
      freshness.delayedBackdrop || freshness.staleFlags.length > 0 ? "Cần xem cờ" : "Có",
    provenance: "derived",
  });

  if (freshness.scanRunAt) {
    chips.push({
      id: "scan_at",
      label: "Lần quét",
      display: scanRunDisplay(freshness.scanRunAt, freshness.scanSessionCoverage?.expectedSessionDate),
      provenance: "real",
    });
  }

  return chips;
}

function buildOpportunityBoard(
  candidates: DecisionCockpitCandidateSnapshot[],
  nearMiss: Gate2ClosestSymbolRow[],
  latestScan: DecisionCockpitScanSnapshot | null,
  rsDiagnosticsBySymbol?: Record<string, RsDiagnosticUi>
): OpportunityBoardDto {
  const rsFor = (symbol: string): RsDiagnosticUi | null =>
    rsDiagnosticsBySymbol?.[symbol] ?? null;
  const top = candidates.slice(0, 5);
  if (top.length > 0) {
    return {
      mode: "candidates",
      candidates: top.map((c) => {
        const ladder = resolveSetupLadderStage(c);
        const reasons = (Array.isArray(c.reasons) ? c.reasons : [])
          .slice(0, 2)
          .map((r) => String(r));
        const summary = c.healthSummary ?? healthFlagSummary(c.healthFlags);
        let actionHint = "Xem tại Thiết lập";
        if (ladder === "tier_a" || ladder === "tier_b") {
          actionHint =
            c.lifecycleSortLabel === "READY"
              ? "Ghi lệnh — đã xác nhận điểm vào"
              : "Chờ vùng vào lệnh";
        }
        return {
          candidateId: c.id,
          symbol: c.symbolKey,
          quality: c.quality,
          ladderStage: ladder,
          healthLevel: c.healthLevel,
          healthSummary: summary,
          primaryReasons: reasons,
          rankSummary: c.rankSummary,
          rankScore: c.rankScore,
          rsDiagnostic: rsFor(c.symbolKey),
          actionHint,
          provenance: "derived",
        };
      }),
      nearMiss: [],
      emptyReason: null,
    };
  }

  const nearRows = nearMiss.slice(0, 8);
  if (nearRows.length > 0) {
    return {
      mode: "near_miss",
      candidates: [],
      nearMiss: nearRows.map((row) => {
        const status = computeClosestExecutionStatus(
          row.terminalCategory,
          row.close,
          row.pullbackZoneLow,
          row.pullbackZoneHigh
        );
        const guide = rejectionBucketTraderGuide(row.terminalCategory);
        const dist = computeDistanceToPullbackZoneFrac(
          row.close,
          row.pullbackZoneLow,
          row.pullbackZoneHigh
        );
        return {
          symbol: row.symbol,
          terminalCategory: row.terminalCategory,
          terminalCode: row.terminalCode ?? null,
          ladderStage: resolveNearMissLadderStage(row, status),
          executionStatus: status,
          executionStatusLabel: displayNearMissDiagnosticStatus(status),
          waitFor: guide.waitFor,
          distanceToZonePct: Number.isFinite(dist) ? dist * 100 : null,
          rsDiagnostic: rsFor(row.symbol),
          actionHint: nearMissDiagnosticActionHint(status),
          provenance: "real",
          partialPipelineScore: row.partialPipelineScore,
        };
      }),
      emptyReason: null,
    };
  }

  return {
    mode: "empty",
    candidates: [],
    nearMiss: [],
    emptyReason: latestScan
      ? "Không có ứng viên nổi bật và không có xếp hạng suýt đạt trong ghi chú lần quét gần nhất."
      : "Chưa có lần quét hằng ngày.",
  };
}

function buildLadderRows(
  opportunity: OpportunityBoardDto,
  candidates: DecisionCockpitCandidateSnapshot[]
): LadderRowDto[] {
  if (opportunity.mode === "candidates") {
    return candidates.slice(0, 8).map((c) => ({
      symbol: c.symbolKey,
      ladderStage: resolveSetupLadderStage(c),
      quality: c.quality,
      healthLevel: c.healthLevel,
      provenance: "derived" as const,
    }));
  }
  return opportunity.nearMiss.map((n) => ({
    symbol: n.symbol,
    ladderStage: n.ladderStage,
    quality: "—",
    healthLevel: n.terminalCategory,
    provenance: "derived" as const,
  }));
}

function buildSetupQualityLadder(
  candidates: DecisionCockpitCandidateSnapshot[],
  nearMiss: Gate2ClosestSymbolRow[]
): SetupQualityLadderDto {
  const symbolsByStage = new Map<SetupLadderStage, string[]>();
  for (const stage of SETUP_LADDER_STAGE_ORDER) {
    symbolsByStage.set(stage, []);
  }

  for (const c of candidates) {
    const stage = resolveSetupLadderStage(c);
    const bucket = symbolsByStage.get(stage)!;
    if (!bucket.includes(c.symbolKey)) bucket.push(c.symbolKey);
  }

  for (const row of nearMiss) {
    const status = computeClosestExecutionStatus(
      row.terminalCategory,
      row.close,
      row.pullbackZoneLow,
      row.pullbackZoneHigh
    );
    const stage = resolveNearMissLadderStage(row, status);
    const bucket = symbolsByStage.get(stage)!;
    if (!bucket.includes(row.symbol)) bucket.push(row.symbol);
  }

  const stages: LadderStageGroupDto[] = SETUP_LADDER_STAGE_ORDER.map((stage) => {
    const symbols = symbolsByStage.get(stage) ?? [];
    return {
      stage,
      label: LADDER_STAGE_UI[stage].label,
      subtitle: LADDER_STAGE_UI[stage].subtitle,
      count: symbols.length,
      sampleSymbols: symbols.slice(0, 3),
      provenance: "derived",
    };
  });

  return {
    stages,
    totalClassified: stages.reduce((sum, s) => sum + s.count, 0),
    summary: buildScanPulseSummary(stages),
  };
}

/**
 * Plain-language "what happened today" lead line for the scan-pulse widget —
 * this is the actual payoff of the widget (a market-temperature read), with
 * the funnel/breakdown underneath as supporting detail, not the headline.
 */
function buildScanPulseSummary(stages: LadderStageGroupDto[]): string {
  const byStage = new Map(stages.map((s) => [s.stage, s.count]));
  const tierAB = (byStage.get("tier_a") ?? 0) + (byStage.get("tier_b") ?? 0);
  const watch = byStage.get("watch") ?? 0;
  const total = stages.reduce((sum, s) => sum + s.count, 0);

  if (tierAB > 0) {
    return `Ngày sôi động — ${tierAB} mã đạt Hạng A/B hôm nay.`;
  }
  if (watch > 0) {
    return `Ngày yên ắng — ${watch} mã đang theo dõi, chưa mã nào đạt Hạng A/B.`;
  }
  if (total === 0) {
    return "Không có ứng viên nào được phân loại trong lần quét gần nhất.";
  }
  return "Không có mã nào đạt Hạng A/B hoặc theo dõi hôm nay — xem chi tiết đầy đủ tại Thiết lập.";
}

/**
 * Best Setups table vs compact empty (S5 dedup with Opportunity preview).
 * Uses only setup row count + opportunity mode — no new queries.
 */
export function resolveBestSetupsPanelPresentation(params: {
  setupRowCount: number;
  opportunity: OpportunityBoardDto;
  latestScan: DecisionCockpitScanSnapshot | null;
  gateFunnel?: GateFunnelSnapshot | null;
}): BestSetupsPanelPresentation {
  if (params.setupRowCount > 0) {
    return {
      mode: "full_table",
      emptyTitle: "",
      emptyReason: "",
    };
  }

  const { opportunity, latestScan, gateFunnel = null } = params;

  function emptyBestSetupsCopy(extraNearMissHint: boolean): BestSetupsPanelPresentation {
    if (!latestScan) {
      return {
        mode: "compact_empty",
        emptyTitle: "Không có thiết lập breakout-pullback đã xác thực hôm nay",
        emptyReason: "Chưa có lần quét hằng ngày — xem lại tại Thiết lập sau lần quét tiếp theo.",
      };
    }
    const funnelLine = gateFunnel
      ? formatGateFunnelSummaryLine(gateFunnel)
      : `Đã lọc ra sau Gate 1: ${latestScan.candidateCountSurfaced} (Đạt Gate 2 A ${latestScan.candidateCountA} · B ${latestScan.candidateCountB} trước bộ lọc chế độ).`;
    const nearHint = extraNearMissHint
      ? " Các dòng suýt đạt chỉ là chẩn đoán Gate 2 — không phải tín hiệu giao dịch."
      : " Xem bảng suýt đạt / bị loại để có thêm bối cảnh quan sát.";
    return {
      mode: "compact_empty",
      emptyTitle: "Không có thiết lập breakout-pullback đã xác thực hôm nay",
      emptyReason: [
        "Không có dòng SetupCandidate nào nổi bật cho bảng chi tiết trong lần chạy này.",
        funnelLine,
        nearHint,
      ].join(" "),
    };
  }

  if (opportunity.mode === "near_miss") {
    return emptyBestSetupsCopy(true);
  }

  if (opportunity.mode === "candidates") {
    return {
      mode: "compact_empty",
      emptyTitle: "Không có thiết lập breakout-pullback đã xác thực hôm nay",
      emptyReason:
        "Các mã nổi bật đã hiện ở phần xem trước Cơ hội — chưa mã nào được chấm điểm cho bảng chi tiết này.",
    };
  }

  return emptyBestSetupsCopy(false);
}

function buildActionableBlockers(
  scanNotes: DailyScanGate2Notes | null,
  gate1: Gate1Level,
  max = 3
): ActionableBlockerDto[] {
  const buckets = Object.entries(scanNotes?.topRejectionCategories ?? {}).sort(
    (a, b) => b[1] - a[1]
  );

  const blockers: ActionableBlockerDto[] = [];

  if (gate1 === "FAIL") {
    blockers.push({
      severity: "market_off",
      title: "Gate 1 — nền thị trường bất lợi",
      meaning: "Bộ lọc xu hướng chỉ số không đạt — không mở lệnh swing mua mới.",
      count: 0,
      sampleSymbols: [],
      waitFor: "Chờ chế độ VNINDEX cải thiện trước khi nhận thêm rủi ro swing mới.",
      provenance: "derived",
    });
  }

  for (const [category, count] of buckets) {
    const guide = rejectionBucketTraderGuide(category);
    blockers.push({
      severity: classifyBlockerSeverity(category, gate1),
      title: rejectionBucketLabel(category),
      meaning: guide.meaning,
      count,
      sampleSymbols: (scanNotes?.rejectionSymbolsByCategory?.[category] ?? []).slice(0, 3),
      waitFor: guide.waitFor,
      provenance: "real",
    });
  }

  const severityOrder: Record<BlockerSeverity, number> = {
    market_off: 0,
    structure_broken: 1,
    extension: 2,
    timing: 3,
    info: 4,
  };

  return blockers
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || b.count - a.count)
    .slice(0, max);
}

function buildTomorrowPlan(
  ux: VerdictUxLevel,
  decision: DailyTradingDecision,
  opportunity: OpportunityBoardDto,
  watchlist: DecisionCockpitWatchSnapshot[],
  blockers: ActionableBlockerDto[]
): TomorrowPlanDto {
  const watchSymbols: string[] = [];
  const watchReasons: Record<string, string> = {};
  for (const c of opportunity.candidates) {
    watchSymbols.push(c.symbol);
    watchReasons[c.symbol] = c.primaryReasons[0] ?? c.healthSummary ?? c.actionHint;
  }
  for (const n of opportunity.nearMiss) {
    if (!watchSymbols.includes(n.symbol)) watchSymbols.push(n.symbol);
    watchReasons[n.symbol] = n.waitFor;
  }
  for (const w of watchlist.slice(0, 5)) {
    if (!watchSymbols.includes(w.symbol)) watchSymbols.push(w.symbol);
    if (!watchReasons[w.symbol]) {
      watchReasons[w.symbol] = "Đang trong danh sách theo dõi — chưa có chẩn đoán Gate 2 mới trong phiên này.";
    }
  }

  const triggerParts: string[] = [];
  if (opportunity.mode === "near_miss" && opportunity.nearMiss[0]) {
    const first = opportunity.nearMiss[0];
    triggerParts.push(`${first.symbol}: ${first.waitFor}`);
  } else if (opportunity.candidates[0]) {
    const c = opportunity.candidates[0];
    triggerParts.push(`${c.symbol}: ${c.actionHint}`);
  } else {
    triggerParts.push("Chờ lần quét tiếp theo có Gate 1 PASS và Hạng A/B nổi bật.");
  }

  const avoidParts: string[] = [];
  if (ux === "NO_TRADE") {
    avoidParts.push(`Không rủi ro swing mới — giới hạn sổ lệnh ${decision.allocation}.`);
  }
  const topExtension = blockers.find((b) => b.severity === "extension");
  if (topExtension) {
    avoidParts.push(`Tránh đuổi giá: ${topExtension.title} (${topExtension.count} mã).`);
  }

  let watchNote: string | null = null;
  if (watchSymbols.length === 0) {
    if (opportunity.mode === "near_miss") {
      watchNote = null;
    } else if (opportunity.mode === "candidates") {
      watchNote = "Tập trung vào các mã Hạng A/B đã nổi bật ở trên; thêm mã theo dõi thủ công từ Thiết lập nếu cần.";
    } else {
      watchNote =
        "Không có mã suýt đạt nổi bật trong lần quét gần nhất; xem /setups để có chẩn đoán đường ống đầy đủ.";
    }
  }

  return {
    watchSymbols: { value: watchSymbols.slice(0, 8), provenance: "derived" },
    watchNote: { value: watchNote, provenance: watchNote ? "static_copy" : "derived" },
    watchReasons,
    triggerLine: { value: triggerParts.join(" "), provenance: "derived" },
    avoidLine: { value: avoidParts.join(" ") || "Theo đúng giới hạn phán quyết.", provenance: "derived" },
  };
}

/**
 * Server-side view model for the proposed Decision Cockpit dashboard.
 * Pure function — callers pass data already loaded by RSC (no Prisma here).
 */
export function buildDecisionCockpitDto(input: DecisionCockpitInput): DecisionCockpitDto {
  const now = input.now ?? new Date();
  const gate1 = resolveCanonicalGate1({
    scanGate1: input.latestScan?.gate1Level ?? null,
    liveRegimeGate1: input.liveRegime.level,
  });

  const decision = resolveDecision(input.scanNotes, gate1, input.latestScan);
  const persistedDecision = resolvePersistedDecision(input.scanNotes, gate1, input.latestScan);
  const gateFunnel = input.latestScan
    ? computeGateFunnelSnapshot(input.latestScan, gate1.canonical)
    : null;
  const ux = mapDecisionLevelToUxVerdict(decision.level);
  const verdictCopy = buildVerdictUxCopy({
    uxLevel: ux,
    persistedLevel: persistedDecision.level,
    gate1: gate1.canonical,
    funnel: gateFunnel ?? {
      gate1Level: gate1.canonical,
      qualifiedCountA: 0,
      qualifiedCountB: 0,
      qualifiedTotal: 0,
      surfacedCountA: 0,
      surfacedCountB: 0,
      surfacedTotal: 0,
      suppressedCountA: 0,
      suppressedCountB: 0,
      suppressedTotal: 0,
    },
  });

  let explanation = decision.explanation;
  if (input.freshness.scanSessionCoverage?.weakCoverage) {
    explanation = `${explanation} Session coverage is weak — treat counts and setups cautiously until bars align.`;
  }
  if (gate1.canonical === "WARNING" && gateFunnel && gateFunnel.suppressedCountB > 0) {
    explanation = `${explanation} Tier B (${gateFunnel.suppressedCountB}) qualified Gate 2 but is hidden while Gate 1 is cautious.`;
  }

  const confidence = computeConfidenceBand({
    hasScan: input.latestScan != null,
    freshness: input.freshness,
    gate1: gate1.canonical,
    surfacedCount: input.latestScan?.candidateCountSurfaced ?? 0,
    now,
    scanRunAt: input.latestScan?.runAt ?? null,
  });

  const nearMiss = input.scanNotes?.closestToValidSymbols ?? [];
  const opportunity = buildOpportunityBoard(
    input.surfacedCandidates,
    nearMiss,
    input.latestScan,
    input.rsDiagnosticsBySymbol
  );
  const setupQualityLadder = buildSetupQualityLadder(
    input.surfacedCandidates,
    nearMiss
  );
  const blockers = buildActionableBlockers(input.scanNotes, gate1.canonical);

  const verdict: VerdictDto = {
    uxLevel: { value: ux, provenance: "derived" },
    persistedLevel: {
      value: persistedDecision.level,
      provenance: input.scanNotes?.decision ? "real" : "derived",
    },
    headline: {
      value: verdictCopy.headline,
      provenance: "derived",
    },
    subtitle: {
      value: verdictCopy.subtitle,
      provenance: "static_copy",
    },
    persistedLevelNote: {
      value: verdictCopy.persistedLevelNote,
      provenance: "derived",
    },
    explanation: {
      value: explanation,
      provenance: input.scanNotes?.decision ? "real" : "derived",
    },
    allocation: { value: decision.allocation, provenance: "real" },
    perTradeGuidance: {
      value: perTradeGuidanceForLevel(decision.level),
      provenance: "static_copy",
    },
    confidenceBand: { value: confidence, provenance: "derived" },
    gate1Resolution: gate1,
  };

  const tomorrow = buildTomorrowPlan(ux, decision, opportunity, input.watchlist, blockers);

  return {
    verdict,
    gateFunnel,
    evidence: buildEvidenceStack(
      gate1,
      input.latestScan,
      input.liveRegime,
      input.freshness,
      gateFunnel,
      input.marketContext
    ),
    opportunity,
    ladder: buildLadderRows(opportunity, input.surfacedCandidates),
    setupQualityLadder,
    tomorrow,
    actionableDiagnostics: {
      blockers,
      maxShown: 3,
      emptyReason:
        blockers.length === 0
          ? input.latestScan
            ? "Không có nhóm lý do bị loại Gate 2 trong ghi chú lần quét gần nhất."
            : "Chạy lần quét hằng ngày để có rào cản cần xử lý."
          : null,
    },
    blockers,
    scanRunId: input.latestScan?.id ?? null,
    rsNearMissWatchlist:
      input.rsNearMissWatchlist ?? buildRsNearMissWatchlistPanel([]),
  };
}
