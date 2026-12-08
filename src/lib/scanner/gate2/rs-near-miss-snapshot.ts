import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { EarlyEntryDisplayMetadata } from "@/lib/scanner/early-entry/types";
import { isEarlyEntryV1Enabled } from "@/lib/scanner/early-entry/feature-flag";
import { getExpectedLatestSessionFromIndexBars } from "@/lib/scanner/expected-session";
import {
  computeRsNearMissWatchlistFromDb,
  type ComputeRsNearMissWatchlistOptions,
  type RsNearMissWatchlistRow,
} from "./rs-near-miss-watchlist";

/**
 * Precomputed RS near-miss scan, one row per session (`rs_near_miss_snapshots`).
 *
 * The scan reads ~300 days of bars for every active symbol and evaluates each one,
 * which made /dashboard and /setups take 15–18 s per render. The daily-scan cron now
 * runs it once per session and stores the ranked rows; pages read them back and fall
 * back to the live scan whenever no stored row can be trusted for the session.
 *
 * Equivalence with the per-page live scan: the scan ranks every eligible symbol, then
 * `excludeSymbols` only removes rows and `limit` only slices. So one scan with no
 * exclusions, capped at {@link RS_NEAR_MISS_SNAPSHOT_ROW_CAP} rows, then filtered and
 * sliced per page ({@link applyRsNearMissOptions}) returns the same rows as scanning
 * with that page's options — as long as the cap leaves at least `limit` rows after
 * exclusion. Pages ask for ≤ 15 and exclude only Tier A/B symbols, which are never
 * near-miss rows (those require quality INVALID).
 */

/** Bump when the stored payload's shape or the scan's meaning changes; old rows are then ignored. */
export const RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION = 1;

/** Rows kept per session — the scan's own maximum `limit`. */
export const RS_NEAR_MISS_SNAPSHOT_ROW_CAP = 100;

export type RsNearMissScanResult = {
  expectedLatestSession: Date;
  tradabilityPassedCount: number;
  rows: RsNearMissWatchlistRow[];
  earlyEntryBySymbol?: Map<string, EarlyEntryDisplayMetadata | null>;
};

export type RsNearMissSnapshotPayload = {
  rows: RsNearMissWatchlistRow[];
  earlyEntry: Record<string, EarlyEntryDisplayMetadata | null> | null;
};

/** True when `value` holds a number JSON cannot round-trip (NaN, ±Infinity). */
function containsNonFiniteNumber(value: unknown): boolean {
  let found = false;
  JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === "number" && !Number.isFinite(v)) found = true;
    return v;
  });
  return found;
}

/**
 * Payload to store, or `null` when the result cannot be stored faithfully — JSON
 * would turn NaN/Infinity into `null`, and the page would then show a different
 * number than the live scan. A `null` here means "don't store; pages scan live".
 */
export function toRsNearMissSnapshotPayload(
  result: RsNearMissScanResult
): RsNearMissSnapshotPayload | null {
  const payload: RsNearMissSnapshotPayload = {
    rows: result.rows,
    earlyEntry: result.earlyEntryBySymbol
      ? Object.fromEntries(result.earlyEntryBySymbol)
      : null,
  };
  return containsNonFiniteNumber(payload) ? null : payload;
}

/** Minimal shape check on a stored payload; anything unexpected reads as a miss. */
export function parseRsNearMissSnapshotPayload(json: unknown): RsNearMissSnapshotPayload | null {
  if (typeof json !== "object" || json === null) return null;
  const { rows, earlyEntry } = json as { rows?: unknown; earlyEntry?: unknown };
  if (!Array.isArray(rows)) return null;
  for (const r of rows) {
    if (
      typeof r !== "object" ||
      r === null ||
      typeof (r as { symbol?: unknown }).symbol !== "string" ||
      typeof (r as { rs20SpreadPct?: unknown }).rs20SpreadPct !== "number"
    ) {
      return null;
    }
  }
  if (earlyEntry !== null && (typeof earlyEntry !== "object" || Array.isArray(earlyEntry))) {
    return null;
  }
  return {
    rows: rows as RsNearMissWatchlistRow[],
    earlyEntry: (earlyEntry ?? null) as RsNearMissSnapshotPayload["earlyEntry"],
  };
}

/** Rebuild a scan result from a stored payload. */
export function fromRsNearMissSnapshotPayload(params: {
  sessionDate: Date;
  tradabilityPassedCount: number;
  payload: RsNearMissSnapshotPayload;
}): RsNearMissScanResult {
  const { sessionDate, tradabilityPassedCount, payload } = params;
  return {
    expectedLatestSession: sessionDate,
    tradabilityPassedCount,
    rows: payload.rows,
    earlyEntryBySymbol: payload.earlyEntry
      ? new Map(Object.entries(payload.earlyEntry))
      : undefined,
  };
}

/**
 * Apply one page's `excludeSymbols` / `limit` to an unfiltered scan — the same
 * filter and clamp `computeRsNearMissWatchlistFromDb` applies, in the same order.
 */
