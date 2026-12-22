import type { PrismaClient } from "@/generated/prisma/client";
import type { MarketDataAlignmentAnalysis } from "@/lib/market/market-data-alignment";
import { analyzeMarketDataAlignment } from "@/lib/market/market-data-alignment";
import {
  fetchMarketSessionSnapshot,
  type MarketSessionSnapshot,
} from "@/lib/market/market-session-snapshot";
import { isBenchmarkStaleVsEquity } from "@/lib/market/market-data-freshness-report";
import type { ScanSessionCoverage } from "@/lib/scanner/scan-session-coverage";
import { buildSessionLag, type SessionLagDto } from "@/lib/market/session-lag";
import {
  VN_MARKET_HOLIDAYS,
  VN_MARKET_HOLIDAYS_FROM,
  VN_MARKET_HOLIDAYS_TO,
} from "@/lib/market/vn-market-holidays";

export type MarketFreshnessStaleSeverity = "info" | "warning" | "error";

export type MarketFreshnessStaleFlag = {
  code: string;
  severity: MarketFreshnessStaleSeverity;
  message: string;
};

/**
 * Data timing mode — always "eod" today: the entire import → scan pipeline
 * runs once daily, after VN cash-session close (production-bar-import.yml
 * cron: Mon-Fri after ATC), from `StockDailyBar`/`IndexDailyBar` daily bars.
 * There is no intraday/realtime feed anywhere in this app to be "delayed"
 * relative to — "delayed"/"realtime" are placeholders for if one is ever
 * added; do not infer either from the current data without a real source.
 */
export type MarketDataTimingMode = "eod" | "delayed" | "realtime";

/** Normalized market freshness contract for Dashboard / Setups / Trades (P1 foundation). */
export type MarketFreshnessDto = {
  /** VNINDEX latest EOD session (UTC calendar day `YYYY-MM-DD`). */
  benchmarkDate: string | null;
  /** Max `stock_daily_bars.date` in DB (UTC calendar day). */
  equityMaxDate: string | null;
  /** Latest `daily_scan_runs.runAt` ISO timestamp, or null when no runs. */
  scanRunAt: string | null;
  /** True when benchmark is behind equity and/or scan notes flagged delayed backdrop. */
  delayedBackdrop: boolean;
  staleFlags: MarketFreshnessStaleFlag[];
  /** From latest scan `notes.sessionCoverage` when available. */
  scanSessionCoverage: ScanSessionCoverage | null;
  /** See `MarketDataTimingMode` — always "eod" in this app today. */
  dataTimingMode: MarketDataTimingMode;
  /**
   * Sessions the stored bars are behind the session that should already be
   * imported (see `session-lag.ts`). Null when the caller passed no `now`.
   * Informational: it adds no stale flag, so nothing that reads `staleFlags`
   * (cockpit verdict, sizing) changes behaviour.
   */
  sessionLag: SessionLagDto | null;
};

