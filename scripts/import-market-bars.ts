/**
 * Store one settled session of whole-market daily bars (HOSE, HNX, UPCOM) from
 * VNDirect finfo into market_daily_bars, then bring the adjusted prices of any
 * symbol the feed has re-adjusted back onto one basis.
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
 *   1  request or database error, a changed response format, or a symbol whose
 *      adjusted prices could not be reloaded
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import {
  MARKET_BARS_SOURCE,
  evaluateMarketBarSession,
  toMarketBarRecords,
} from "../src/lib/market/market-bars-finfo";
import { reconcileAdjustments } from "../src/lib/market/market-bars-reconcile";
import { writeMarketBarSession } from "../src/lib/market/market-bars-write";
import { isoDayUtc, parseSessionDateUtc } from "../src/lib/market/session-date";
import { arg, fetchSessionBars, reconcileDeps } from "./lib/market-bars-io";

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

  // The session stored before this one, read again: a symbol whose adjusted
  // close there has changed was re-adjusted by the feed and is reloaded whole.
  const previous = await prisma.marketDailyBar.findFirst({
    where: { date: { lt: parseSessionDateUtc(session) } },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  const reconciled = previous
    ? await reconcileAdjustments(reconcileDeps(prisma, true, new Date()), isoDayUtc(previous.date))
    : null;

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

  if (reconciled && !reconciled.ok) {
    console.error(
      `${reconciled.readjusted} symbols look re-adjusted on ${reconciled.session}: nothing was reloaded. Check the feed.`
    );
    return 1;
  }
  if (reconciled && reconciled.ok && reconciled.failed.length > 0) {
    console.error(
      `Adjusted prices NOT reloaded for: ${reconciled.failed.map((f) => `${f.symbol} (${f.reason})`).join("; ")}`
    );
    return 1;
  }
  return 0;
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
