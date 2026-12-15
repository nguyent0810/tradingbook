import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { authorizeCronRequest } from "@/lib/cron/authorize-cron-request";
import { describeDatabaseUrl } from "@/lib/database-url-fingerprint";
import { prisma } from "@/lib/prisma";
import { runDailyScanJob } from "@/lib/scanner/run-daily-scan-job";
import {
  hasRsNearMissSnapshotForExpectedSession,
  refreshRsNearMissSnapshot,
  type RefreshRsNearMissSnapshotResult,
} from "@/lib/scanner/gate2/rs-near-miss-snapshot";
import {
  runSessionCommentaryFromEnv,
  type CommentaryRunResult,
} from "@/lib/commentary/run-session-commentary";

function logNearMissSnapshot(r: RefreshRsNearMissSnapshotResult): void {
  if (r.written) {
    console.info("[cron daily-scan] near-miss snapshot written", r);
  } else {
    console.error("[cron daily-scan] near-miss snapshot NOT written (pages scan live)", r);
  }
}

/** Vercel / Node ceiling — scanner loops DB-heavy symbols (requires Hobby limits awareness). */
export const maxDuration = 300;

/** Commentary must finish this long before `maxDuration`, so it never times the scan out. */
const COMMENTARY_HEADROOM_MS = 20_000;

/**
 * Final, failure-isolated step (#31): Nhận định phiên for the session the scan
 * just covered. Runs after the scan so the data is there; it is idempotent
 * (dedupe per session) so the backup cron run is harmless. It cannot fail the
 * scan: the runner never throws and this wrapper catches anything else.
 */
async function runCommentaryStep(started: number): Promise<CommentaryRunResult> {
  const deadlineMs = started + maxDuration * 1000 - COMMENTARY_HEADROOM_MS;
  // The DB reads and the write also take time: leave them out entirely when the
  // scan has already used the function's budget.
  if (Date.now() > deadlineMs - 10_000) {
    return { status: "skipped", reason: "deadline", sessionDate: null };
  }
  try {
    const result = await runSessionCommentaryFromEnv(prisma, { deadlineMs });
    console.info("[cron daily-scan] session commentary", result);
    return result;
  } catch (e) {
    console.error("[cron daily-scan] session commentary step failed (scan unaffected)", String(e));
    return { status: "error", error: String(e) };
  }
}

/**
 * GET — invoked by Vercel Cron (backup) or GitHub Actions after bar import.
 *
 * When `CRON_SECRET` is set on the Vercel project, Vercel automatically sends
 * `Authorization: Bearer <CRON_SECRET>` on scheduled invocations (see Vercel Cron docs).
 * Manual triggers must send the same header.
 *
 * Env:
 * - `DATABASE_URL` — Postgres (must contain indexed equity bars + active universe).
 * - `CRON_SECRET` — **required** on Vercel (`VERCEL=1`); omitted locally allows open access for dev only.
 * - `SCAN_SYMBOL_LIMIT` — optional cap (same semantics as CLI).
 */

export async function GET(request: Request): Promise<NextResponse> {
  const started = Date.now();
  const isVercel = Boolean(process.env.VERCEL);
  const vercelCronHeader = request.headers.get("x-vercel-cron");
  const dbHint = describeDatabaseUrl();

  console.info("[cron daily-scan] request", {
    isVercel,
    vercelCronInvocation: vercelCronHeader === "1",
    databaseUrlHint: dbHint,
  });

  const secret = process.env.CRON_SECRET;
  const auth = authorizeCronRequest(request, secret, isVercel);
  if (!auth.ok) {
    console.warn("[cron daily-scan] auth_failed", {
      reason: auth.reason,
      isVercel,
      vercelCronInvocation: vercelCronHeader === "1",
      hasAuthorizationHeader: Boolean(request.headers.get("authorization")),
      databaseUrlHint: dbHint,
    });
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  const result = await runDailyScanJob(prisma);

  if (!result.ok) {
    console.error("[cron daily-scan] job_failed", {
      error: result.error,
      elapsedMs: Date.now() - started,
      databaseUrlHint: dbHint,
    });
    return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
  }

  // A skipped run wrote nothing, so there is no new scan data to expose and no
  // reason to churn the cache. Only a real scan invalidates — except that a session
  // with no precomputed near-miss snapshot yet (e.g. the first run after this table
  // shipped) gets one, so pages stop scanning live.
  if (result.kind === "SKIPPED_ALREADY_COMPLETED") {
    let nearMissSnapshot: RefreshRsNearMissSnapshotResult | "present" = "present";
    if (!(await hasRsNearMissSnapshotForExpectedSession(prisma))) {
      nearMissSnapshot = await refreshRsNearMissSnapshot(prisma);
      logNearMissSnapshot(nearMissSnapshot);
      if (nearMissSnapshot.written) revalidateTag("daily-scan", { expire: 0 });
    }
    const commentary = await runCommentaryStep(started);
    console.info("[cron daily-scan] skipped", {
      ...result.summaryJson,
      nearMissSnapshot: nearMissSnapshot === "present" ? "present" : nearMissSnapshot.written,
      elapsedMs: Date.now() - started,
      databaseUrlHint: dbHint,
    });
    return NextResponse.json(
      {
        ok: true,
        kind: result.kind,
        databaseUrlHint: dbHint,
        ...result.summaryJson,
        commentary: commentary.status,
      },
      { status: 200 }
    );
  }

  // Precompute the full-market RS near-miss scan for this session so dashboard and
  // setups read it instead of scanning on render. Best-effort: on failure pages fall
  // back to the live scan, so the cron result does not depend on it.
  logNearMissSnapshot(await refreshRsNearMissSnapshot(prisma));

  // Cron-triggered, not a user-facing Server Action — expire immediately rather than
  // stale-while-revalidate so the next dashboard/setups visit gets fresh scan data.
  revalidateTag("daily-scan", { expire: 0 });

  const summary =
    typeof result.summaryJson === "object" && result.summaryJson !== null
      ? result.summaryJson
      : {};

  const commentary = await runCommentaryStep(started);

  console.info("[cron daily-scan] completed", {
    kind: result.kind,
    scanRunId: summary.scanRunId,
    symbolCountTotal: summary.symbolCountTotal,
    symbolCountScanned: summary.symbolCountScanned,
    symbolCountAfterTradability: summary.symbolCountAfterTradability,
    setupCandidatesInserted: summary.setupCandidatesInserted,
    elapsedMs: Date.now() - started,
    databaseUrlHint: dbHint,
  });

  return NextResponse.json(
    {
      ok: true,
      kind: result.kind,
      databaseUrlHint: dbHint,
      ...summary,
      commentary: commentary.status,
    },
    { status: 200 }
  );
}
