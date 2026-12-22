import type { PrismaClient } from "@/generated/prisma/client";
import { dataStallFlag } from "@/lib/market/market-freshness-dto";
import { isoDayUtc } from "@/lib/market/session-date";
import type { BreadthContext } from "@/lib/market/breadth-context";
import { breadthContextFromRecord } from "@/lib/market/breadth-record";
import { REGIMES } from "@/lib/research/market-regime";
import type { CommentaryInput, Gate1LevelValue } from "./provider";

/** Upper bound on the serialized input sent to any provider. */
export const COMMENTARY_INPUT_MAX_CHARS = 2000;

/** Raw facts read from the database, before sanitizing. */
export type CommentaryRawFacts = {
  /** Latest VNINDEX session (bar date), or null when there is none. */
  sessionDate: Date | null;
  indexClose: number | null;
  prevIndexClose: number | null;
  marketContext: {
    vnindexClose: number | null;
    vnindexMa20: number | null;
    vnindexMa50: number | null;
    vnindexVolRatioMa20: number | null;
    gate1Level: string | null;
    foreignNetValue1d: number | null;
    foreignNetValue5d: number | null;
    foreignNetValue10d: number | null;
    foreignCoveragePct: number | null;
  } | null;
  breadth: { advancers: number; decliners: number; unchanged: number } | null;
  /** The `market_breadth_daily` record, whatever session it is for; null when none. */
  structure: BreadthContext | null;
};

/** At most this many relative windows are sent, to bound the input size. */
export const COMMENTARY_MAX_RELATIVE_WINDOWS = 3;

export type CommentaryInputResult =
  | { ok: true; input: CommentaryInput }
  | { ok: false; reason: string; sessionDate: string | null };

const GATE1: readonly Gate1LevelValue[] = ["PASS", "WARNING", "FAIL"];

