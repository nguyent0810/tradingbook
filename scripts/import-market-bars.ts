/**
 * Store one settled session of whole-market daily bars (HOSE, HNX, UPCOM) from
 * VNDirect finfo into market_daily_bars, then bring the adjusted prices of any
 * symbol the feed has re-adjusted back onto one basis (whenever that happened:
 * the check is on what is stored, see src/lib/market/market-bars-reconcile.ts).
 *
 *   npx tsx scripts/import-market-bars.ts --session-date 2026-12-22
 *
 * It writes market_daily_bars only. It never touches stock_daily_bars and never
 * creates a stock_symbols row. Rows already stored for the session are left as
 * they are; a second run adds only what is missing.
 *
 * Exit codes:
 *   0  session stored (or already stored) and adjustments reconciled
 *   3  nothing storable for the session (still open, no rows, too few traded);
 *      prints `refusal=<reason>`
 *   1  request or database error, a changed response format, or an adjustment
 *      check that was not completed (a session that could not be read again, a
 *      symbol that could not be reloaded, too many symbols at once). The
 *      session itself is stored; the next run makes the check again.
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import {
  MARKET_BARS_SOURCE,
  evaluateMarketBarSession,
  toMarketBarRecords,
} from "../src/lib/market/market-bars-finfo";
import {
  reconcileIsClean,
  reconcileStoredAdjustments,
  reconcileWarnings,
} from "../src/lib/market/market-bars-reconcile";
import { writeMarketBarSession } from "../src/lib/market/market-bars-write";
import { arg, fetchSessionBars, reconcileDeps, vnToday } from "./lib/market-bars-io";

async function main(): Promise<number> {
  const session = arg("session-date");
  if (!session) {
    console.error("usage: import-market-bars.ts --session-date YYYY-MM-DD");
    return 1;
  }
  console.error(`[import-market-bars] database: ${describeDatabaseUrl()}`);

  const readAt = new Date();
  const parsed = await fetchSessionBars(session);
  const verdict = evaluateMarketBarSession(parsed.rows, session, readAt);
  if (!verdict.ok) {
    console.error(`Not stored: ${verdict.detail}`);
    console.log(`refusal=${verdict.refusal}`);
    return 3;
  }

  const written = await writeMarketBarSession(
    prisma,
    toMarketBarRecords(parsed.rows, { source: MARKET_BARS_SOURCE, readAt })
  );

  // For every symbol of the newest session, the rows whose adjusted prices
  // were read longest ago are compared with the feed; a symbol the feed has
  // re-adjusted since is reloaded whole. It looks at what is stored, so a check
  // an earlier run could not make is made by this one.
  const checkedAt = new Date();
  const reconciled = await reconcileStoredAdjustments(reconcileDeps(prisma, true, checkedAt), {
    mode: "daily",
    today: vnToday(checkedAt),
  });

  console.log(
    JSON.stringify(
      {
        session,
        rowsFromFeed: parsed.rows.length,
        tradedHose: verdict.tradedHose,
        otherFloorsIgnored: parsed.otherFloors,
        withoutPriceIgnored: parsed.withoutPrice,
        created: written?.created ?? 0,
        alreadyStored: written?.alreadyStored ?? 0,
        adjustments: reconciled,
      },
      null,
      2
    )
  );

  // This step may fail without failing the workflow, so what it left undone is
  // also printed as annotations, with the symbols named.
  for (const line of reconcileWarnings(reconciled)) console.log(line);
  return reconcileIsClean(reconciled) ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    const message = e instanceof Error ? e.message : String(e);
    console.error(message);
    // The step may fail without failing the workflow: leave a visible trace.
    console.log(`::warning title=market_daily_bars import::not completed: ${message.replace(/\s+/g, " ").slice(0, 400)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