export function applyRsNearMissOptions(
  universe: RsNearMissScanResult,
  options: ComputeRsNearMissWatchlistOptions = {}
): RsNearMissScanResult {
  const excludeSet = new Set(
    (options.excludeSymbols ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean)
  );
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const rows = universe.rows.filter((r) => !excludeSet.has(r.symbol)).slice(0, limit);

  let earlyEntryBySymbol: RsNearMissScanResult["earlyEntryBySymbol"];
  if (universe.earlyEntryBySymbol) {
    earlyEntryBySymbol = new Map();
    for (const r of rows) {
      if (universe.earlyEntryBySymbol.has(r.symbol)) {
        earlyEntryBySymbol.set(r.symbol, universe.earlyEntryBySymbol.get(r.symbol) ?? null);
      }
    }
  }

  return {
    expectedLatestSession: universe.expectedLatestSession,
    tradabilityPassedCount: universe.tradabilityPassedCount,
    rows,
    earlyEntryBySymbol,
  };
}

/** Stored scan for `sessionDate`, or `null` when there is none that matches this build. */
export async function readRsNearMissSnapshot(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<RsNearMissScanResult | null> {
  const row = await prisma.rsNearMissSnapshot.findUnique({ where: { sessionDate } });
  if (!row) return null;
  if (row.formatVersion !== RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION) return null;
  // The early-entry flag changes what the payload holds; a mismatch is a miss.
  if (row.earlyEntryEnabled !== isEarlyEntryV1Enabled()) return null;
  const payload = parseRsNearMissSnapshotPayload(row.payload);
  if (!payload) return null;
  return fromRsNearMissSnapshotPayload({
    sessionDate: row.sessionDate,
    tradabilityPassedCount: row.tradabilityPassedCount,
    payload,
  });
}

/**
 * Unfiltered scan for the expected session: the stored snapshot when one matches,
 * otherwise the live scan (slow, but never wrong for want of a cron run).
 */
export async function loadRsNearMissUniverse(
  prisma: PrismaClient
): Promise<RsNearMissScanResult & { source: "snapshot" | "live" }> {
  const session = await getExpectedLatestSessionFromIndexBars(prisma);
  if (session) {
    try {
      const stored = await readRsNearMissSnapshot(prisma, session);
      if (stored) return { ...stored, source: "snapshot" };
    } catch (e) {
      // A missing table (migration not yet applied) or a bad row must not break the
      // page — the live scan below is the same answer, only slower.
      console.error("[rs-near-miss-snapshot] read failed, scanning live:", e);
    }
  }
  const live = await computeRsNearMissWatchlistFromDb(prisma, {
    limit: RS_NEAR_MISS_SNAPSHOT_ROW_CAP,
  });
  return { ...live, source: "live" };
}

/** Whether a usable snapshot exists for the expected session (false on any read error). */
export async function hasRsNearMissSnapshotForExpectedSession(
  prisma: PrismaClient
): Promise<boolean> {
  try {
    const session = await getExpectedLatestSessionFromIndexBars(prisma);
    if (!session) return false;
    return (await readRsNearMissSnapshot(prisma, session)) !== null;
  } catch {
    return false;
  }
}

export type RefreshRsNearMissSnapshotResult =
  | { written: true; sessionDate: string; rows: number; elapsedMs: number }
  | { written: false; reason: string; elapsedMs: number };

/**
 * Run the scan for the current expected session and store it (overwriting any row
 * for that session, so a re-import of the same day refreshes it). Never throws: a
 * failure leaves pages on the live-scan fallback.
 */
export async function refreshRsNearMissSnapshot(
  prisma: PrismaClient
): Promise<RefreshRsNearMissSnapshotResult> {
  const started = Date.now();
  try {
    const result = await computeRsNearMissWatchlistFromDb(prisma, {
      limit: RS_NEAR_MISS_SNAPSHOT_ROW_CAP,
    });
    const payload = toRsNearMissSnapshotPayload(result);
    if (!payload) {
      return {
        written: false,
        reason: "non-finite number in scan result; pages will scan live",
        elapsedMs: Date.now() - started,
      };
    }
    const data = {
      computedAt: new Date(),
      formatVersion: RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION,
      earlyEntryEnabled: isEarlyEntryV1Enabled(),
      tradabilityPassedCount: result.tradabilityPassedCount,
      payload: payload as unknown as Prisma.InputJsonValue,
    };
    await prisma.rsNearMissSnapshot.upsert({
      where: { sessionDate: result.expectedLatestSession },
      create: { sessionDate: result.expectedLatestSession, ...data },
      update: data,
    });
    return {
      written: true,
      sessionDate: result.expectedLatestSession.toISOString().slice(0, 10),
      rows: result.rows.length,
      elapsedMs: Date.now() - started,
    };
  } catch (e) {
    return {
      written: false,
      reason: e instanceof Error ? e.message : String(e),
      elapsedMs: Date.now() - started,
    };
  }
}
