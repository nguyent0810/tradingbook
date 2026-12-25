/**
 * Fill sessions that have no foreign_trade_daily rows, from VNDirect finfo.
 *
 *   npx tsx scripts/backfill-foreign-finfo.ts --from 2026-11-09 --to 2026-12-21
 *   npx tsx scripts/backfill-foreign-finfo.ts --from 2026-11-09 --to 2026-12-21 --apply
 *
 * Without --apply nothing is written: the script fetches each session, works
 * out what it would store, and prints it.
 *
 * What it never does: change or delete an existing row, write into a session
 * that already has any row, create a symbol, or store a session the source has
 * no data for. Rows it writes carry source "vndirect:finfo:backfill" and a
 * capturedAt of the load itself. It can be run again: sessions filled by an
 * earlier run are skipped as already stored.
 *
 * It does not touch market_context_daily, and build-market-context.ts cannot
 * be pointed at an old session (it builds the latest VNINDEX session only).
 * So after a backfill:
 * - per-symbol 5- and 10-session totals are complete from the next build on,
 *   because they are summed from foreign_trade_daily;
 * - the market totals are not. They are summed from the stored market total
 *   of each earlier session, which stays empty for the filled sessions. The
 *   market 5-session total returns after 5 sessions built with foreign data,
 *   the 10-session total after 10.
 *
 * An error ends the load. The report is printed all the same: what was written
 * before it, the session it happened on, and the ones not tried.
 *
 * Exit codes: 0 done (also when every session was skipped), 1 error.
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import { fetchFinfoForeignSession } from "../src/lib/market/foreign-finfo-fetch";
import {
  FINFO_FOREIGN_BACKFILL_SOURCE,
  assertCalendarDay,
  planBackfillSessions,
  runBackfillSessions,
  toBackfillRows,
  type BackfillSessionReport,
} from "../src/lib/market/foreign-finfo-backfill";
import { FinfoImportRefused, planFinfoImport } from "../src/lib/market/foreign-finfo-import";
import { isoDayUtc, parseSessionDateUtc } from "../src/lib/market/session-date";
import { isSmokeProductionSymbol } from "../src/lib/scanner/production-smoke-markers";
import { loadEffectiveScanUniverse } from "../src/lib/tactical-universe";
import { buildImportSymbolKeys } from "../src/lib/effective-universe-export";

/** Pause between sessions, so a long range is not a burst of requests. */
const PAUSE_BETWEEN_SESSIONS_MS = 500;

