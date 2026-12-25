/**
 * Load past sessions of whole-market daily bars into market_daily_bars.
 *
 *   npx tsx scripts/backfill-market-bars.ts --sessions 300
 *   npx tsx scripts/backfill-market-bars.ts --from 2025-10-01 --to 2026-12-21
 *   ... --apply     to write
 *
 * Without --apply nothing is written: each session is fetched, checked, and
 * what would be stored is printed.
 *
 * It only adds. A session that already has any row is skipped whole; no row is
 * updated or deleted by the load itself. Only trading sessions (a VNINDEX bar)
 * are looked at; a session the source has nothing for is skipped and listed.
 * It can be run again: sessions an earlier run stored are skipped. A session
 * that cannot be read or written is listed as FAILED and the load goes on, unless
 * several fail in a row: then the rest are listed as not tried.
 *
 * Rows it writes carry source "vndirect:finfo:backfill". Their adjusted prices
 * are as of the day of the load. If the table already held rows read on earlier
 * days, a symbol re-adjusted in between would be on two bases, so every call
 * ends with the adjustment check over every symbol (the check the daily import
 * makes, without its limits). With --apply the symbols found are reloaded.
 *
 * Exit codes: 0 done, 1 error, a session that failed, or an adjustment check
 * that was not completed.
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import { loadBackfillSessions } from "../src/lib/market/market-bars-backfill";
import { MARKET_BARS_BACKFILL_SOURCE } from "../src/lib/market/market-bars-finfo";
import {
  planMarketBarBackfill,
  reconcileIsClean,
  reconcileStoredAdjustments,
  reconcileWarnings,
} from "../src/lib/market/market-bars-reconcile";
import { writeMarketBarSession } from "../src/lib/market/market-bars-write";
import { isoDayUtc } from "../src/lib/market/session-date";
import { unsettledBarReason } from "../src/lib/market/unsettled-bar-guard";
import { arg, fetchSessionBars, reconcileDeps, vnToday } from "./lib/market-bars-io";

/** Pause between sessions, so a long load is not a burst of requests. */
const PAUSE_BETWEEN_SESSIONS_MS = 400;

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const sessionsArg = arg("sessions");
  const from = arg("from");
  const to = arg("to");

  console.error(`[backfill-market-bars] database: ${describeDatabaseUrl()}`);
  console.error(`[backfill-market-bars] mode: ${apply ? "APPLY (rows will be written)" : "dry run (nothing is written)"}`);

  const [indexBars, existing] = await Promise.all([
    prisma.indexDailyBar.findMany({ where: { symbol: "VNINDEX" }, select: { date: true } }),
    prisma.marketDailyBar.groupBy({ by: ["date"], _count: { _all: true } }),
  ]);
  const sessionsWithRows = new Set(existing.map((e) => isoDayUtc(e.date)));
  const now = new Date();
  const plan = planMarketBarBackfill({
    tradingDays: indexBars.map((b) => isoDayUtc(b.date)),
    sessionsWithRows,
    unsettled: (session) => unsettledBarReason(session, now),
    sessions: sessionsArg !== undefined ? Number(sessionsArg) : undefined,
    from,
    to,
  });

  const lines = await loadBackfillSessions(plan, {
    fetchSession: fetchSessionBars,
    writeIfEmpty: apply ? (records) => writeMarketBarSession(prisma, records, { onlyIfEmpty: true }) : undefined,
    pause: () => new Promise((r) => setTimeout(r, PAUSE_BETWEEN_SESSIONS_MS)),
  });

  for (const l of lines) {
    console.log(
      l.outcome === "skipped"
        ? `${l.session}  skipped      ${l.reason}`
        : l.outcome === "failed"
          ? `${l.session}  FAILED       ${l.error}`
          : `${l.session}  ${l.outcome.padEnd(11)}  rows ${l.rows}  ${JSON.stringify(l.byFloor)}`
    );
  }

  // Rows that were in the table before today may hold an older adjustment
  // than the rows just written. Checked at the end of EVERY call, also one that
  // wrote nothing (a load that stopped half-way is run again, and that second
  // call must still find what the first left). Every symbol, no ceiling: the
  // older rows may be months old, and by then hundreds of symbols have
  // legitimately been re-adjusted. In a dry run the check is made and nothing
  // is reloaded.
  const stored = lines.flatMap((l) => (l.outcome === "written" || l.outcome === "would_write" ? [l] : []));
  const failed = lines.flatMap((l) => (l.outcome === "failed" ? [l.session] : []));
  const checkedAt = new Date();
  const reconciled = await reconcileStoredAdjustments(reconcileDeps(prisma, apply, { pauseMs: PAUSE_BETWEEN_SESSIONS_MS }), {
    mode: "full",
    today: vnToday(checkedAt),
  });

  const skipped = lines.flatMap((l) => (l.outcome === "skipped" ? [l] : []));
  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        source: MARKET_BARS_BACKFILL_SOURCE,
        sessionsLookedAt: plan.length,
        sessionsStored: stored.length,
        rowsStored: stored.reduce((n, l) => n + l.rows, 0),
        sessionsSkipped: skipped.length,
        skippedByReason: skipped.reduce<Record<string, number>>((acc, l) => {
          acc[l.reason] = (acc[l.reason] ?? 0) + 1;
          return acc;
        }, {}),
        sessionsFailed: failed,
        adjustments: reconciled,
      },
      null,
      2
    )
  );
  if (!apply) console.error("[backfill-market-bars] dry run: nothing was written. Add --apply to write.");
  for (const line of reconcileWarnings(reconciled)) console.log(line);
  if (failed.length > 0) {
    console.error(`[backfill-market-bars] ${failed.length} session(s) could not be loaded: ${failed.join(", ")}. Run it again for these and for any listed as not tried. If it stops at the same sessions again, go on past them: --from the day after ${failed.at(-1)}.`);
  }
  return reconcileIsClean(reconciled) && failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
