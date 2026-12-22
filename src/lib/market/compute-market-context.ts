import type { Gate1ScanLevel, ForeignDataQuality } from "@/generated/prisma/client";
import { evaluateMarketRegime } from "@/lib/playbook/gate1-market";
import { sma } from "@/lib/playbook/indicators";
import type { Bar } from "@/lib/market/types";
import { isoDayUtc } from "@/lib/market/session-date";

export type DailyBarPoint = {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ForeignDailyPoint = {
  sessionDate: Date;
  netValueVnd: number | null;
  dataQuality: ForeignDataQuality;
};

export type SymbolVolumeContext = {
  close: number | null;
  volume: number | null;
  volMa20: number | null;
  volRatioMa20: number | null;
};

export type SymbolForeignRollup = {
  foreignNetValue1d: number | null;
  foreignNetValue5d: number | null;
  foreignNetValue10d: number | null;
  foreignDataQuality: ForeignDataQuality | null;
};

export type MarketForeignRollup = {
  foreignNetValue1d: number | null;
  foreignNetValue5d: number | null;
  foreignNetValue10d: number | null;
  foreignSymbolsOk: number;
  foreignSymbolsTotal: number;
  foreignCoveragePct: number | null;
};

export type VnindexContext = {
  vnindexClose: number | null;
  vnindexMa20: number | null;
  vnindexMa50: number | null;
  vnindexVolume: number | null;
  vnindexVolMa20: number | null;
  vnindexVolRatioMa20: number | null;
  gate1Level: Gate1ScanLevel | null;
};

function sortBarsAsc(bars: readonly DailyBarPoint[]): DailyBarPoint[] {
  return [...bars].sort((a, b) => a.date.getTime() - b.date.getTime());
}

function dedupeByDay(bars: readonly DailyBarPoint[]): DailyBarPoint[] {
  const byDay = new Map<string, DailyBarPoint>();
  for (const b of bars) {
    byDay.set(isoDayUtc(b.date), b);
  }
  return sortBarsAsc([...byDay.values()]);
}

/** Volume MA20 uses prior 20 sessions excluding eval bar (Gate 2 participation window). */
export function computeSymbolVolumeContext(
  barsAscThroughSession: readonly DailyBarPoint[],
  sessionDate: Date
): SymbolVolumeContext | null {
  const deduped = dedupeByDay(barsAscThroughSession);
  const sessionKey = isoDayUtc(sessionDate);
  const idx = deduped.findIndex((b) => isoDayUtc(b.date) === sessionKey);
  if (idx < 0) return null;

  const evalBar = deduped[idx]!;
  const prior = deduped.slice(Math.max(0, idx - 20), idx);
  if (prior.length < 20) {
    return {
      close: evalBar.close,
      volume: evalBar.volume,
      volMa20: null,
      volRatioMa20: null,
    };
  }

  const volMa20 = prior.reduce((s, b) => s + b.volume, 0) / prior.length;
  const volRatioMa20 = volMa20 > 0 ? evalBar.volume / volMa20 : null;

  return {
    close: evalBar.close,
    volume: evalBar.volume,
    volMa20,
    volRatioMa20,
  };
}

export function computeVnindexContext(
  indexBarsAscThroughSession: readonly DailyBarPoint[],
  sessionDate: Date
): VnindexContext {
  const deduped = dedupeByDay(indexBarsAscThroughSession);
  const sessionKey = isoDayUtc(sessionDate);
  const idx = deduped.findIndex((b) => isoDayUtc(b.date) === sessionKey);

  if (idx < 0) {
    return {
      vnindexClose: null,
      vnindexMa20: null,
      vnindexMa50: null,
      vnindexVolume: null,
      vnindexVolMa20: null,
      vnindexVolRatioMa20: null,
      gate1Level: null,
    };
  }

  const closes = deduped.map((b) => b.close);
  const volumes = deduped.map((b) => b.volume);
  const ma20Series = sma(closes, 20);
  const ma50Series = sma(closes, 50);
  const evalBar = deduped[idx]!;

  const priorVol = deduped.slice(Math.max(0, idx - 20), idx);
  const volMa20 =
    priorVol.length >= 20
      ? priorVol.reduce((s, b) => s + b.volume, 0) / priorVol.length
      : null;
  const volRatioMa20 =
    volMa20 != null && volMa20 > 0 ? evalBar.volume / volMa20 : null;

  const barsForGate1: Bar[] = deduped.slice(0, idx + 1).map((b) => ({
    time: b.date.getTime(),
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));
  const regime = evaluateMarketRegime(barsForGate1);

  return {
    vnindexClose: evalBar.close,
    vnindexMa20: ma20Series[idx] ?? null,
    vnindexMa50: ma50Series[idx] ?? null,
    vnindexVolume: evalBar.volume,
    vnindexVolMa20: volMa20,
    vnindexVolRatioMa20: volRatioMa20,
    gate1Level: regime.level,
  };
}

/**
 * The `n` trading sessions that end on `sessionKey`, oldest first, or null when
 * the calendar does not hold that many (or does not hold the session at all).
 *
 * The calendar is the VNINDEX bar dates. A 5- or 10-session figure is a sum
 * over these exact days: consecutive trading sessions, not "the last five days
 * we happen to have a number for".
 */
export function sessionWindow(
  tradingDays: readonly Date[],
  sessionKey: string,
  n: number
): string[] | null {
  const days = [...new Set(tradingDays.map(isoDayUtc))].sort();
  const end = days.indexOf(sessionKey);
  if (end < 0 || end + 1 < n) return null;
  return days.slice(end + 1 - n, end + 1);
}

/** Sum over the window, or null when any of its sessions has no value. */
function sumOverWindow(
  window: readonly string[] | null,
  valueOn: (day: string) => number | null
): number | null {
  if (!window) return null;
  let sum = 0;
  for (const day of window) {
    const value = valueOn(day);
    if (value == null) return null;
    sum += value;
  }
  return sum;
}

/**
 * A symbol's net foreign value on a session, for the multi-session sums.
 * OK is the figure; ALL_ZERO is a real zero (the feed has the session and shows
 * no foreign trade in this symbol; a session the feed has no data for is never
 * stored). A missing, PARTIAL or ERROR row is unknown.
 */
function knownNetValue(point: ForeignDailyPoint | undefined): number | null {
  if (!point) return null;
  if (point.dataQuality === "ALL_ZERO") return 0;
  if (point.dataQuality !== "OK") return null;
  return point.netValueVnd != null && Number.isFinite(point.netValueVnd) ? point.netValueVnd : null;
}

/**
 * 1d is the session's own OK figure. 5d and 10d are sums over the 5 and 10
 * consecutive trading sessions ending on the session, and are null when the
 * symbol has no known figure on any one of them. They never reach across a
 * stretch with no data to make up the count.
 *
 * @param tradingDays VNINDEX bar dates up to and including the session
 */
export function computeSymbolForeignRollup(
  historyAscThroughSession: readonly ForeignDailyPoint[],
  sessionDate: Date,
  tradingDays: readonly Date[]
): SymbolForeignRollup {
  const sessionKey = isoDayUtc(sessionDate);
  const byDay = new Map<string, ForeignDailyPoint>();
  for (const p of historyAscThroughSession) {
    byDay.set(isoDayUtc(p.sessionDate), p);
  }
  const current = byDay.get(sessionKey) ?? null;

  const foreignDataQuality = current?.dataQuality ?? null;
  const foreignNetValue1d =
    current?.dataQuality === "OK" && current.netValueVnd != null
      ? current.netValueVnd
      : null;

  const valueOn = (day: string) => knownNetValue(byDay.get(day));

  return {
    foreignNetValue1d,
    foreignNetValue5d: sumOverWindow(sessionWindow(tradingDays, sessionKey, 5), valueOn),
    foreignNetValue10d: sumOverWindow(sessionWindow(tradingDays, sessionKey, 10), valueOn),
    foreignDataQuality,
  };
}

/**
 * Market 1d is the sum of the symbols' OK 1d figures. Market 5d and 10d are
 * sums of the market 1d over the 5 and 10 consecutive trading sessions ending
 * on the session; null when the market has no 1d figure on any one of them.
 *
 * @param params.tradingDays VNINDEX bar dates up to and including the session
 */
export function computeMarketForeignRollup(params: {
  symbolRollups: readonly SymbolForeignRollup[];
  marketHistory1d: readonly { sessionDate: Date; foreignNetValue1d: number | null }[];
  sessionDate: Date;
  tradingDays: readonly Date[];
}): MarketForeignRollup {
  const { symbolRollups, marketHistory1d, sessionDate, tradingDays } = params;
  const sessionKey = isoDayUtc(sessionDate);

  let foreignSymbolsOk = 0;
  let foreignNetValue1d = 0;
  let has1d = false;

  for (const r of symbolRollups) {
    if (r.foreignNetValue1d != null) {
      foreignSymbolsOk++;
      foreignNetValue1d += r.foreignNetValue1d;
      has1d = true;
    }
  }

  const foreignSymbolsTotal = symbolRollups.length;
  const foreignCoveragePct =
    foreignSymbolsTotal > 0 ? foreignSymbolsOk / foreignSymbolsTotal : null;

  const historyDedup = new Map<string, number | null>();
  for (const row of marketHistory1d) {
    historyDedup.set(isoDayUtc(row.sessionDate), row.foreignNetValue1d);
  }
  historyDedup.set(sessionKey, has1d ? foreignNetValue1d : null);

  const valueOn = (day: string) => historyDedup.get(day) ?? null;

  return {
    foreignNetValue1d: has1d ? foreignNetValue1d : null,
    foreignNetValue5d: sumOverWindow(sessionWindow(tradingDays, sessionKey, 5), valueOn),
    foreignNetValue10d: sumOverWindow(sessionWindow(tradingDays, sessionKey, 10), valueOn),
    foreignSymbolsOk,
    foreignSymbolsTotal,
    foreignCoveragePct,
  };
}