function arg(name: string): string | undefined {
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  const from = arg("from");
  const to = arg("to");
  const apply = process.argv.includes("--apply");
  if (process.argv.includes("--apply") && process.argv.includes("--dry-run")) {
    console.error("--apply and --dry-run together: pick one");
    return 1;
  }
  if (!from || !to) {
    console.error("usage: backfill-foreign-finfo.ts --from YYYY-MM-DD --to YYYY-MM-DD [--apply]");
    return 1;
  }

  console.error(`[backfill-foreign-finfo] database: ${describeDatabaseUrl()}`);
  console.error(`[backfill-foreign-finfo] mode: ${apply ? "APPLY (rows will be written)" : "dry run (nothing is written)"}`);

  // Before anything is read: parseSessionDateUtc would turn 2026-02-30 into
  // 2 March and the database would be asked for a range nobody typed.
  assertCalendarDay("--from", from);
  assertCalendarDay("--to", to);
  const rangeStart = parseSessionDateUtc(from);
  const rangeEnd = parseSessionDateUtc(to);
  const [indexBars, existing, universe] = await Promise.all([
    prisma.indexDailyBar.findMany({
      where: { symbol: "VNINDEX", date: { gte: rangeStart, lte: rangeEnd } },
      select: { date: true },
    }),
    prisma.foreignTradeDaily.groupBy({
      by: ["sessionDate"],
      where: { sessionDate: { gte: rangeStart, lte: rangeEnd } },
      _count: { _all: true },
    }),
    loadEffectiveScanUniverse(prisma),
  ]);

  // The same symbols the daily importer stores: the import universe, smoke tickers left out.
  const wanted = buildImportSymbolKeys(universe.symbols, { exclude: (s) => isSmokeProductionSymbol(s) });
  const known = await prisma.stockSymbol.findMany({
    where: { symbol: { in: wanted } },
    select: { id: true, symbol: true },
  });
  const symbolIds = new Map(known.map((s) => [s.symbol.trim().toUpperCase(), s.id]));

  const sessions = planBackfillSessions({
    from,
    to,
    tradingDays: indexBars.map((b) => isoDayUtc(b.date)),
    sessionsWithRows: new Set(existing.map((e) => isoDayUtc(e.sessionDate))),
    now: new Date(),
  });

  const load = async (session: string): Promise<BackfillSessionReport> => {
    const now = new Date();
    const result = await fetchFinfoForeignSession({
      sessionDate: session,
      now,
      fetchImpl: (url, init) => fetch(url, init),
    });
    if (!result.ok) {
      return { session, outcome: "skipped", reason: result.refusal };
    }

    let importPlan;
    try {
      importPlan = planFinfoImport({ file: result.file, wanted, symbolIds, now, expectSession: session });
    } catch (error) {
      if (error instanceof FinfoImportRefused) {
        return { session, outcome: "skipped", reason: error.refusal };
      }
      throw error;
    }

    const rows = toBackfillRows(importPlan, new Date());
    const counts = {
      session,
      rows: rows.length,
      ok: importPlan.qualityCounts.OK,
      allZero: importPlan.qualityCounts.ALL_ZERO,
      missingFromSource: importPlan.missingFromSource.length,
    };
    if (!apply) {
      return { outcome: "would_write", ...counts };
    }

    // Checked again inside the transaction: a session someone filled since the
    // first read is left alone, whole.
    const sessionDate = parseSessionDateUtc(session);
    const written = await prisma.$transaction(async (tx) => {
      const already = await tx.foreignTradeDaily.count({ where: { sessionDate } });
      if (already > 0) return null;
      const created = await tx.foreignTradeDaily.createMany({
        data: rows.map((r) => ({
          symbolId: r.symbolId,
          sessionDate: r.sessionDate,
          buyVolume: r.buyVolume,
          sellVolume: r.sellVolume,
          netVolume: r.netVolume,
          buyValueVnd: r.buyValueVnd,
          sellValueVnd: r.sellValueVnd,
          netValueVnd: r.netValueVnd,
          source: r.source,
          captureMethod: r.captureMethod,
          capturedAt: r.capturedAt,
          dataQuality: r.dataQuality,
        })),
        skipDuplicates: true,
      });
      return created.count;
    });
    return written === null
      ? { session, outcome: "skipped", reason: "filled_meanwhile" }
      : { outcome: "written", ...counts, rows: written };
  };
  const reports = await runBackfillSessions(
    sessions,
    load,
    () => new Promise((r) => setTimeout(r, PAUSE_BETWEEN_SESSIONS_MS))
  );

  for (const r of reports) {
    if (r.outcome === "skipped") {
      console.log(`${r.session}  skipped      ${r.reason}`);
    } else if (r.outcome === "failed") {
      console.log(`${r.session}  FAILED       ${r.error}`);
    } else if (r.outcome === "not_tried") {
      console.log(`${r.session}  not tried`);
    } else {
      console.log(
        `${r.session}  ${r.outcome.padEnd(11)}  rows ${r.rows}  OK ${r.ok}  ALL_ZERO ${r.allZero}` +
          (r.missingFromSource ? `  not in feed ${r.missingFromSource}` : "")
      );
    }
  }
  const stored = reports.flatMap((r) => (r.outcome === "written" || r.outcome === "would_write" ? [r] : []));
  const failed = reports.find((r) => r.outcome === "failed");
  const notTried = reports.filter((r) => r.outcome === "not_tried").length;
  const skipped = reports.filter((r) => r.outcome === "skipped");
  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        from,
        to,
        source: FINFO_FOREIGN_BACKFILL_SOURCE,
        symbolsWanted: wanted.length,
        tradingSessionsInRange: sessions.length,
        sessionsStored: stored.length,
        rowsStored: stored.reduce((n, r) => n + r.rows, 0),
        sessionsSkipped: skipped.length,
        skippedByReason: skipped.reduce<Record<string, number>>((acc, r) => {
          if (r.outcome === "skipped") acc[r.reason] = (acc[r.reason] ?? 0) + 1;
          return acc;
        }, {}),
        ...(failed ? { failedAt: failed.session, sessionsNotTried: notTried } : {}),
      },
      null,
      2
    )
  );
  if (!apply) console.error("[backfill-foreign-finfo] dry run: nothing was written. Add --apply to write.");
  if (failed) {
    console.error(`[backfill-foreign-finfo] stopped by an error on ${failed.session}. What is listed as written is stored; run it again for the rest.`);
    return 1;
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
