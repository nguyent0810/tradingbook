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
 *   SPL  (another agent) a 2-for-1 split that cannot be written on the position
 *        (a trigger on paper_positions drops the update): the position stays
 *        in the old price, and its value and the NAV must not jump
 * Then: the job on the ex-date, the job again (nothing to do), the next session.
 *
 * And two sessions on which the database refuses to store decisions (a trigger
 * on agent_decisions that this script creates and removes):
 *   - refused once: the job fails, the agents concerned execute nothing, the
 *     next run stores the rest, executes and closes the session out;
 *   - refused every time: the session is completed on the third such run, and
 *     its summary says what was left out.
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
const D0 = ALL.at(-5)!; // positions are opened here
const D1 = ALL.at(-4)!; // the ex-date
const D2 = ALL.at(-3)!;
const D3 = ALL.at(-2)!; // decisions refused once
const D4 = ALL.at(-1)!; // decisions refused every time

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
    // A 2-for-1 split the database will not let the job put on the position.
    SPL: series("SPL", 620, { start: 40, exFactor: 0.5, reloaded: true, flat: true }),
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

  // A fourth position, in another agent's portfolio: SPL, split 2-for-1 on D1.
  // A trigger silently drops the update that would rescale it, so the job
  // reports "position_kept_changing" and leaves it in the old price. What the
  // session then says the position is worth is what is rehearsed.
  const other = await prisma.paperAgent.findFirstOrThrow({
    where: { slug: { not: "swing_trader" }, active: true, portfolio: { isNot: null } },
    orderBy: { slug: "asc" },
    include: { portfolio: true },
  });
  const splEntry = closeOn("SPL", D0).close;
  const spl = await prisma.paperPosition.create({
    data: {
      portfolioId: other.portfolio!.id, symbol: "SPL", quantity: 1000, avgEntryKvnd: splEntry,
      stopLossKvnd: round2(splEntry * 0.94), takeProfitKvnd: round2(splEntry * 1.3),
      riskAmountVnd: BigInt(Math.round(splEntry * 0.06 * 1000 * 1000)), initialRiskPerShareKvnd: round2(splEntry * 0.06),
      highWaterMarkKvnd: splEntry, openedAt: d(D0), lastMarkedSession: d(D0),
    },
  });
  await prisma.paperPortfolio.update({ where: { id: other.portfolio!.id }, data: { cashVnd: { decrement: BigInt(Math.round(splEntry * 1000 * 1000)) } } });
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION rehearsal_refuse_rescale() RETURNS trigger AS $$
    BEGIN
      IF NEW.symbol = 'SPL' AND NEW.corporate_action_session IS DISTINCT FROM OLD.corporate_action_session THEN
        RETURN NULL;
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS rehearsal_refuse_rescale ON paper_positions`);
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER rehearsal_refuse_rescale BEFORE UPDATE ON paper_positions FOR EACH ROW EXECUTE FUNCTION rehearsal_refuse_rescale()`
  );
  /** What the session's snapshot says SPL is worth, and the NAV beside it. */
  const splOn = async (day: string) => {
    const snap = await prisma.portfolioSnapshot.findUnique({ where: { portfolioId_sessionDate: { portfolioId: other.portfolio!.id, sessionDate: d(day) } } });
    const holding = ((snap?.holdingsJson ?? []) as { symbol: string; quantity: number; markKVnd: number; valuation?: string; positionId?: string }[]).find((h) => h.symbol === "SPL");
    const perf = await prisma.agentPerformanceDaily.findFirst({ where: { agentId: other.id, sessionDate: d(day) } });
    return {
      holding,
      valueVnd: holding ? Math.round(holding.markKVnd * 1000 * holding.quantity) : null,
      snapshotNav: snap ? Number(snap.navVnd) : null,
      performanceNav: perf ? Number(perf.navVnd) : null,
    };
  };
  const splCostVnd = Math.round(splEntry * 1000 * 1000);
  const exdD1 = closeOn("EXD", D1);
  const refD1 = closeOn("REF", D1);
  console.log(`[rehearsal] EXD on ${D1}: reference ${exdD1.basicPrice}, low ${exdD1.low} (old stop ${opened.EXD!.stop}); REF: reference ${refD1.basicPrice}, low ${refD1.low} (old stop ${opened.REF!.stop})`);
  check(exdD1.low < opened.EXD!.stop && refD1.low < opened.REF!.stop, "the set-up is a real trap: without a rescale both stops are under water on the ex-date");

  // ── Run 1: the ex-date ──────────────────────────────────────────────────
  // A run takes over a session another run left STARTED only after 15 minutes:
  // the clock is moved on by hand between the runs of one session.
  let clock = new Date(`${D4}T12:00:00.000Z`).getTime();
  const now = () => new Date(clock);
  const laterRun = () => {
    clock += 20 * 60 * 1000;
  };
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
      positionsNotAdjusted?: { symbol: string; agentSlug: string; factor: number | null; why: string; valuation?: string; markKvnd?: number }[];
      heldWithAdjustment?: unknown[];
      agents?: Record<string, { qualifying: number; fillable: number; shown: number; held: number }>;
    };
  };
  check(summary.universeMode === "free", "its summary says universeMode free", summary.universeMode);
  const applied = summary.freeUniverse?.corporateActionsApplied ?? [];
  const exd = applied.find((a) => a.symbol === "EXD");
  const ref = applied.find((a) => a.symbol === "REF");
  check(applied.length === 2, "two positions were rescaled, and CTL was not", applied);
  // Stored prices have two decimals, so the factor read from them is 0.8 to
  // three or four digits: the share count can be one short of 1,250, the rest
  // being paid as a fraction.
  check(
    !!exd && exd.source === "adjusted_prices" && Math.abs(exd.factor - 0.8) < 0.002 && exd.quantityBefore === 1000 &&
      exd.quantityAfter === Math.floor(1000 / exd.factor + 1e-6) && exd.quantityAfter >= 1249 &&
      (exd.quantityAfter === 1250 || exd.cashVnd > 0),
    "EXD: factor 0.8 from the stored adjusted prices: the whole shares of 1,000 / factor, the fraction in cash", exd);
  // The reference price is a rounded price, so this factor is 0.5 to three or
  // four digits, not exactly: the share count can be one short of 2,000, and the
  // rest is paid as a fraction.
  const refShares = ref ? 1000 / ref.factor : 0;
  check(
    !!ref && ref.source === "reference_price" && Math.abs(ref.factor - 0.5) < 0.002 && ref.quantityBefore === 1000 &&
      ref.quantityAfter === Math.floor(refShares + 1e-6) &&
      ref.cashVnd === Math.round((refShares - ref.quantityAfter) * refD1.basicPrice * 1000),
    "REF: factor 0.5 from the reference price (rows not reloaded): the whole shares of 1,000 / factor, the fraction in cash", ref);
  const left1 = summary.freeUniverse?.positionsNotAdjusted ?? [];
  const splD1 = closeOn("SPL", D1);
  check(
    left1.length === 1 && left1[0]!.symbol === "SPL" && left1[0]!.agentSlug === other.slug && left1[0]!.why === "position_kept_changing" &&
      Math.abs((left1[0]!.factor ?? 0) - 0.5) < 0.002,
    "SPL, and only SPL, was left unadjusted: the rescale could not be written (factor 0.5)", left1);
  check(left1[0]?.valuation === "pre_adjustment_basis" && Math.abs((left1[0]?.markKvnd ?? 0) - splD1.close / (left1[0]?.factor ?? 1)) < 1e-6,
    "the summary says how it was valued: the close put back on the old price (close / factor)", left1[0]);
  const spl1 = await splOn(D1);
  const splNow = await prisma.paperPosition.findUniqueOrThrow({ where: { id: spl.id }, include: { trades: true } });
  check(splNow.quantity === 1000 && splNow.avgEntryKvnd === splEntry && splNow.corporateActionSession === null && splNow.trades.length === 0 && splNow.status === "OPEN",
    "SPL: the position is as it was (1,000 shares, old entry), and it was not stopped out",
    { quantity: splNow.quantity, entry: splNow.avgEntryKvnd, status: splNow.status });
  check(spl1.holding?.valuation === "pre_adjustment_basis" && spl1.holding.quantity === 1000 && spl1.holding.positionId === spl.id,
    "SPL: the snapshot's holding is marked as an estimate, with the id of its position", spl1.holding);
  // The day's move of a flat series is a fraction of a percent. Close × old
  // quantity, as it was written before, would be half the cost.
  check(spl1.valueVnd != null && Math.abs(spl1.valueVnd / splCostVnd - 1) < 0.02,
    "SPL: its value on the ex-date is within 2% of the day before: the NAV does not jump",
    { costVnd: splCostVnd, valueVnd: spl1.valueVnd, atCloseTimesOldQuantity: Math.round(splD1.close * 1000 * 1000) });
  check(spl1.snapshotNav != null && spl1.snapshotNav === spl1.performanceNav,
    "SPL's agent: the snapshot and the performance row carry the same NAV", { snapshot: spl1.snapshotNav, performance: spl1.performanceNav });
  const ctlSnap = await prisma.portfolioSnapshot.findUnique({ where: { portfolioId_sessionDate: { portfolioId, sessionDate: d(D1) } } });
  check(((ctlSnap?.holdingsJson ?? []) as { valuation?: string; positionId?: string }[]).every((h) => h.valuation === undefined && h.positionId === undefined),
    "no holding of the other portfolio (EXD, REF, CTL) carries an estimate", ctlSnap?.holdingsJson);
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
  const left3 = summary3.freeUniverse?.positionsNotAdjusted ?? [];
  check((summary3.freeUniverse?.corporateActionsApplied ?? []).length === 0 && left3.length === 1 && left3[0]!.symbol === "SPL" && left3[0]!.valuation === "pre_adjustment_basis",
    "on the next session nothing is rescaled again, and SPL is still reported unadjusted, with its estimate",
    { applied: summary3.freeUniverse?.corporateActionsApplied, notAdjusted: summary3.freeUniverse?.positionsNotAdjusted, errors: summary3.errors });
  const after = await prisma.paperPosition.findMany({ where: { portfolioId, symbol: { in: ["EXD", "REF"] } } });
  check(after.every((p) => iso(p.corporateActionSession ?? d("2000-01-01")) === D1), "both positions still carry the ex-date as their price basis");
  const spl3 = await splOn(D2);
  check(spl3.holding?.valuation === "pre_adjustment_basis" && spl3.valueVnd != null && spl1.valueVnd != null && Math.abs(spl3.valueVnd / spl1.valueVnd - 1) < 0.02 && spl3.snapshotNav === spl3.performanceNav,
    "SPL on the next session: still an estimate, within 2% of the ex-date's value, same NAV in snapshot and performance",
    { exDate: spl1.valueVnd, next: spl3.valueVnd, holding: spl3.holding });

  // ── Decisions the database refuses ──────────────────────────────────────
  // After the session's first decision, every further insert is refused for as
  // long as the session is listed in rehearsal_fault.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS rehearsal_fault (on_session date PRIMARY KEY)`);
  await prisma.$executeRawUnsafe(`TRUNCATE rehearsal_fault`);
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION rehearsal_refuse_decision() RETURNS trigger AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM rehearsal_fault f WHERE f.on_session = NEW.session_date)
         AND (SELECT count(*) FROM agent_decisions d WHERE d.session_date = NEW.session_date) >= 1 THEN
        RAISE EXCEPTION 'rehearsal: this decision is refused';
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS rehearsal_refuse_decision ON agent_decisions`);
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER rehearsal_refuse_decision BEFORE INSERT ON agent_decisions FOR EACH ROW EXECUTE FUNCTION rehearsal_refuse_decision()`
  );
  const portfolios = await prisma.paperPortfolio.count();
  const addSession = async (day: string) => {
    await prisma.marketDailyBar.createMany({ data: only(day) });
    await prisma.indexDailyBar.createMany({ data: indexRows.filter((r) => iso(r.date) === day) });
  };
  type Waiting = { decisionWriteFailures?: number; decisionsNotWritten?: string[] };
  const ordersOf = (day: string) =>
    prisma.paperOrder.findMany({
      where: { sessionDate: d(day), decisionId: { not: null } },
      select: { symbol: true, portfolio: { select: { agent: { select: { slug: true } } } } },
    });

  // Refused once.
  await addSession(D3);
  await prisma.$executeRawUnsafe(`INSERT INTO rehearsal_fault VALUES ('${D3}')`);
  const run4 = await runPaperLabDailyJob(prisma, { now });
  const ledger4 = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate: d(D3) } });
  const waiting4 = (ledger4?.summaryJson ?? {}) as Waiting;
  console.log(`[rehearsal] ${D3}, decisions refused: ok=${run4.ok}${run4.ok ? "" : ` error=${run4.error.slice(0, 220)}`}`);
  check(!run4.ok && /could not be stored/.test(run4.ok ? "" : run4.error), `${D3}: with decisions refused the job fails and says why`, run4.ok ? "ok" : run4.error);
  check(ledger4?.status === "STARTED" && waiting4.decisionWriteFailures === 1 && (waiting4.decisionsNotWritten ?? []).length > 0,
    "the session stays STARTED, with the count of such failures (1) and the decisions concerned on its row",
    { status: ledger4?.status, waiting4 });
  const waitingAgents = new Set((waiting4.decisionsNotWritten ?? []).map((n) => n.split(":")[0]!));
  const early = await ordersOf(D3);
  check(early.every((o) => !waitingAgents.has(o.portfolio.agent.slug)),
    "no agent with a decision missing has executed anything",
    early.filter((o) => waitingAgents.has(o.portfolio.agent.slug)));
  check((await prisma.portfolioSnapshot.count({ where: { sessionDate: d(D3) } })) === 0, "and the session was not closed out (no snapshot)");
  const storedEarly = await prisma.agentDecision.count({ where: { sessionDate: d(D3) } });

  await prisma.$executeRawUnsafe(`TRUNCATE rehearsal_fault`);
  laterRun();
  const run5 = await runPaperLabDailyJob(prisma, { now });
  const ledger5 = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate: d(D3) } });
  const summary5 = (ledger5?.summaryJson ?? {}) as typeof summary & { decisionWriteFailures?: number };
  const storedLate = await prisma.agentDecision.count({ where: { sessionDate: d(D3) } });
  const late = await ordersOf(D3);
  console.log(`[rehearsal] ${D3}, resumed: ok=${run5.ok}; decisions ${storedEarly} -> ${storedLate}; orders ${early.length} -> ${late.length}`);
  check(run5.ok && ledger5?.status === "COMPLETED", "the next run resumes the session and completes it", { ok: run5.ok, status: ledger5?.status });
  check(storedLate > storedEarly && (summary5.decisionsNotWritten ?? []).length === 0 && summary5.decisionWriteFailures === 1,
    "the missing decisions are stored now; the summary keeps the count of failures (1) and lists nothing as not written",
    { storedEarly, storedLate, notWritten: summary5.decisionsNotWritten, failures: summary5.decisionWriteFailures });
  check([...waitingAgents].some((slug) => late.some((o) => o.portfolio.agent.slug === slug)),
    "and the agents that had waited have executed", { waiting: [...waitingAgents], executed: [...new Set(late.map((o) => o.portfolio.agent.slug))] });
  check((await prisma.portfolioSnapshot.count({ where: { sessionDate: d(D3) } })) === portfolios, "the session was closed out once (one snapshot per portfolio)");
  check(!(summary5.errors ?? []).some((e) => e.startsWith("GAVE UP")), "nothing was given up", summary5.errors);

  // Refused every time.
  await addSession(D4);
  await prisma.$executeRawUnsafe(`INSERT INTO rehearsal_fault VALUES ('${D4}')`);
  const tries: { ok: boolean; failures: number | undefined; status: string | undefined }[] = [];
  for (let i = 0; i < 3; i += 1) {
    if (i > 0) laterRun();
    const run = await runPaperLabDailyJob(prisma, { now });
    const row = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate: d(D4) } });
    tries.push({ ok: run.ok, failures: ((row?.summaryJson ?? {}) as Waiting).decisionWriteFailures, status: row?.status });
  }
  console.log(`[rehearsal] ${D4}, decisions refused every time: ${JSON.stringify(tries)}`);
  check(
    JSON.stringify(tries) ===
      JSON.stringify([
        { ok: false, failures: 1, status: "STARTED" },
        { ok: false, failures: 2, status: "STARTED" },
        { ok: true, failures: 3, status: "COMPLETED" },
      ]),
    `${D4}: two runs fail and wait, the third completes the session`, tries);
  const ledger6 = await prisma.paperLabSessionRun.findUnique({ where: { sessionDate: d(D4) } });
  const summary6 = (ledger6?.summaryJson ?? {}) as typeof summary;
  check((summary6.decisionsNotWritten ?? []).length > 0 && (summary6.errors ?? []).some((e) => e.startsWith("GAVE UP")),
    "its summary lists the decisions it was completed without, and has a line starting GAVE UP",
    { notWritten: summary6.decisionsNotWritten, errors: summary6.errors });
  check((await prisma.portfolioSnapshot.count({ where: { sessionDate: d(D4) } })) === portfolios, "and it was closed out (one snapshot per portfolio)");

  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS rehearsal_refuse_decision ON agent_decisions`);
  await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS rehearsal_refuse_decision()`);
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS rehearsal_fault`);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS rehearsal_refuse_rescale ON paper_positions`);
  await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS rehearsal_refuse_rescale()`);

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
