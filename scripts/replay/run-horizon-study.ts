/**
 * Descriptive, READ-ONLY: how did the setups the gates surfaced historically do
 * over short / medium / long holding horizons, against VN-Index over the same
 * window? Reuses docs/trading/replay/gate1-alt/signals.ndjson (surfaced-all
 * population) and applies the production surfacing rule (F1).
 *
 *   SMOKE_DATABASE=production npx tsx scripts/replay/run-horizon-study.ts
 *
 * Not a test of any preregistered hypothesis. No stop is applied in the
 * horizon returns: they answer "what did the name do", not "what did the trade do".
 */
import "../load-env";
import { readFileSync, writeFileSync } from "node:fs";
import { filterKeeps } from "../../src/lib/research/gate1-alternatives";

const DIR = "docs/trading/replay/gate1-alt";
const HORIZONS = [5, 20, 60, 120] as const;
const FEE_PCT = 0.4;
/** Above every VN exchange's daily band (HOSE 7%, HNX 10%, UPCoM 15%): an unadjusted corporate action, not a price move. */
const GAP_FRAC = 0.16;

type Row = { symbol: string; sessionDate: string; quality: "A" | "B"; gate1Level: "PASS" | "WARNING" | "FAIL"; returnPct: number | null };
type Bar = { date: string; open: number; close: number };