function isoDayUtc(d: Date | null): string | null {
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

function staleFlagsFromAlignment(
  alignment: MarketDataAlignmentAnalysis
): MarketFreshnessStaleFlag[] {
  const flags: MarketFreshnessStaleFlag[] = [];
  for (const issue of alignment.issues) {
    switch (issue) {
      case "benchmark_missing":
        flags.push({
          code: issue,
          severity: "error",
          message:
            "Chưa có dữ liệu EOD của VNINDEX — hãy nhập dữ liệu chỉ số theo ngày trước khi tin tưởng Gate 1.",
        });
        break;
      case "benchmark_behind_equity":
        flags.push({
          code: issue,
          severity: "warning",
          message:
            "Phiên nến cổ phiếu mới nhất trong DB mới hơn ngày phiên VNINDEX đã lưu.",
        });
        break;
      case "scan_runtime_after_benchmark_session":
        flags.push({
          code: issue,
          severity: "warning",
          message:
            "Lượt quét gần nhất hoàn tất sau phiên VNINDEX đã lưu — bối cảnh thị trường có thể bị trễ.",
        });
        break;
      default:
        flags.push({
          code: issue,
          severity: "info",
          message: `Vấn đề đồng bộ dữ liệu thị trường: ${issue}`,
        });
    }
  }
  return flags;
}

function staleFlagsFromScanSessionCoverage(
  coverage: ScanSessionCoverage | null | undefined
): MarketFreshnessStaleFlag[] {
  if (!coverage?.weakCoverage) return [];
  return [
    {
      code: "scan_weak_session_coverage",
      severity: "warning",
      message:
        coverage.operatorWarning ??
        "Độ phủ dữ liệu cho phiên dự kiến còn yếu. Kết quả quét có thể chưa đầy đủ vì nhiều mã đang có dữ liệu cũ.",
    },
  ];
}

/**
 * Wall-clock staleness. Every other check here compares stored dates with each
 * other, so an import that stops altogether leaves them all "aligned": from
 * 2026-11-09 to 2026-12-08 the import failed daily and nothing on screen said so.
 *
 * Counted in Mon–Fri days after the latest VNINDEX session, in Vietnam time. The
 * import runs once each evening, so 1 is normal (the next session is not imported
 * yet). Exchange holidays are not modelled: a Tết closure can reach the warning
 * level, which the message says.
 */
export const DATA_STALL_WARNING_WEEKDAYS = 3;
export const DATA_STALL_ERROR_WEEKDAYS = 6;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Mon–Fri days strictly after `sessionDay` (YYYY-MM-DD) up to and including today in Vietnam. */
export function weekdaysSinceSession(sessionDay: string, now: Date): number {
  const todayVn = new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
  const cursor = new Date(`${sessionDay}T00:00:00.000Z`);
  const end = new Date(`${todayVn}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime()) || cursor >= end) return 0;
  let n = 0;
  // Bounded: a year of days is far past the error threshold.
  for (let i = 0; i < 400 && cursor < end; i++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return n;
}

function fmtDayVi(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

export function dataStallFlag(
  benchmarkDay: string | null,
  now: Date
): MarketFreshnessStaleFlag | null {
  if (!benchmarkDay) return null;
  const n = weekdaysSinceSession(benchmarkDay, now);
  if (n < DATA_STALL_WARNING_WEEKDAYS) return null;
  return {
    code: "data_import_stalled",
    severity: n >= DATA_STALL_ERROR_WEEKDAYS ? "error" : "warning",
    message:
      `Dữ liệu thị trường dừng ở phiên ${fmtDayVi(benchmarkDay)} — đã ${n} ngày làm việc ` +
      `chưa có phiên mới. Job nhập dữ liệu có thể đang lỗi (nếu đang nghỉ lễ thì bỏ qua).`,
  };
}

/**
 * Builds the canonical freshness DTO from an existing snapshot + alignment analysis.
 * Preserves `analyzeMarketDataAlignment` / `isBenchmarkStaleVsEquity` semantics.
 */
export function buildMarketFreshnessDto(params: {
  snapshot: MarketSessionSnapshot;
  alignment?: MarketDataAlignmentAnalysis;
  /** When set (from latest scan `notes.benchmarkBackdrop.delayedBackdrop`), OR-combined with alignment stale signals. */
  delayedBackdropFromScanNotes?: boolean;
  /** When set (from latest scan `notes.sessionCoverage`), adds weak-coverage warning flags. */
  scanSessionCoverage?: ScanSessionCoverage | null;
  /** Current time, for the wall-clock stall check. Omitted → no stall check (pure callers/tests). */
  now?: Date;
}): MarketFreshnessDto {
  const alignment =
    params.alignment ?? analyzeMarketDataAlignment(params.snapshot);

  const equityStale = isBenchmarkStaleVsEquity(
    params.snapshot.benchmarkSessionDate,
    params.snapshot.latestEquityBarSessionDate
  );

  const delayedFromAlignment =
    alignment.issues.includes("benchmark_behind_equity") ||
    alignment.issues.includes("scan_runtime_after_benchmark_session");

  const delayedBackdrop =
    params.delayedBackdropFromScanNotes === true ||
    equityStale ||
    delayedFromAlignment;

  const scanSessionCoverage = params.scanSessionCoverage ?? null;
  const alignmentFlags = staleFlagsFromAlignment(alignment);
  const coverageFlags = staleFlagsFromScanSessionCoverage(scanSessionCoverage);
  const benchmarkDate =
    alignment.benchmarkDay ?? isoDayUtc(params.snapshot.benchmarkSessionDate);
  const stall = params.now ? dataStallFlag(benchmarkDate, params.now) : null;
  // Stall first: when nothing is being imported, it is the cause of everything else.
  const staleFlags = [...(stall ? [stall] : []), ...alignmentFlags, ...coverageFlags];
  const equityMaxDate =
    alignment.equityDay ?? isoDayUtc(params.snapshot.latestEquityBarSessionDate);
  // A failed snapshot read gives null dates; that is a load error, not "no data".
  const sessionLag =
    params.now && !params.snapshot.error
      ? buildSessionLag({
          benchmarkSession: benchmarkDate,
          equitySession: equityMaxDate,
          now: params.now,
          calendar: {
            holidays: VN_MARKET_HOLIDAYS,
            from: VN_MARKET_HOLIDAYS_FROM,
            to: VN_MARKET_HOLIDAYS_TO,
          },
        })
      : null;

  return {
    benchmarkDate,
    equityMaxDate,
    scanRunAt: params.snapshot.latestScanRunAt?.toISOString() ?? null,
    delayedBackdrop,
    staleFlags,
    scanSessionCoverage,
    dataTimingMode: "eod",
    sessionLag,
  };
}

/** Loads snapshot from DB and returns the normalized freshness DTO (read-only). */
export async function fetchMarketFreshnessDto(
  prisma: PrismaClient,
  options?: {
    delayedBackdropFromScanNotes?: boolean;
    scanSessionCoverage?: ScanSessionCoverage | null;
    now?: Date;
  }
): Promise<MarketFreshnessDto> {
  const snapshot = await fetchMarketSessionSnapshot(prisma);
  return buildMarketFreshnessDto({
    snapshot,
    delayedBackdropFromScanNotes: options?.delayedBackdropFromScanNotes,
    scanSessionCoverage: options?.scanSessionCoverage,
    now: options?.now ?? new Date(),
  });
}