/** Finite number rounded to `digits`, else null. Strips NaN/Infinity/strings. */
function num(value: unknown, digits: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function pctDiff(a: number | null, b: number | null): number | null {
  if (a == null || b == null || b <= 0) return null;
  return num((a / b - 1) * 100, 2);
}

function nonNegInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

/**
 * Validate and sanitize. Returns `ok: false` (and the caller writes nothing) for
 * missing session, zero/invalid price, weekend session, stalled data import, or
 * a missing MarketContextDaily row. Output contains numbers, one ISO date and one
 * enum value only — never raw text from any source.
 */
export function buildCommentaryInput(raw: CommentaryRawFacts, now: Date): CommentaryInputResult {
  if (!raw.sessionDate || Number.isNaN(raw.sessionDate.getTime())) {
    return { ok: false, reason: "no_session", sessionDate: null };
  }
  const sessionDate = isoDayUtc(raw.sessionDate);
  const dow = raw.sessionDate.getUTCDay();
  if (dow === 0 || dow === 6) return { ok: false, reason: "non_trading_day", sessionDate };
  if (dataStallFlag(sessionDate, now)) return { ok: false, reason: "stale_data", sessionDate };

  const mc = raw.marketContext;
  if (!mc) return { ok: false, reason: "market_context_missing", sessionDate };

  const close = num(mc.vnindexClose ?? raw.indexClose, 2);
  if (close == null || close <= 0) return { ok: false, reason: "invalid_close", sessionDate };
  const indexClose = num(raw.indexClose, 2);
  if (indexClose != null && indexClose <= 0) {
    return { ok: false, reason: "invalid_close", sessionDate };
  }

  const prevRaw = num(raw.prevIndexClose, 2);
  const prevClose = prevRaw != null && prevRaw > 0 ? prevRaw : null;
  const ma20 = num(mc.vnindexMa20, 2);
  const ma50 = num(mc.vnindexMa50, 2);
  const volRatio = num(mc.vnindexVolRatioMa20, 2);
  const gate1 = GATE1.includes(mc.gate1Level as Gate1LevelValue)
    ? (mc.gate1Level as Gate1LevelValue)
    : null;
  const bn = (v: number | null) => {
    const n = num(v, 0);
    return n == null ? null : num(n / 1e9, 1);
  };

  let breadth: CommentaryInput["breadth"] = null;
  if (raw.breadth) {
    const a = nonNegInt(raw.breadth.advancers);
    const d = nonNegInt(raw.breadth.decliners);
    const u = nonNegInt(raw.breadth.unchanged);
    if (a != null && d != null && u != null && a + d + u > 0) {
      const total = a + d + u;
      breadth = {
        advancers: a,
        decliners: d,
        unchanged: u,
        total,
        pctAdvancing: num((a / total) * 100, 1) ?? 0,
      };
    }
  }

  // Only a record of THIS session: an older row would describe another day.
  let structure: CommentaryInput["structure"] = null;
  const st = raw.structure;
  if (st && st.sessionDate === sessionDate) {
    const pctOf = (v: { pct: number } | null) => {
      const n = v ? num(v.pct, 1) : null;
      return n != null && n >= 0 && n <= 100 ? n : null;
    };
    const relative: NonNullable<CommentaryInput["structure"]>["relative"] = [];
    for (const w of st.relative.slice(0, COMMENTARY_MAX_RELATIVE_WINDOWS)) {
      const sessions = nonNegInt(w.sessions);
      const ew = num(w.equalWeightPct, 2);
      const ix = num(w.indexPct, 2);
      if (sessions != null && sessions > 0 && ew != null && ix != null) {
        relative.push({ sessions, equalWeightPct: ew, indexPct: ix });
      }
    }
    const limitDown = nonNegInt(st.limitDown.count);
    const limitDownTwoPlus = nonNegInt(st.limitDown.runOfTwoOrMore);
    if (limitDown != null && limitDownTwoPlus != null) {
      structure = {
        regime: st.regime != null && REGIMES.includes(st.regime) ? st.regime : null,
        pctAboveMa50: pctOf(st.aboveMa50),
        pctAboveMa200: pctOf(st.aboveMa200),
        yearHighs: st.yearExtremes ? nonNegInt(st.yearExtremes.highs) : null,
        yearLows: st.yearExtremes ? nonNegInt(st.yearExtremes.lows) : null,
        limitDown,
        limitDownTwoPlus,
        relative,
      };
    }
  }

  const foreign1dBn = bn(mc.foreignNetValue1d);
  const input: CommentaryInput = {
    sessionDate,
    vnindex: {
      close,
      prevClose,
      changePct: pctDiff(close, prevClose),
      ma20: ma20 != null && ma20 > 0 ? ma20 : null,
      ma50: ma50 != null && ma50 > 0 ? ma50 : null,
      closeVsMa20Pct: pctDiff(close, ma20),
      closeVsMa50Pct: pctDiff(close, ma50),
      volRatioMa20: volRatio != null && volRatio >= 0 ? volRatio : null,
    },
    gate1: { level: gate1 },
    foreign: {
      net1dBn: foreign1dBn,
      // Không có số của chính phiên này thì tổng nhiều phiên đã lưu có thể là
      // tổng của một giai đoạn cũ (nguồn đứt, tổng đứng yên): không gửi cho bất
      // kỳ provider nào. Cùng luật với chip khối ngoại ở màn Hôm nay.
      net5dBn: foreign1dBn == null ? null : bn(mc.foreignNetValue5d),
      net10dBn: foreign1dBn == null ? null : bn(mc.foreignNetValue10d),
      // DB stores a 0–1 fraction (compute-market-context.ts); the prompt reads percent.
      coveragePct:
        typeof mc.foreignCoveragePct === "number" ? num(mc.foreignCoveragePct * 100, 1) : null,
    },
    breadth,
    structure,
  };

  if (JSON.stringify(input).length > COMMENTARY_INPUT_MAX_CHARS) {
    return { ok: false, reason: "input_too_large", sessionDate };
  }
  return { ok: true, input };
}

/**
 * Reads the facts for the latest VNINDEX session. Breadth is best effort: a
 * failed breadth query leaves it null rather than failing the commentary.
 */
export async function loadCommentaryRawFacts(prisma: PrismaClient): Promise<CommentaryRawFacts> {
  const bars = await prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX" },
    orderBy: { date: "desc" },
    take: 2,
    select: { date: true, close: true },
  });
  const latest = bars[0] ?? null;
  const prev = bars[1] ?? null;
  if (!latest) {
    return {
      sessionDate: null,
      indexClose: null,
      prevIndexClose: null,
      marketContext: null,
      breadth: null,
      structure: null,
    };
  }
  const sessionDay = new Date(`${isoDayUtc(latest.date)}T00:00:00.000Z`);
  const mc = await prisma.marketContextDaily.findUnique({
    where: { sessionDate: sessionDay },
    select: {
      vnindexClose: true,
      vnindexMa20: true,
      vnindexMa50: true,
      vnindexVolRatioMa20: true,
      gate1Level: true,
      foreignNetValue1d: true,
      foreignNetValue5d: true,
      foreignNetValue10d: true,
      foreignCoveragePct: true,
    },
  });

  let breadth: CommentaryRawFacts["breadth"] = null;
  if (prev) {
    const prevDay = new Date(`${isoDayUtc(prev.date)}T00:00:00.000Z`);
    try {
      const rows = await prisma.$queryRaw<
        Array<{ advancers: bigint; decliners: bigint; unchanged: bigint }>
      >`
        SELECT
          COUNT(*) FILTER (WHERE c.close > p.close) AS advancers,
          COUNT(*) FILTER (WHERE c.close < p.close) AS decliners,
          COUNT(*) FILTER (WHERE c.close = p.close) AS unchanged
        FROM stock_daily_bars c
        JOIN stock_daily_bars p
          ON p.symbol_id = c.symbol_id AND p.date = ${prevDay}::date
        WHERE c.date = ${sessionDay}::date AND c.close > 0 AND p.close > 0
      `;
      const r = rows[0];
      if (r) {
        breadth = {
          advancers: Number(r.advancers),
          decliners: Number(r.decliners),
          unchanged: Number(r.unchanged),
        };
      }
    } catch (e) {
      console.warn("[commentary] breadth query failed; continuing without breadth", String(e));
    }
  }

  // Best effort, like breadth: the record is written by the import workflow and
  // may be missing (older session, failed step, table not migrated yet).
  let structure: CommentaryRawFacts["structure"] = null;
  try {
    const row = await prisma.marketBreadthDaily.findUnique({ where: { sessionDate: sessionDay } });
    if (row) structure = breadthContextFromRecord(row);
  } catch (e) {
    console.warn("[commentary] breadth record read failed; continuing without it", String(e));
  }

  return {
    sessionDate: sessionDay,
    indexClose: latest.close,
    prevIndexClose: prev?.close ?? null,
    marketContext: mc,
    breadth,
    structure,
  };
}
