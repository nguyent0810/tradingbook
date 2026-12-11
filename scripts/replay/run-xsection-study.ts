/**
 * Cross-sectional momentum (H-B1, H-B2) historical study — READ-ONLY, I/O only.
 * Preregistration: docs/trading/replay/XSECTION-PREREGISTRATION.md (frozen).
 * All logic lives in src/lib/research/xsection-portfolio.ts; this file loads bars,
 * caches the raw inputs and writes results.json. It issues findMany only, never a write.
 *
 *   SMOKE_DATABASE=production npx tsx scripts/replay/run-xsection-study.ts   # load + analyse
 *   npx tsx scripts/replay/run-xsection-study.ts --from-cache                 # analyse only, no DB
 *
 * Cache: docs/trading/replay/xsection/cache/ (gitignored; regenerable, tens of MB).
 * Output: docs/trading/replay/xsection/results.json (NOT committed by issue #24; see #26).
 */
import "../load-env";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  BOOTSTRAP_RESAMPLES,
  BOOTSTRAP_SEED,
  runXSectionStudy,
  type PortfolioIndexBar,
  type PortfolioSymbol,
} from "../../src/lib/research/xsection-portfolio";

const OUT_DIR = "docs/trading/replay/xsection";
const CACHE_DIR = `${OUT_DIR}/cache`;
const BARS_FILE = `${CACHE_DIR}/bars.ndjson`;
const INDEX_FILE = `${CACHE_DIR}/index.json`;
const META_FILE = `${CACHE_DIR}/meta.json`;
/** Preregistration §1 (edit 2026-12-11): every importer-accepted source; (symbol, date) is unique so sources cannot duplicate. */
const SOURCES = ["vnstock:VCI", "vndirect:dchart", "dnse:entrade"];

type CacheMeta = { maxBarDate: string | null; stockBarRows: number; indexBarRows: number; loadedAt: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);

async function loadToCache(): Promise<void> {
  const { prisma } = await import("../../src/lib/prisma");
  const { describeDatabaseUrl } = await import("../load-env");
  console.error(`DATABASE_URL: ${describeDatabaseUrl()} (read-only)`);

  const [symbolRows, indexRows] = await Promise.all([
    prisma.stockSymbol.findMany({ select: { id: true, symbol: true }, orderBy: { symbol: "asc" } }),
    prisma.indexDailyBar.findMany({
      where: { symbol: "VNINDEX", source: { in: SOURCES } },
      select: { date: true, open: true, close: true },
      orderBy: { date: "asc" },
    }),
  ]);

  mkdirSync(CACHE_DIR, { recursive: true });
  const lines: string[] = [];
  let rows = 0;
  let maxDate: string | null = null;
  for (const s of symbolRows) {
    const bars = await prisma.stockDailyBar.findMany({
      where: { symbolId: s.id, source: { in: SOURCES } },
      select: { date: true, open: true, high: true, close: true, volume: true },
      orderBy: { date: "asc" },
    });
    if (!bars.length) continue;
    rows += bars.length;
    const last = iso(bars[bars.length - 1]!.date);
    if (maxDate === null || last > maxDate) maxDate = last;
    // Compact tuples [date, open, high, close, volume] keep the cache small.
    lines.push(
      JSON.stringify({
        ticker: s.symbol,
        bars: bars.map((b) => [iso(b.date), b.open, b.high, b.close, b.volume]),
      })
    );
    if (lines.length % 100 === 0) console.error(`  loaded ${lines.length}/${symbolRows.length}`);
  }
  // Release the pool before CPU work: Neon drops idle connections.
  await prisma.$disconnect();

  writeFileSync(BARS_FILE, lines.join("\n") + "\n");
  writeFileSync(
    INDEX_FILE,
    JSON.stringify(indexRows.map((b) => ({ date: iso(b.date), open: b.open, close: b.close })))
  );
  const meta: CacheMeta = {
    maxBarDate: maxDate,
    stockBarRows: rows,
    indexBarRows: indexRows.length,
    loadedAt: new Date().toISOString(),
  };
  writeFileSync(META_FILE, JSON.stringify(meta));
  console.error(`cached ${lines.length} symbols, ${rows} stock bars, ${indexRows.length} index bars`);
}

function readCache(): { symbols: PortfolioSymbol[]; indexBars: PortfolioIndexBar[]; meta: CacheMeta } {
  const symbols: PortfolioSymbol[] = readFileSync(BARS_FILE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const o = JSON.parse(l) as { ticker: string; bars: Array<[string, number, number, number, number]> };
      return {
        ticker: o.ticker,
        bars: o.bars.map(([date, open, high, close, volume]) => ({ date, open, high, close, volume })),
      };
    });
  const indexBars: PortfolioIndexBar[] = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
  const meta: CacheMeta = JSON.parse(readFileSync(META_FILE, "utf8"));
  return { symbols, indexBars, meta };
}

function gitSha(): string | null {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function treeClean(): boolean | null {
  try {
    return execSync("git status --porcelain --untracked-files=no", { encoding: "utf8" }).trim() === "";
  } catch {
    return null;
  }
}

function analyse(): void {
  const { symbols, indexBars, meta } = readCache();
  const t0 = Date.now();
  const study = runXSectionStudy({
    symbols,
    indexBars,
    onProgress: (d, n) =>
      d % 12 === 0 && console.error(`  month ${d}/${n} · ${((Date.now() - t0) / 1000).toFixed(0)}s`),
  });
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(
    `${OUT_DIR}/results.json`,
    JSON.stringify(
      {
        preregistration: "docs/trading/replay/XSECTION-PREREGISTRATION.md",
        units: "fractions (0.01 = 1%); excess = net portfolio return minus benchmark return, per holding month",
        run: { commit: gitSha(), workingTreeClean: treeClean(), indexMaxDate: indexBars.length ? indexBars[indexBars.length - 1]!.date : null, computedAt: new Date().toISOString(), sources: SOURCES, ...meta },
        bootstrap: {
          resamples: BOOTSTRAP_RESAMPLES,
          seed: BOOTSTRAP_SEED,
          ci: "97.5% two-sided percentile, quarter-cluster",
        },
        ...study,
      },
      null,
      1
    ) + "\n"
  );
  console.error(`wrote ${OUT_DIR}/results.json`);
}

async function main() {
  const fromCache = process.argv.includes("--from-cache");
  const cached = existsSync(BARS_FILE) && existsSync(INDEX_FILE) && existsSync(META_FILE);
  if (fromCache && !cached) throw new Error(`--from-cache but ${CACHE_DIR} is incomplete; run once without it`);
  if (!fromCache) await loadToCache();
  analyse();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
