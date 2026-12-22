/**
 * The whole Paper Lab daily job, in the free universe, run through an ex-date
 * against a real Postgres. LOCAL DATABASES ONLY: it refuses any host that is
 * not 127.0.0.1 or localhost, because it empties and fills the tables it uses.
 *
 *   docker run -d --name tb-job -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:55432:5432 postgres:15-alpine
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres DIRECT_URL=$DATABASE_URL npx prisma migrate deploy
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres npx tsx scripts/paper-lab-ex-date-rehearsal.ts
 *
 * What it sets up: 620 made-up stocks with 210 sessions of bars, the nine
 * agents, and three positions of one agent opened on the session before the
 * ex-date:
 *   EXD  ex-date of factor 0.8, the stored adjusted prices show it (reload ran)
 *   REF  ex-date of factor 0.5, the stored rows do NOT show it yet: only the
 *        exchange's reference price does
 *   CTL  nothing happens
 * Then: the job on the ex-date, the job again (nothing to do), the next session.
 *
 * Exit code 0 when every check holds, 1 otherwise.
 */
import { prisma } from "../src/lib/prisma";
import { runPaperLabDailyJob } from "../src/lib/paper-lab/jobs/run-paper-lab-daily-job";
import { seedPaperAgents } from "./seed-paper-agents-lib";

const url = process.env.DATABASE_URL ?? "";
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
})();
if (host !== "127.0.0.1" && host !== "localhost") {
  console.error(`refused: DATABASE_URL host is "${host || "(unset)"}", this script only runs against 127.0.0.1 or localhost`);
  process.exit(1);
}
process.env.PAPER_LAB_FREE_UNIVERSE = "true";
process.env.PAPER_LAB_DNA_ENGINE = "true";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Weekdays ending on `last`, oldest first. */
function sessions(last: string, count: number): string[] {
  const out: string[] = [];
  for (let t = d(last).getTime(); out.length < count; t -= 86_400_000) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) out.unshift(iso(new Date(t)));
  }
  return out;
}

const ALL = sessions("2026-12-22", 212);
const D0 = ALL.at(-3)!; // positions are opened here
const D1 = ALL.at(-2)!; // the ex-date
const D2 = ALL.at(-1)!;

/** Deterministic noise in [-1, 1). */
function noise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}
const round2 = (v: number) => Math.round(v * 100) / 100;

type Bar = {
  symbol: string; date: Date; floor: string; type: string;
  open: number; high: number; low: number; close: number;
  basicPrice: number; ceilingPrice: number; floorPrice: number;
  adOpen: number; adHigh: number; adLow: number; adClose: number; adjustedAsOf: Date;
  nmVolume: number; nmValue: number; ptVolume: number; ptValue: number; source: string;
};

/**
 * One symbol's rows. `exFactor` on D1: raw prices fall by it on D1. `reloaded`
 * says whether the rows before D1 already carry the new adjusted prices.
 */
function series(symbol: string, index: number, opts: { start: number; exFactor?: number; reloaded?: boolean; flat?: boolean }): Bar[] {
  const floor = index % 10 < 4 ? "HOSE" : index % 10 < 6 ? "HNX" : "UPCOM";
  const band = floor === "HOSE" ? 0.07 : floor === "HNX" ? 0.1 : 0.15;
  const rows: Bar[] = [];
  let prev = opts.start;
  for (let i = 0; i < ALL.length; i++) {
    const day = ALL[i]!;
    const exDay = opts.exFactor != null && day === D1;
    const basic = round2(exDay ? prev * opts.exFactor! : prev);
    const drift = opts.flat ? 0.002 * noise(index * 1000 + i) : 0.0015 + 0.012 * noise(index * 1000 + i);
    const close = round2(Math.max(1, basic * (1 + drift)));
    const open = round2(basic * (1 + 0.003 * noise(index * 777 + i)));
    const high = round2(Math.max(open, close) * 1.004);
    const low = round2(Math.min(open, close) * 0.996);
    // Adjusted = raw, except rows before an ex-date the feed has re-adjusted.
    const ratio = opts.exFactor != null && opts.reloaded && day < D1 ? opts.exFactor : 1;
    const volume = 800_000 + Math.round(400_000 * Math.abs(noise(index * 31 + i)));
    rows.push({
      symbol, date: d(day), floor, type: "STOCK",
      open, high, low, close,
      basicPrice: basic, ceilingPrice: round2(basic * (1 + band)), floorPrice: round2(basic * (1 - band)),
      adOpen: round2(open * ratio), adHigh: round2(high * ratio), adLow: round2(low * ratio), adClose: round2(close * ratio),
      adjustedAsOf: d(D2), nmVolume: volume, nmValue: Math.round(volume * close * 1000), ptVolume: 0, ptValue: 0,
      source: "rehearsal",
    });
    prev = close;
  }
  return rows;
}

