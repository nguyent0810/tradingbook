/**
 * Gate 1 alternatives study — READ-ONLY.
 * Preregistration: docs/trading/replay/GATE1-ALTERNATIVES-PREREGISTRATION.md
 *
 *   npx tsx scripts/replay/run-gate1-alternatives.ts            # replay + analyse
 *   npx tsx scripts/replay/run-gate1-alternatives.ts --from-cache  # analyse only
 *
 * Writes docs/trading/replay/gate1-alt/{signals.ndjson,index.json,results.json}.
 */
import "../load-env";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { evaluateMarketRegime } from "../../src/lib/playbook/gate1-market";
import {
  alternativeFiltersAt,
  filterKeeps,
  FILTER_LABELS,
  type FilterId,
} from "../../src/lib/research/gate1-alternatives";

const OUT_DIR = "docs/trading/replay/gate1-alt";
const MIN_SESSION = "2015-01-01";
const FEE_PCT = 0.4; // ROUND_TRIP_FEE_FRAC × 100
const SWITCH_COST_PCT = 0.2;
const BOOT = 10_000;
const SEED = 20261210;
const ALPHA = 0.05 / 3;
const FILTERS: FilterId[] = ["F0", "F1", "F2", "F3", "F4"];

type IdxBar = { date: string; open: number; high: number; low: number; close: number; volume: number };
type Row = {
  symbol: string;
  sessionDate: string;
  quality: "A" | "B";
  gate1Level: "PASS" | "WARNING" | "FAIL";
  returnPct: number | null;
  exitReason: string | null;
  rMultiple: number | null;
};

async function replayToCache(): Promise<void> {
  const { prisma } = await import("../../src/lib/prisma");
  const { describeDatabaseUrl } = await import("../load-env");
  const { runReplay } = await import("../../src/lib/replay/replay-engine");
  console.error(`DATABASE_URL: ${describeDatabaseUrl()} (read-only)`);

  const [symbolRows, indexRows, tacticalRows] = await Promise.all([
    prisma.stockSymbol.findMany({ select: { id: true, symbol: true }, orderBy: { symbol: "asc" } }),
    prisma.indexDailyBar.findMany({
      where: { symbol: "VNINDEX" },
      select: { date: true, open: true, high: true, low: true, close: true, volume: true },
      orderBy: { date: "asc" },
    }),
    prisma.tacticalSymbol.findMany({
      select: { symbol: true, addedAt: true, expiresAt: true, status: true, activeForScanner: true },
    }),
  ]);

  const series = [];
  for (const s of symbolRows) {
    const bars = await prisma.stockDailyBar.findMany({
      where: { symbolId: s.id },
      select: { date: true, open: true, high: true, low: true, close: true, volume: true },
      orderBy: { date: "asc" },
    });
    series.push({ symbolId: s.id, symbol: s.symbol, bars });
    if (series.length % 200 === 0) console.error(`  loaded ${series.length}/${symbolRows.length}`);
  }

  // Release the pool before minutes of CPU work: Neon drops idle connections,
  // and pg surfaces that as an unhandled 'error' event that kills the process.
  await prisma.$disconnect();

  const t0 = Date.now();
  const result = runReplay({
    series,
    indexBars: indexRows,
    tactical: tacticalRows.map((t) => ({
      symbol: t.symbol,
      addedAt: t.addedAt.toISOString(),
      expiresAt: t.expiresAt.toISOString(),
      status: String(t.status),
      activeForScanner: t.activeForScanner,
    })),
    options: {
      minSessionDate: MIN_SESSION,
      progressEvery: 250,
      applyExecutableStopFloor: true,
      surfaceAllCandidates: true,
    },
    onProgress: (d, n, sig) => console.error(`  session ${d}/${n} · signals ${sig} · ${((Date.now() - t0) / 1000).toFixed(0)}s`),
  });
  if (result.guardViolations > 0) throw new Error(`guard violations: ${result.guardViolations}`);

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(
    `${OUT_DIR}/signals.ndjson`,
    result.signals
      .map((s) =>
        JSON.stringify({
          symbol: s.symbol,
          sessionDate: s.sessionDate,
          quality: s.quality,
          gate1Level: s.gate1Level,
          returnPct: s.trade?.returnPct ?? null,
          exitReason: s.trade?.exitReason ?? null,
          rMultiple: s.trade?.rMultiple ?? null,
        } satisfies Row)
      )
      .join("\n") + "\n"
  );
  writeFileSync(
    `${OUT_DIR}/index.json`,
    JSON.stringify(
      indexRows.map((b) => ({ ...b, date: b.date.toISOString().slice(0, 10) })),
      null,
      0
    )
  );
  console.error(`cached ${result.signals.length} signals, ${result.sessionsEvaluated} sessions`);
}