const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const quarterOf = (d: string) => `${d.slice(0, 4)}Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
function mulberry32(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function main() {
  const rows: Row[] = readFileSync(`${DIR}/signals.ndjson`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const idx: Bar[] = JSON.parse(readFileSync(`${DIR}/index.json`, "utf8"));
  const neutral = { ma200On: null, cloudOn: null, fullOn: null };
  const shown = rows.filter((r) => filterKeeps("F1", r.quality, r.gate1Level, neutral));
  const all = rows;

  const { prisma } = await import("../../src/lib/prisma");
  const syms = [...new Set(all.map((r) => r.symbol))];
  const symRows = await prisma.stockSymbol.findMany({ where: { symbol: { in: syms } }, select: { id: true, symbol: true } });
  const bars = new Map<string, Bar[]>();
  for (const s of symRows) {
    const b = await prisma.stockDailyBar.findMany({ where: { symbolId: s.id }, select: { date: true, open: true, close: true }, orderBy: { date: "asc" } });
    bars.set(s.symbol, b.map((x) => ({ date: x.date.toISOString().slice(0, 10), open: x.open, close: x.close })));
  }
  await prisma.$disconnect();
  const idxPos = new Map(idx.map((b, i) => [b.date, i]));

  type Obs = { gapped: Record<number, boolean>; symbol: string; date: string; quarter: string; quality: string; ret: Record<number, number | null>; idx: Record<number, number | null>; trade20: number | null };
  const observe = (r: Row): Obs => {
    const b = bars.get(r.symbol) ?? [];
    const t = b.findIndex((x) => x.date > r.sessionDate); // entry bar = next session
    const ret: Record<number, number | null> = {};
    const ix: Record<number, number | null> = {};
    const gapped: Record<number, boolean> = {};
    for (const h of HORIZONS) {
      let exit = t >= 0 ? b[t + h - 1] : undefined;
      if (exit) for (let k = t + 1; k <= t + h - 1; k++) if (Math.abs(b[k]!.close / b[k - 1]!.close - 1) > GAP_FRAC) { exit = undefined; gapped[h] = true; break; }
      ret[h] = exit && b[t]!.open > 0 ? ((exit.close / b[t]!.open - 1) * 100) - FEE_PCT : null;
      const i0 = t >= 0 ? idxPos.get(b[t]!.date) : undefined;
      const ie = exit ? idxPos.get(exit.date) : undefined;
      ix[h] = i0 != null && ie != null && i0 > 0 ? (idx[ie]!.close / idx[i0 - 1]!.close - 1) * 100 : null;
    }
    return { gapped, symbol: r.symbol, date: r.sessionDate, quarter: quarterOf(r.sessionDate), quality: r.quality, ret, idx: ix, trade20: r.returnPct == null ? null : r.returnPct - FEE_PCT };
  };

  const summarise = (obs: Obs[]) =>
    Object.fromEntries(HORIZONS.map((h) => {
      const o = obs.filter((x) => x.ret[h] != null && x.idx[h] != null);
      const ex = o.map((x) => x.ret[h]! - x.idx[h]!);
      // quarter-clustered 95% CI of mean excess
      const qs = [...new Set(o.map((x) => x.quarter))];
      const byQ = new Map<string, number[]>();
      o.forEach((x, k) => (byQ.get(x.quarter) ?? byQ.set(x.quarter, []).get(x.quarter)!).push(ex[k]!));
      const rnd = mulberry32(20261210); const boots: number[] = [];
      for (let b = 0; b < 10000; b++) { let s = 0, n = 0; for (let k = 0; k < qs.length; k++) for (const v of byQ.get(qs[Math.floor(rnd() * qs.length)]!)!) { s += v; n++; } if (n) boots.push(s / n); }
      boots.sort((a, b) => a - b);
      return [h, {
        n: o.length,
        meanRet: r2(mean(o.map((x) => x.ret[h]!))),
        medianRet: r2(median(o.map((x) => x.ret[h]!))),
        winPct: r2((100 * o.filter((x) => x.ret[h]! > 0).length) / o.length),
        meanIdx: r2(mean(o.map((x) => x.idx[h]!))),
        meanExcess: r2(mean(ex)),
        medianExcess: r2(median(ex)),
        beatIdxPct: r2((100 * ex.filter((v) => v > 0).length) / ex.length),
        ci95: [r2(boots[Math.floor(0.025 * boots.length)]!), r2(boots[Math.floor(0.975 * boots.length)]!)],
      }];
    }));

  const shownObs = shown.map(observe);
  const allObs = all.map(observe);
  const recent = shownObs.filter((o) => o.date >= "2025-01-01").sort((a, b) => b.date.localeCompare(a.date)).map((o) => ({
    symbol: o.symbol, date: o.date, quality: o.quality,
    r5: o.ret[5] && r2(o.ret[5]), r20: o.ret[20] && r2(o.ret[20]), r60: o.ret[60] && r2(o.ret[60]), r120: o.ret[120] && r2(o.ret[120]),
    i60: o.idx[60] && r2(o.idx[60]), trade20: o.trade20 && r2(o.trade20),
  }));
  const byYear = (h: number) => {
    const m = new Map<string, number[]>();
    for (const o of shownObs) if (o.ret[h] != null && o.idx[h] != null) (m.get(o.date.slice(0, 4)) ?? m.set(o.date.slice(0, 4), []).get(o.date.slice(0, 4))!).push(o.ret[h]! - o.idx[h]!);
    return Object.fromEntries([...m.entries()].sort().map(([y, v]) => [y, { n: v.length, meanExcess: r2(mean(v)) }]));
  };
  const gapCounts = Object.fromEntries(HORIZONS.map((h) => [h, shownObs.filter((o) => o.gapped[h]).length]));
  const out = {
    excludedForUnadjustedGap: gapCounts,
    computedAt: new Date().toISOString(),
    note: "Descriptive only. Horizon returns are buy-at-next-open, sell-at-close after H sessions, no stop, minus 0.40% fee. Index return over the same window. trade20 is the stop-managed trade.",
    shown: summarise(shownObs),
    all: summarise(allObs),
    trade20Shown: (() => { const v = shownObs.map((o) => o.trade20).filter((x): x is number => x != null); return { n: v.length, mean: r2(mean(v)), median: r2(median(v)) }; })(),
    excessByYear: { 20: byYear(20), 60: byYear(60), 120: byYear(120) },
    recent,
  };
  writeFileSync(`${DIR}/horizons.json`, JSON.stringify(out, null, 1));
  console.log("excluded", JSON.stringify(gapCounts));
  console.log(JSON.stringify({ shown: out.shown, all: out.all, trade20Shown: out.trade20Shown }, null, 1));
  console.log(JSON.stringify(out.excessByYear));
  console.log("recent", out.recent.length, JSON.stringify(out.recent.slice(0, 40)));
}
main().catch((e) => { console.error(e); process.exit(1); });
