/**
 * Append outcomes for finished xsection months (§10). Reads `<dir>/xsection/decisions.ndjson`,
 * writes ONLY `<dir>/xsection/outcomes.ndjson`; no code path opens the decisions file
 * for writing. A decision is scored once x (the next month's execution session) exists,
 * and only if it is its month's FINAL candidate (month(e) != month(T)) and not LATE
 * against the actual e. Non-final candidates never get outcome rows.
 *
 *   npx tsx scripts/replay/append-xsection-outcomes.ts --dir "$REGISTRY_DIR"
 */
import "../load-env";
import { prisma } from "../../src/lib/prisma";
import { describeDatabaseUrl } from "../load-env";
import { isoDay } from "../../src/lib/replay/point-in-time-guard";
import { deriveExecutionSessions, type OutcomeBar } from "../../src/lib/prospective/xsection-outcomes";
import {
  appendXOutcomes,
  buildXOutcomeRow,
  readXDecisions,
  readXOutcomes,
} from "../../src/lib/prospective/xsection-store";
import { resolveCandidate } from "../../src/lib/prospective/xsection-recorder";
import { XSECTION_MIN_ELIGIBLE } from "../../src/lib/research/xsection-ranking";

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
  if (!dir) {
    console.error("usage: --dir <registry worktree>");
    process.exit(2);
  }
  console.error(`xsection outcomes -> ${describeDatabaseUrl()} (read-only on the database)`);

  const decisions = readXDecisions(dir);
  const outcomes = readXOutcomes(dir);
  const done = new Set(outcomes.map((o) => o.decisionEntryHash));
  const idxAll = await wr(() => prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX" },
    orderBy: { date: "asc" },
    select: { date: true, open: true, close: true },
  }));
  const idx: OutcomeBar[] = idxAll.map((b) => ({ date: isoDay(b.date), open: b.open, close: b.close }));
  const idxDates = idx.map((b) => b.date);

  // Only the FINAL candidate of a month (next session in a later month, resolved from the
  // calendar alone), recorded before 09:00 ICT on the actual e, is ever scored.
  const pending = decisions.filter((d) => {
    if (done.has(d.entryHash)) return false;
    if (d.hypothesis !== "H-A" && d.nElig < XSECTION_MIN_ELIGIBLE) return false;
    const res = resolveCandidate(d, idxDates);
    return res.status === "FINAL" && !res.late;
  });
  console.error(`decisions ${decisions.length} - outcomes ${outcomes.length} - pending ${pending.length}`);
  if (!pending.length) {
    await prisma.$disconnect();
    return;
  }

  // Oldest first so each month can chain its drift weights from the previous one.
  const ordered = [...pending].sort((a, b) => (a.decisionDate < b.decisionDate ? -1 : 1));
  const sym = new Map<string, string>();
  for (const s of await wr(() => prisma.stockSymbol.findMany({ select: { id: true, symbol: true } }))) {
    sym.set(s.symbol, s.id);
  }

  let written = 0, notReady = 0, noIndex = 0;
  const rowsByKey = new Map(outcomes.map((o) => [`${o.hypothesis}|${o.x}`, o]));
  for (const d of ordered) {
    const ex = deriveExecutionSessions(idxDates, d.decisionDate);
    if (!ex) { notReady++; continue; }

    const tickers = new Set<string>(d.ranked.map((r) => r.ticker));
    const barsByTicker: Record<string, OutcomeBar[]> = {};
    for (const t of tickers) {
      const id = sym.get(t);
      if (!id) continue;
      // From T (previous close for the gap test) through x.
      const rows = await wr(() => prisma.stockDailyBar.findMany({
        where: { symbolId: id, date: { gte: new Date(d.decisionDate), lte: new Date(`${ex.x}T23:59:59.999Z`) } },
        orderBy: { date: "asc" },
        select: { date: true, open: true, close: true },
      }));
      barsByTicker[t] = rows.map((b) => ({ date: isoDay(b.date), open: b.open, close: b.close }));
    }
    // Previous month's outcome for this hypothesis, if it ended at this e.
    const prevOutcome = rowsByKey.get(`${d.hypothesis}|${ex.e}`) ?? null;
    const row = buildXOutcomeRow({
      decision: d,
      e: ex.e,
      x: ex.x,
      barsByTicker,
      indexBars: idx.filter((b) => b.date >= d.decisionDate && b.date <= ex.x),
      prevOutcome,
      outcomeRecordedAt: new Date().toISOString(),
    });
    if (!row) { noIndex++; continue; }
    const res = appendXOutcomes([row], dir);
    if (!res.ok) {
      console.error(`REFUSED (${res.refusal}): ${res.detail}`);
      await prisma.$disconnect();
      process.exit(3);
    }
    rowsByKey.set(`${d.hypothesis}|${row.x}`, row);
    written += res.written;
  }
  console.log(
    `written ${written} - not settled yet ${notReady} - no index endpoint ${noIndex}`
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