// ---------------------------------------------------------------- analysis

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN);
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]!;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const quarterOf = (d: string) => `${d.slice(0, 4)}Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;

type Trade = { symbol: string; date: string; year: string; quarter: string; net: number; stop: boolean; quality: "A" | "B" };

function stats(ts: Trade[]) {
  const nets = ts.map((t) => t.net);
  return {
    n: ts.length,
    meanNet: r2(mean(nets)),
    medianNet: r2(median(nets)),
    winPct: r2((100 * ts.filter((t) => t.net > 0).length) / Math.max(1, ts.length)),
    stopPct: r2((100 * ts.filter((t) => t.stop).length) / Math.max(1, ts.length)),
  };
}

function analyse(): void {
  const idx: IdxBar[] = JSON.parse(readFileSync(`${OUT_DIR}/index.json`, "utf8"));
  const rows: Row[] = readFileSync(`${OUT_DIR}/signals.ndjson`, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  // Filter state per index session, read through T only.
  const stateByDate = new Map<string, ReturnType<typeof alternativeFiltersAt> & { gate1: "PASS" | "WARNING" | "FAIL" }>();
  for (let t = 0; t < idx.length; t++) {
    const s = alternativeFiltersAt(idx, t);
    const g = t >= 49
      ? (evaluateMarketRegime(
          idx.slice(0, t + 1).map((b) => ({ time: Date.parse(b.date), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))
        ).level as "PASS" | "WARNING" | "FAIL")
      : "WARNING";
    stateByDate.set(idx[t]!.date, { ...s, gate1: g });
  }

  const trades = new Map<FilterId, Trade[]>(FILTERS.map((f) => [f, []]));
  let missingState = 0;
  for (const r of rows) {
    if (r.returnPct == null || r.sessionDate < MIN_SESSION) continue;
    const st = stateByDate.get(r.sessionDate);
    if (!st) { missingState++; continue; }
    const t: Trade = {
      symbol: r.symbol,
      date: r.sessionDate,
      year: r.sessionDate.slice(0, 4),
      quarter: quarterOf(r.sessionDate),
      net: r.returnPct - FEE_PCT,
      stop: r.exitReason === "STOP_HIT",
      quality: r.quality,
    };
    for (const f of FILTERS) if (filterKeeps(f, r.quality, r.gate1Level, st)) trades.get(f)!.push(t);
  }

  // Sessions ON share
  const sessions = idx.filter((b) => b.date >= MIN_SESSION).map((b) => b.date);
  const onShare = (f: FilterId) => {
    const on = sessions.filter((d) => {
      const s = stateByDate.get(d)!;
      return f === "F0" ? true : f === "F1" ? s.gate1 !== "FAIL" : f === "F2" ? s.ma200On : f === "F3" ? s.cloudOn : s.fullOn;
    }).length;
    return r2((100 * on) / sessions.length);
  };

  // Quarter-clustered bootstrap of mean(F) − mean(F1)
  const quarters = [...new Set(trades.get("F0")!.map((t) => t.quarter))].sort();
  const byQ = (f: FilterId) => {
    const m = new Map<string, number[]>();
    for (const t of trades.get(f)!) (m.get(t.quarter) ?? m.set(t.quarter, []).get(t.quarter)!).push(t.net);
    return m;
  };
  const q1 = byQ("F1");
  const boot = (f: FilterId) => {
    const qf = byQ(f);
    const rnd = mulberry32(SEED);
    const diffs: number[] = [];
    for (let b = 0; b < BOOT; b++) {
      let sf = 0, nf = 0, s1 = 0, n1 = 0;
      for (let k = 0; k < quarters.length; k++) {
        const q = quarters[Math.floor(rnd() * quarters.length)]!;
        for (const x of qf.get(q) ?? []) { sf += x; nf++; }
        for (const x of q1.get(q) ?? []) { s1 += x; n1++; }
      }
      if (nf && n1) diffs.push(sf / nf - s1 / n1);
    }
    return { lo: r2(quantile(diffs, ALPHA / 2)), hi: r2(quantile(diffs, 1 - ALPHA / 2)) };
  };

  const f1 = trades.get("F1")!;
  const results = FILTERS.map((f) => {
    const ts = trades.get(f)!;
    const st = stats(ts);
    const bySym = new Map<string, number>();
    const byYear = new Map<string, Trade[]>();
    for (const t of ts) {
      bySym.set(t.symbol, (bySym.get(t.symbol) ?? 0) + t.net);
      (byYear.get(t.year) ?? byYear.set(t.year, []).get(t.year)!).push(t);
    }
    const topSym = [...bySym.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const bestYear = [...byYear.entries()].sort((a, b) => b[1].reduce((s, t) => s + t.net, 0) - a[1].reduce((s, t) => s + t.net, 0))[0]?.[0] ?? null;
    const exSym = (xs: Trade[]) => xs.filter((t) => t.symbol !== topSym);
    const exYear = (xs: Trade[]) => xs.filter((t) => t.year !== bestYear);
    const ci = f === "F1" ? null : boot(f);
    const diff = r2(st.meanNet - mean(f1.map((t) => t.net)));
    const c4sym = mean(exSym(ts).map((t) => t.net)) - mean(exSym(f1).map((t) => t.net));
    const c4year = mean(exYear(ts).map((t) => t.net)) - mean(exYear(f1).map((t) => t.net));
    const checks =
      f === "F1"
        ? null
        : {
            C1: st.n >= 100,
            C2: st.meanNet > 0,
            C3: diff > 0 && ci!.lo > 0,
            C4: c4sym > 0 && c4year > 0,
          };
    const verdict = !checks
      ? "REFERENCE"
      : checks.C1 && checks.C2 && checks.C3 && checks.C4
        ? "CANDIDATE"
        : checks.C1 && checks.C2 && checks.C4 && diff > 0
          ? "NOT DEMONSTRATED"
          : "NO IMPROVEMENT";
    return {
      id: f,
      label: FILTER_LABELS[f],
      ...st,
      sessionsOnPct: onShare(f),
      diffVsF1: f === "F1" ? 0 : diff,
      ci,
      topSymbol: topSym,
      bestYear,
      c4: { exTopSymbol: r2(c4sym), exBestYear: r2(c4year) },
      checks,
      verdict,
      tierA: stats(ts.filter((t) => t.quality === "A")),
      byYear: Object.fromEntries([...byYear.entries()].sort().map(([y, xs]) => [y, { n: xs.length, meanNet: r2(mean(xs.map((t) => t.net))) }])),
    };
  });

  // Index-timing illustration (descriptive only)
  const start = idx.findIndex((b) => b.date >= MIN_SESSION);
  const timing = (f: FilterId) => {
    let eq = 1, peak = 1, mdd = 0, inMkt = 0, switches = 0, prevOn = false;
    const curve: Array<[string, number]> = [];
    for (let t = start; t < idx.length - 1; t++) {
      const s = stateByDate.get(idx[t]!.date)!;
      const on = f === "F0" ? true : f === "F1" ? s.gate1 !== "FAIL" : f === "F2" ? !!s.ma200On : f === "F3" ? !!s.cloudOn : !!s.fullOn;
      if (on !== prevOn && t > start) { eq *= 1 - SWITCH_COST_PCT / 100; switches++; }
      if (t === start && on && f !== "F0") eq *= 1 - SWITCH_COST_PCT / 200;
      prevOn = on;
      if (on) { eq *= idx[t + 1]!.close / idx[t]!.close; inMkt++; }
      peak = Math.max(peak, eq);
      mdd = Math.min(mdd, eq / peak - 1);
      if ((t - start) % 5 === 0) curve.push([idx[t + 1]!.date, Math.round(eq * 1000) / 1000]);
    }
    const years = (Date.parse(idx[idx.length - 1]!.date) - Date.parse(idx[start]!.date)) / (365.25 * 864e5);
    return {
      id: f,
      finalMultiple: r2(eq),
      cagrPct: r2((Math.pow(eq, 1 / years) - 1) * 100),
      maxDrawdownPct: r2(mdd * 100),
      timeInMarketPct: r2((100 * inMkt) / (idx.length - 1 - start)),
      switches,
      curve,
    };
  };
  const indexTiming = FILTERS.map(timing);

  // Today + recent chart
  const last = idx.length - 1;
  const today = stateByDate.get(idx[last]!.date)!;
  const chart = idx.slice(-260).map((b, k) => {
    const t = idx.length - 260 + k;
    const s = alternativeFiltersAt(idx, t);
    return {
      d: b.date,
      c: b.close,
      ma200: s.ma200 && r2(s.ma200),
      a: s.ichimoku && r2(s.ichimoku.spanA),
      b: s.ichimoku && r2(s.ichimoku.spanB),
      tk: s.ichimoku && r2(s.ichimoku.tenkan),
      kj: s.ichimoku && r2(s.ichimoku.kijun),
    };
  });

  const out = {
    preregistration: "docs/trading/replay/GATE1-ALTERNATIVES-PREREGISTRATION.md",
    computedAt: new Date().toISOString(),
    population: { rows: rows.length, scoredSince2015: trades.get("F0")!.length, sessions: sessions.length, quarters: quarters.length, missingState },
    results,
    indexTiming,
    today: {
      date: idx[last]!.date,
      close: today.close,
      gate1: today.gate1,
      ma200: today.ma200 && r2(today.ma200),
      ma200On: today.ma200On,
      cloudTop: today.ichimoku && r2(today.ichimoku.cloudTop),
      cloudBottom: today.ichimoku && r2(today.ichimoku.cloudBottom),
      tenkan: today.ichimoku && r2(today.ichimoku.tenkan),
      kijun: today.ichimoku && r2(today.ichimoku.kijun),
      close26: idx[last - 26]!.close,
      cloudOn: today.cloudOn,
      fullOn: today.fullOn,
    },
    chart,
  };
  writeFileSync(`${OUT_DIR}/results.json`, JSON.stringify(out, null, 1));
  for (const r of results) {
    console.log(
      `${r.id} ${r.label.padEnd(28)} n=${String(r.n).padStart(4)} mean=${r.meanNet} med=${r.medianNet} win=${r.winPct}% stop=${r.stopPct}% on=${r.sessionsOnPct}% diff=${r.diffVsF1} ci=${JSON.stringify(r.ci)} c4=${JSON.stringify(r.c4)} → ${r.verdict}`
    );
  }
  for (const t of indexTiming) console.log(`timing ${t.id} x${t.finalMultiple} cagr=${t.cagrPct}% mdd=${t.maxDrawdownPct}% in=${t.timeInMarketPct}% sw=${t.switches}`);
  console.log("today", JSON.stringify(out.today));
}

async function main() {
  if (!process.argv.includes("--from-cache") || !existsSync(`${OUT_DIR}/signals.ndjson`)) await replayToCache();
  analyse();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