const checks: { ok: boolean; what: string; detail?: string }[] = [];
const check = (ok: boolean, what: string, detail?: unknown) => {
  checks.push({ ok, what, detail: detail === undefined ? undefined : JSON.stringify(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${!ok && detail !== undefined ? `\n      ${JSON.stringify(detail)}` : ""}`);
};

async function main() {
  console.log(`[rehearsal] database host: ${host}. Sessions: opened ${D0}, ex-date ${D1}, next ${D2}`);

  // Empty what the job reads and writes.
  await prisma.$executeRawUnsafe(
    `TRUNCATE paper_lab_session_runs, paper_trades, paper_orders, paper_positions, portfolio_snapshots, agent_decisions, market_daily_bars, system_logs RESTART IDENTITY CASCADE`
  );
  await prisma.indexDailyBar.deleteMany({ where: { symbol: "VNINDEX" } });
  await seedPaperAgents();
  await prisma.paperPortfolio.updateMany({ data: { cashVnd: BigInt(500_000_000) } });

  // Bars. Everything through D1 now; D2 is held back.
  const special: Record<string, Bar[]> = {
    EXD: series("EXD", 0, { start: 50, exFactor: 0.8, reloaded: true, flat: true }),
    REF: series("REF", 1, { start: 30, exFactor: 0.5, reloaded: false, flat: true }),
    CTL: series("CTL", 2, { start: 20, flat: true }),
  };
  const all: Bar[] = [...Object.values(special).flat()];
  for (let i = 3; i < 620; i++) {
    all.push(...series(`S${String(i).padStart(3, "0")}`, i, { start: 8 + (i % 60) }));
  }
  const upTo = (last: string) => all.filter((b) => iso(b.date) <= last);
  const only = (day: string) => all.filter((b) => iso(b.date) === day);
  const first = upTo(D1);
  for (let i = 0; i < first.length; i += 5000) await prisma.marketDailyBar.createMany({ data: first.slice(i, i + 5000) });
  let indexClose = 1200;
  const indexRows = ALL.map((day, i) => {
    indexClose = round2(indexClose * (1 + 0.001 + 0.006 * noise(i + 5)));
    return { symbol: "VNINDEX", date: d(day), open: indexClose, high: indexClose * 1.003, low: indexClose * 0.997, close: indexClose, volume: 5e8, source: "rehearsal" };
  });
  await prisma.indexDailyBar.createMany({ data: indexRows.filter((r) => iso(r.date) <= D1) });

  // Three positions of one agent, opened on D0 at D0's close.
  const agent = await prisma.paperAgent.findFirstOrThrow({ where: { slug: "swing_trader" }, include: { portfolio: true } });
  const portfolioId = agent.portfolio!.id;
  const closeOn = (symbol: string, day: string) => special[symbol]!.find((b) => iso(b.date) === day)!;
  const opened: Record<string, { quantity: number; entry: number; stop: number; target: number }> = {};
  let cost = 0;
  for (const symbol of ["EXD", "REF", "CTL"]) {
    const entry = closeOn(symbol, D0).close;
    const stop = round2(entry * 0.94);
    const target = round2(entry * 1.3);
    opened[symbol] = { quantity: 1000, entry, stop, target };
    cost += Math.round(entry * 1000 * 1000);
    await prisma.paperPosition.create({
      data: {
        portfolioId, symbol, quantity: 1000, avgEntryKvnd: entry, stopLossKvnd: stop, takeProfitKvnd: target,
        riskAmountVnd: BigInt(Math.round((entry - stop) * 1000 * 1000)), initialRiskPerShareKvnd: round2(entry - stop),
        highWaterMarkKvnd: entry, openedAt: d(D0), lastMarkedSession: d(D0),
      },
    });
  }
  await prisma.paperPortfolio.update({ where: { id: portfolioId }, data: { cashVnd: { decrement: BigInt(cost) } } });
  console.log(`[rehearsal] positions:`, JSON.stringify(opened));
  const exdD1 = closeOn("EXD", D1);
  const refD1 = closeOn("REF", D1);
  console.log(`[rehearsal] EXD on ${D1}: reference ${exdD1.basicPrice}, low ${exdD1.low} (old stop ${opened.EXD!.stop}); REF: reference ${refD1.basicPrice}, low ${refD1.low} (old stop ${opened.REF!.stop})`);
  check(exdD1.low < opened.EXD!.stop && refD1.low < opened.REF!.stop, "the set-up is a real trap: without a rescale both stops are under water on the ex-date");

  // ── Run 1: the ex-date ──────────────────────────────────────────────────
  const now = () => new Date(`${D2}T12:00:00.000Z`);
  let t = Date.now();
  const run1 = await runPaperLabDailyJob(prisma, { now });
  console.log(`[rehearsal] run 1: ${Date.now() - t} ms, ok=${run1.ok}${run1.ok ? "" : ` error=${run1.error}`}`);
  check(run1.ok, "run 1 (the ex-date) ends ok", run1.ok ? undefined : run1.error);

  const ledger1 = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate: d(D1) } });
  check(ledger1?.status === "COMPLETED", `the session ${D1} is COMPLETED in the ledger`, ledger1?.status);
  const summary = (ledger1?.summaryJson ?? {}) as {
    universeMode?: string; errors?: string[]; decisionsNotWritten?: string[];
    freeUniverse?: {
      screenedSymbols?: number;
      corporateActionsApplied?: { symbol: string; factor: number; source: string; quantityBefore: number; quantityAfter: number; cashVnd: number; fractionRealizedVnd: number }[];
      positionsNotAdjusted?: unknown[];
      heldWithAdjustment?: unknown[];
      agents?: Record<string, { qualifying: number; fillable: number; shown: number; held: number }>;
    };
  };
  check(summary.universeMode === "free", "its summary says universeMode free", summary.universeMode);
  const applied = summary.freeUniverse?.corporateActionsApplied ?? [];
  const exd = applied.find((a) => a.symbol === "EXD");
  const ref = applied.find((a) => a.symbol === "REF");
  check(applied.length === 2, "two positions were rescaled, and CTL was not", applied);
  check(!!exd && exd.source === "adjusted_prices" && Math.abs(exd.factor - 0.8) < 0.002 && exd.quantityBefore === 1000 && exd.quantityAfter === 1250,
    "EXD: factor 0.8 from the stored adjusted prices, 1,000 shares become 1,250", exd);
  // The reference price is a rounded price, so this factor is 0.5 to three or
  // four digits, not exactly: the share count can be one short of 2,000, and the
  // rest is paid as a fraction.
  const refShares = ref ? 1000 / ref.factor : 0;
  check(
    !!ref && ref.source === "reference_price" && Math.abs(ref.factor - 0.5) < 0.002 && ref.quantityBefore === 1000 &&
      ref.quantityAfter === Math.floor(refShares + 1e-6) &&
      ref.cashVnd === Math.round((refShares - ref.quantityAfter) * refD1.basicPrice * 1000),
    "REF: factor 0.5 from the reference price (rows not reloaded): the whole shares of 1,000 / factor, the fraction in cash", ref);
  check((summary.freeUniverse?.positionsNotAdjusted ?? []).length === 0, "no position was left unadjusted", summary.freeUniverse?.positionsNotAdjusted);
  check((summary.decisionsNotWritten ?? []).length === 0, "every decision was stored", summary.decisionsNotWritten);
  console.log(`[rehearsal] screened ${summary.freeUniverse?.screenedSymbols}; swing_trader: ${JSON.stringify(summary.freeUniverse?.agents?.swing_trader)}; errors: ${JSON.stringify(summary.errors)}`);

  const positions1 = await prisma.paperPosition.findMany({ where: { portfolioId, symbol: { in: ["EXD", "REF", "CTL"] } }, include: { trades: true } });
  const pos = (symbol: string) => positions1.find((p) => p.symbol === symbol)!;
  const stoppedOut = positions1.flatMap((p) => p.trades.filter((tr) => tr.exitReason === "STOP_LOSS_HIT").map(() => p.symbol));
  check(stoppedOut.length === 0, "none of the three was stopped out by the adjustment", stoppedOut);
  check(Math.abs(pos("EXD").avgEntryKvnd - opened.EXD!.entry * 0.8) < 0.02 && Math.abs(pos("EXD").stopLossKvnd - opened.EXD!.stop * 0.8) < 0.02 && iso(pos("EXD").corporateActionSession ?? d("2000-01-01")) === D1,
    "EXD: entry and stop are in the new price and the position is stamped with the ex-date",
    { entry: pos("EXD").avgEntryKvnd, stop: pos("EXD").stopLossKvnd, stamped: pos("EXD").corporateActionSession });
  check(Math.abs(pos("REF").avgEntryKvnd - opened.REF!.entry * 0.5) < 0.02 && iso(pos("REF").corporateActionSession ?? d("2000-01-01")) === D1,
    "REF: entry is in the new price and the position is stamped with the ex-date", { entry: pos("REF").avgEntryKvnd });
  check(pos("CTL").corporateActionSession === null && pos("CTL").avgEntryKvnd === opened.CTL!.entry, "CTL: untouched", { entry: pos("CTL").avgEntryKvnd });
  check(positions1.every((p) => iso(p.lastMarkedSession ?? d("2000-01-01")) === D1 || p.status === "CLOSED"), "all three were checked against the ex-date's bar");

  const counts1 = {
    decisions: await prisma.agentDecision.count(),
    orders: await prisma.paperOrder.count(),
    positions: await prisma.paperPosition.count(),
    snapshots: await prisma.portfolioSnapshot.count(),
  };
  const cash1 = (await prisma.paperPortfolio.findMany({ orderBy: { id: "asc" }, select: { cashVnd: true } })).map((p) => p.cashVnd.toString());
  console.log(`[rehearsal] after run 1: ${JSON.stringify(counts1)}`);
  check(counts1.decisions > 0, "the agents decided (the session was really traded)", counts1);

  // ── Run 2: same data, nothing pending ───────────────────────────────────
  t = Date.now();
  const run2 = await runPaperLabDailyJob(prisma, { now });
  console.log(`[rehearsal] run 2: ${Date.now() - t} ms, ok=${run2.ok}`);
  const counts2 = {
    decisions: await prisma.agentDecision.count(),
    orders: await prisma.paperOrder.count(),
    positions: await prisma.paperPosition.count(),
    snapshots: await prisma.portfolioSnapshot.count(),
  };
  const cash2 = (await prisma.paperPortfolio.findMany({ orderBy: { id: "asc" }, select: { cashVnd: true } })).map((p) => p.cashVnd.toString());
  check(run2.ok && JSON.stringify(counts1) === JSON.stringify(counts2) && JSON.stringify(cash1) === JSON.stringify(cash2),
    "run again on the same data: no new decision, order, position or snapshot, cash unchanged", { counts1, counts2 });
  const again = await prisma.paperPosition.findMany({ where: { portfolioId, symbol: { in: ["EXD", "REF"] } } });
  check(again.every((p) => p.status === "CLOSED" || p.quantity === positions1.find((q) => q.id === p.id)!.quantity), "the rescale was not applied a second time");

  // ── Run 3: the next session ─────────────────────────────────────────────
  await prisma.marketDailyBar.createMany({ data: only(D2) });
  await prisma.indexDailyBar.createMany({ data: indexRows.filter((r) => iso(r.date) === D2) });
  t = Date.now();
  const run3 = await runPaperLabDailyJob(prisma, { now });
  console.log(`[rehearsal] run 3: ${Date.now() - t} ms, ok=${run3.ok}${run3.ok ? "" : ` error=${run3.error}`}`);
  const ledger3 = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate: d(D2) } });
  check(run3.ok && ledger3?.status === "COMPLETED", `the next session ${D2} is COMPLETED`, ledger3?.status);
  const summary3 = (ledger3?.summaryJson ?? {}) as typeof summary;
  check((summary3.freeUniverse?.corporateActionsApplied ?? []).length === 0 && (summary3.freeUniverse?.positionsNotAdjusted ?? []).length === 0,
    "on the next session nothing is rescaled again and nothing is left unadjusted",
    { applied: summary3.freeUniverse?.corporateActionsApplied, notAdjusted: summary3.freeUniverse?.positionsNotAdjusted, errors: summary3.errors });
  const after = await prisma.paperPosition.findMany({ where: { portfolioId, symbol: { in: ["EXD", "REF"] } } });
  check(after.every((p) => iso(p.corporateActionSession ?? d("2000-01-01")) === D1), "both positions still carry the ex-date as their price basis");

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length} of ${checks.length} checks hold`);
  return failed.length === 0 ? 0 : 1;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (error) => {
    console.error("ERR", error);
    await prisma.$disconnect();
    process.exit(1);
  });
