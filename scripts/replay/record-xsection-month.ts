/**
 * Monthly xsection decision recorder (H-A only since #26; H-B1/H-B2 closed) - XSECTION-PREREGISTRATION.md §10.
 *
 * Writes `<dir>/xsection/decisions.ndjson` in the registry worktree, append-only and
 * idempotent. Does nothing (exit 0) outside the last 7 calendar days of a month; inside it records a CANDIDATE (final ex post).
 * Refuses (exit 3) on stale input or when bars after T already exist. Read-only on the
 * database. Never touches the old cohort's files.
 *
 *   npx tsx scripts/replay/record-xsection-month.ts --session 2026-12-31 --dir "$REGISTRY_DIR"
 */
import "../load-env";
import { execFileSync } from "node:child_process";
import { prisma } from "../../src/lib/prisma";
import { describeDatabaseUrl } from "../load-env";
import { isoDay } from "../../src/lib/replay/point-in-time-guard";
import { computeXSectionRanking } from "../../src/lib/research/xsection-ranking";
import {
  XSECTION_MODULE_PATHS,
  buildDecisionRows,
  RECORDED_XSECTION_HYPOTHESES,
  countedByCohort,
  assignCohorts,
  decideAction,
} from "../../src/lib/prospective/xsection-recorder";
import { appendXDecisions, readXDecisions } from "../../src/lib/prospective/xsection-store";

function arg(n: string): string | undefined {
  const h = process.argv.find((a) => a.startsWith(`--${n}=`));
  if (h) return h.slice(n.length + 3);
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
async function wr<T>(fn: () => Promise<T>, t = 8): Promise<T> {
  let e: unknown;
  for (let i = 0; i < t; i++) {
    try { return await fn(); } catch (x) { e = x; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  }
  throw e;
}

async function main(): Promise<void> {
  const dir = arg("dir");
  const session = arg("session");
  if (!dir || !session) {
    console.error("usage: --session YYYY-MM-DD --dir <registry worktree>");
    process.exit(2);
  }
  console.error(`xsection recorder -> ${describeDatabaseUrl()} (read-only on the database)`);

  const maxStock = await wr(() => prisma.stockDailyBar.aggregate({ _max: { date: true } }));
  const maxIndex = await wr(() => prisma.indexDailyBar.aggregate({ _max: { date: true } }));
  const maxBarDateInDb =
    [maxStock._max.date, maxIndex._max.date]
      .filter((d): d is Date => d != null)
      .map(isoDay)
      .sort()
      .pop() ?? null;

  const sessionMs = Date.parse(session);
  const idxRows = await wr(() => prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX", date: { lte: new Date(sessionMs) } },
    orderBy: { date: "asc" },
    select: { date: true, close: true },
  }));
  const lastInputBarDate = idxRows.length ? isoDay(idxRows[idxRows.length - 1]!.date) : null;

  const decision = decideAction({ session, maxBarDateInDb, lastInputBarDate });
  if (decision.action === "NOOP") {
    console.log(`${session}: not within the last 7 calendar days of its month - nothing recorded.`);
    await prisma.$disconnect();
    return;
  }
  if (decision.action === "REFUSE") {
    console.error(`REFUSED (${decision.refusal}): ${decision.detail}`);
    await prisma.$disconnect();
    process.exit(3);
  }

  // Module blob hashes, from the working tree actually executing.
  const moduleBlobHashes: Record<string, string> = {};
  for (const p of XSECTION_MODULE_PATHS) {
    moduleBlobHashes[p] = execFileSync("git", ["hash-object", p], { encoding: "utf-8" }).trim();
  }

  // Bars <= T only. 460 calendar days comfortably cover 252 own bars and the PIT window.
  const from = new Date(sessionMs - 460 * 86_400_000);
  const syms = await wr(() => prisma.stockSymbol.findMany({
    where: { bars: { some: {} } },
    select: { id: true, symbol: true },
    orderBy: { symbol: "asc" },
  }));
  const symbols: { ticker: string; bars: { date: string; high: number; close: number; volume: number }[] }[] = [];
  let stockBars = 0;
  for (const s of syms) {
    const rows = await wr(() => prisma.stockDailyBar.findMany({
      where: { symbolId: s.id, date: { gte: from, lte: new Date(`${session}T23:59:59.999Z`) } },
      orderBy: { date: "asc" },
      select: { date: true, high: true, close: true, volume: true },
    }));
    if (!rows.length) continue;
    stockBars += rows.length;
    symbols.push({
      ticker: s.symbol,
      bars: rows.map((b) => ({ date: isoDay(b.date), high: b.high, close: b.close, volume: b.volume })),
    });
  }
  const indexBars = idxRows.map((b) => ({ date: isoDay(b.date), close: b.close }));

  const ranking = computeXSectionRanking({ decisionDate: session, symbols, indexBars });
  const recordedAt = new Date().toISOString();
  const rows = buildDecisionRows({
    ranking,
    recordedAt,
    lastInputBarDate: lastInputBarDate!,
    inputBarCount: stockBars + indexBars.length,
    moduleBlobHashes,
  }).filter((r) => RECORDED_XSECTION_HYPOTHESES.includes(r.hypothesis));

  const before = readXDecisions(dir);
  const res = appendXDecisions(rows, dir);
  if (!res.ok) {
    console.error(`REFUSED (${res.refusal}): ${res.detail}`);
    await prisma.$disconnect();
    process.exit(3);
  }
  const all = readXDecisions(dir);
  const cohorts = assignCohorts(all);
  if (before.length && res.written && cohorts[cohorts.length - 1] !== cohorts[before.length - 1]) {
    console.error("COHORT CHANGE: module blob hashes differ from an earlier row; the count restarts.");
  }
  console.log(
    `${session} (candidate; final only if the next session is in a new month) - ` +
    `nElig ${ranking.nElig} k ${ranking.k} H-A ${ranking.hA.state} - ` +
    `written ${res.written}, already present ${res.skippedDuplicates}`
  );
  console.log(
    `counted so far (cohort:hypothesis): ${JSON.stringify([...countedByCohort(all, indexBars.map((b) => b.date))])}`
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
