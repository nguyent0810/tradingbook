/**
 * Read-only: compares the database with the settled session S (the latest
 * trading day whose 15:30 ICT has passed). Rules and reasons:
 * src/lib/market/session-import-state.ts.
 *
 *   --mode=gate    before importing. Prints `redundant=true|false`. If the
 *                  database cannot be read it prints `redundant=false` and exits
 *                  0: a broken check must never suppress an import.
 *                  --force           never redundant (workflow input `force`).
 *                  --require-scan    this run would trigger the daily scan: it is
 *                                    redundant only if a COMPLETED scan exists for S too.
 *                  --require-market-bars  this run would load the whole-market bars:
 *                                    it is redundant only if market_daily_bars holds S too.
 *                                    When that is all that is missing it also prints
 *                                    `only_market_bars=true` and `session=S`.
 *   --mode=assert  after importing. Prints `outcome=ok|no_session_at_source|fail`.
 *                  Exit 1 on `fail` or when the check itself fails.
 *                  --vnindex-json=P  the index file this run fetched.
 *                  --skip-equity     assert VNINDEX only.
 *
 * The decision goes to stdout as key=value (for $GITHUB_OUTPUT); details to stderr.
 */
import "./load-env";
import { readFileSync } from "fs";
import {
  isSmokeDailyScanRunNotes,
  isSmokeProductionSymbol,
} from "../src/lib/scanner/production-smoke-markers";
import {
  assertDecision,
  evaluateImportState,
  gateDecision,
  settledSession,
  type ImportState,
} from "../src/lib/market/session-import-state";
import { loadTradingHolidays } from "../src/lib/market/vn-market-holidays";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const value = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

type Db = typeof import("../src/lib/prisma");
let db: Db | null = null;

/**
 * @param marketBars also count the session's rows in market_daily_bars. Only
 *   the gate of a run that would load them asks: an assert, or a skip_equity
 *   run, must not depend on a table it has nothing to do with.
 */
async function readState(now: Date, marketBars: boolean): Promise<ImportState> {
  // Loaded here, not at the top: the client throws at import time without a
  // DATABASE_URL, and in gate mode that must read as "cannot tell", not a crash.
  db = await import("../src/lib/prisma");
  const { prisma } = db;
  const { loadEffectiveScanUniverse } = await import("../src/lib/tactical-universe");
  const session = settledSession(now, loadTradingHolidays().holidays);
  const sessionDate = new Date(`${session}T00:00:00.000Z`);
  const [benchmark, benchmarkOnSession, effective, completedScans, marketBarsOnSession] = await Promise.all([
    prisma.indexDailyBar.findFirst({
      where: { symbol: "VNINDEX" },
      orderBy: { date: "desc" },
      select: { date: true },
    }),
    prisma.indexDailyBar.count({ where: { symbol: "VNINDEX", date: sessionDate } }),
    loadEffectiveScanUniverse(prisma, now),
    // Same rows the scan's idempotency guard reads (run-daily-scan-job.ts).
    prisma.dailyScanRun.findMany({
      where: { expectedSessionDate: sessionDate, status: "COMPLETED" },
      select: { notes: true },
      orderBy: { runAt: "desc" },
      take: 10,
    }),
    marketBars ? prisma.marketDailyBar.count({ where: { date: sessionDate } }) : Promise.resolve(undefined),
  ]);
  // Same universe the import fetches (scripts/export-active-symbol-keys.ts).
  const ids = [
    ...new Set(effective.symbols.filter((s) => !isSmokeProductionSymbol(s.symbol)).map((s) => s.symbolId)),
  ];
  const withBar =
    ids.length === 0
      ? 0
      : await prisma.stockDailyBar.count({ where: { date: sessionDate, symbolId: { in: ids } } });
  return evaluateImportState(session, {
    benchmarkSession: benchmark ? isoDay(benchmark.date) : null,
    benchmarkHasSession: benchmarkOnSession > 0,
    universeSize: ids.length,
    universeWithBarOnSession: withBar,
    scanCompletedForSession: completedScans.some((r) => !isSmokeDailyScanRunNotes(r.notes)),
    marketBarsOnSession,
  });
}

/** Latest bar day in a fetch_vnindex.py file; null when missing, unreadable or empty. */
function feedLatestSession(path: string | undefined): string | null {
  if (!path) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as unknown;
    if (!Array.isArray(parsed)) return null;
    let max = -Infinity;
    for (const b of parsed) {
      const t = (b as { time?: unknown } | null)?.time;
      if (typeof t === "number" && Number.isFinite(t) && t > max) max = t;
    }
    return Number.isFinite(max) ? isoDay(new Date(max)) : null;
  } catch {
    return null;
  }
}

async function main(): Promise<number> {
  const mode = value("mode");
  const now = new Date();
  if (mode === "gate") {
    let state: ImportState | null = null;
    try {
      state = await readState(now, flag("require-market-bars"));
    } catch (e) {
      console.error("[check-session-import-state] database read failed:", e);
    }
    const d = gateDecision(state, {
      force: flag("force"),
      requireScan: flag("require-scan"),
      requireMarketBars: flag("require-market-bars"),
    });
    console.error(JSON.stringify({ mode, now: now.toISOString(), state, ...d }, null, 2));
    console.log(`redundant=${d.redundant}`);
    console.log(`only_market_bars=${d.onlyMarketBars}`);
    if (d.onlyMarketBars && state) console.log(`session=${state.session}`);
    return 0;
  }
  if (mode === "assert") {
    const state = await readState(now, false);
    const d = assertDecision(state, feedLatestSession(value("vnindex-json")), flag("skip-equity"));
    console.error(JSON.stringify({ mode, now: now.toISOString(), state, ...d }, null, 2));
    console.log(`outcome=${d.outcome}`);
    console.log(`session=${state.session}`);
    return d.outcome === "fail" ? 1 : 0;
  }
  console.error("Usage: npx tsx scripts/check-session-import-state.ts --mode=gate|assert [...]");
  return 2;
}

main()
  .catch((e) => {
    console.error(e);
    return 1;
  })
  .then(async (code) => {
    await db?.prisma.$disconnect().catch(() => undefined);
    process.exit(code);
  });
