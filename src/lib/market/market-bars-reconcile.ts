/**
 * Finds the symbols whose stored adjusted prices are no longer on the feed's
 * basis, and reloads them. The database and the network are passed in, so the
 * rules are tested without either. Why this exists: market-bars-adjustment.ts.
 *
 * THE CHECK LOOKS AT WHAT IS STORED, NOT AT WHAT THE LAST RUN DID. A first
 * version compared the session stored just before the new one. If that one
 * comparison failed (network, a missing date, the ceiling), the next day's
 * comparison was against a row already on the new basis, saw nothing, and the
 * symbol stayed on two bases for good.
 *
 * Now every stored row says when its adjusted prices were read
 * (adjusted_as_of). For each symbol the rows read LONGEST AGO are the stalest:
 * any corporate action since then changed what the feed says for them. So one
 * of those rows is compared with the feed. If it still agrees, no row of the
 * symbol is stale; if not, the whole symbol is reloaded, and every row then
 * carries the day of the reload. A run that fails changes nothing in the table,
 * so the next run finds the same symbol again: the mechanism heals itself and
 * depends on no single run succeeding.
 *
 * Proof that one row is enough. A row of date d read on day t is stale exactly
 * when the stock went ex-rights on some day E with E > d and E > t. Take any
 * stale row (d', t') and the checked row (d, t), t being the symbol's earliest
 * read day. Then E > t' >= t >= d (a row is never read before its own date),
 * so the checked row is stale too.
 *
 * The one case this cannot see: two reads of a symbol on the SAME calendar day,
 * one before and one after the feed re-adjusted it that day. adjusted_as_of is
 * a day, so the two look alike. "exact" mode compares every stored session and
 * has no such gap; it is the manual command's job.
 */
import {
  findReadjustedSymbols,
  planAdjustmentReload,
  type AdjustmentReloadPlan,
  type StoredAdjustedClose,
} from "@/lib/market/market-bars-adjustment";
import type { MarketBarRow } from "@/lib/market/market-bars-finfo";

/**
 * More symbols than this re-adjusted in one daily run is not corporate actions,
 * it is the feed (or this code) being wrong. Nothing is reloaded then, and the
 * same symbols are found again by every later run until someone runs the manual
 * command, which has no ceiling. An ordinary day has none to a handful.
 */
export const MAX_READJUSTED_SYMBOLS = 150;

/** Most sessions one daily run reads again. The rest wait their turn (see planAdjustmentChecks). */
export const MAX_CHECK_SESSIONS = 40;

/**
 * For one symbol: the day its stalest rows were read, and the oldest and the
 * newest date among the rows read that day. Either date can be the one checked.
 */
export type AdjustmentCandidate = {
  symbol: string;
  /** YYYY-MM-DD: the symbol's earliest adjusted_as_of. */
  readOn: string;
  oldest: string;
  newest: string;
};

export type AdjustmentCheck = { session: string; symbols: ReadonlySet<string> | "all" };

export type AdjustmentCheckPlan = {
  checks: AdjustmentCheck[];
  /** Symbols every row of which was read today: nothing can have happened since. */
  readToday: number;
  /** Left for a later run because of the session limit. */
  deferred: { sessions: number; symbols: number };
};

/**
 * Which stored sessions to read again, and which symbols to compare on each.
 *
 * Each symbol offers two dates (the oldest and the newest of its stalest rows).
 * It is assigned to the one more symbols share, so that after a history load
 * nearly the whole market is checked with one request.
 *
 * Above the limit, the session with the most symbols is always read; the others
 * take turns: each working day the next stretch of the list, so that every one
 * of them is read within ceil(others / (limit - 1)) consecutive working-day
 * runs. The turn is counted in WORKING days (Monday to Friday), because the
 * workflow runs on those only: counted in calendar days, a list whose cycle is
 * a multiple of seven days leaves the stretches that fall on a weekend unread
 * for ever.
 */
/** Monday-to-Friday days from a fixed Monday up to the day; a weekend counts as the Monday after it. */
export function workingDayNumber(day: string): number {
  // 1970-01-01 was a Thursday: three days after Monday 1969-12-29.
  const sinceMonday = Math.floor(Date.parse(`${day}T00:00:00.000Z`) / 86_400_000) + 3;
  return Math.floor(sinceMonday / 7) * 5 + Math.min(sinceMonday % 7, 5);
}

export function planAdjustmentChecks(
  candidates: readonly AdjustmentCandidate[],
  options: { today: string; maxSessions?: number }
): AdjustmentCheckPlan {
  const stale = candidates.filter((c) => c.readOn < options.today);
  const shared = new Map<string, number>();
  for (const c of stale) {
    for (const d of new Set([c.oldest, c.newest])) shared.set(d, (shared.get(d) ?? 0) + 1);
  }
  const bySession = new Map<string, Set<string>>();
  for (const c of stale) {
    const session = (shared.get(c.newest) ?? 0) > (shared.get(c.oldest) ?? 0) ? c.newest : c.oldest;
    (bySession.get(session) ?? bySession.set(session, new Set()).get(session)!).add(c.symbol);
  }
  const all = [...bySession.entries()]
    .map(([session, symbols]) => ({ session, symbols }))
    .sort((a, b) => b.symbols.size - a.symbols.size || a.session.localeCompare(b.session));

  const max = options.maxSessions ?? Number.POSITIVE_INFINITY;
  const readToday = candidates.length - stale.length;
  if (all.length <= max) return { checks: all, readToday, deferred: { sessions: 0, symbols: 0 } };

  const [largest, ...rest] = all;
  rest.sort((a, b) => a.session.localeCompare(b.session));
  const take = Math.max(0, Math.floor(max) - 1);
  const start = rest.length === 0 ? 0 : (workingDayNumber(options.today) * take) % rest.length;
  const turn = Array.from({ length: Math.min(take, rest.length) }, (_, i) => rest[(start + i) % rest.length]!);
  const chosen = new Set(turn.map((t) => t.session));
  const waiting = rest.filter((r) => !chosen.has(r.session));
  return {
    checks: max >= 1 ? [largest!, ...turn] : [],
    readToday,
    deferred: {
      sessions: waiting.length + (max >= 1 ? 0 : 1),
      symbols: waiting.reduce((n, w) => n + w.symbols.size, 0) + (max >= 1 ? 0 : largest!.symbols.size),
    },
  };
}

export type ReconcileDeps = {
  /**
   * The stalest rows of each symbol. "latest_session": only symbols that have a
   * row on the newest stored session (a symbol gets a new row, and so can get a
   * seam, only then). "all": every symbol in the table.
   */
  candidates: (scope: "latest_session" | "all") => Promise<AdjustmentCandidate[]>;
  /** Every stored session, oldest first. Read in exact mode only. */
  storedSessions: () => Promise<string[]>;
  /** What the table holds for the session. */
  storedAdCloses: (session: string) => Promise<StoredAdjustedClose[]>;
  /** Every date the table holds for the symbol, oldest first. */
  storedDates: (symbol: string) => Promise<string[]>;
  /** The feed's rows for the session, read now. */
  fetchSession: (session: string) => Promise<MarketBarRow[]>;
  /** The feed's history of the symbol from `fromDay` on, and when that answer arrived. */
  fetchHistory: (symbol: string, fromDay: string) => Promise<{ rows: MarketBarRow[]; readAt: Date }>;
  /**
   * Writes the plan in one transaction; absent in a dry run. `readAt` is when
   * the history it was planned from was read: that, not the start of the run,
   * is the day the new adjusted prices are as of.
   */
  apply?: (plan: AdjustmentReloadPlan, readAt: Date) => Promise<number>;
};

/**
 * daily: symbols of the newest session, with the ceiling and the session limit.
 * full:  every symbol, no ceiling, no limit (after a history load; by hand).
 * exact: every stored session compared row by row, no ceiling (by hand).
 */
export type ReconcileMode = "daily" | "full" | "exact";

export type ReconcileOptions = {
  mode: ReconcileMode;
  /** The VN calendar day of the run, YYYY-MM-DD. */
  today: string;
  maxSymbols?: number;
  maxSessions?: number;
  /**
   * True once the run should start nothing new. Asked before each session is
   * read and before each symbol is reloaded; a symbol being reloaded is always
   * finished (one transaction). What is left is found again by the next run.
   */
  outOfTime?: () => boolean;
};

type Readjusted = { symbol: string; session: string; storedAdClose: number; freshAdClose: number };

type ReconcileCounts = {
  mode: ReconcileMode;
  /** Stored sessions read again from the feed. */
  sessionsRead: number;
  /** Stored rows compared with the feed. */
  compared: number;
  readToday: number;
  deferred: { sessions: number; symbols: number };
  /** Sessions that could not be read again: their symbols were not checked by this run. */
  unchecked: { session: string; symbols: number | "all"; reason: string }[];
  /** Not started because the run was out of time: sessions not read, re-adjusted symbols not reloaded. */
  stoppedForTime: { sessions: number; symbols: string[] };
};

export type ReconcileResult =
  | (ReconcileCounts & {
      ok: true;
      reloaded: (Readjusted & { dates: number; written: boolean })[];
      /** Re-adjusted, but not reloaded: the reason is given. Their series is on two bases until a later run. */
      failed: { symbol: string; reason: string }[];
    })
  | (ReconcileCounts & { ok: false; reason: "too_many_readjusted"; readjusted: number; symbols: string[] });

/** True when the run left nothing behind: every check was made and every re-adjusted symbol reloaded. */
export function reconcileIsClean(result: ReconcileResult): boolean {
  return (
    result.ok &&
    result.failed.length === 0 &&
    result.unchecked.length === 0 &&
    result.stoppedForTime.sessions === 0 &&
    result.stoppedForTime.symbols.length === 0
  );
}

/** Most symbol names in one warning line; the rest are counted. */
const WARNING_NAMES = 40;

function names(list: readonly string[]): string {
  const shown = list.slice(0, WARNING_NAMES).join(", ");
  return list.length > WARNING_NAMES ? `${shown} and ${list.length - WARNING_NAMES} more` : shown;
}

/**
 * What a run left undone, as GitHub Actions annotations (`::warning::`), so
 * that it shows on the run's summary page even though the step that prints it
 * is allowed to fail. Empty for a clean run. Every line names the symbols or
 * sessions concerned and says what happens next.
 */
/** A dry run that found re-adjusted symbols has left them as they are. */
export function dryRunFoundReadjusted(result: ReconcileResult): boolean {
  return result.ok && result.reloaded.some((r) => !r.written);
}

export function reconcileWarnings(result: ReconcileResult): string[] {
  const title = "::warning title=market_daily_bars adjusted prices::";
  const manual = "npx tsx scripts/reconcile-market-bars.ts --apply";
  const out: string[] = [];
  if (!result.ok) {
    out.push(
      `${title}${result.readjusted} symbols look re-adjusted at once, above the daily ceiling: NOTHING was reloaded. ` +
        `Their adjusted series are on two bases until this is run by hand (after checking the feed): ${manual}. ` +
        `Symbols: ${names(result.symbols)}`
    );
  } else if (result.failed.length > 0) {
    out.push(
      `${title}re-adjusted by the feed but NOT reloaded (on two bases until a later run succeeds): ` +
        result.failed
          .slice(0, WARNING_NAMES)
          .map((f) => `${f.symbol} (${f.reason})`)
          .join("; ") +
        (result.failed.length > WARNING_NAMES ? ` and ${result.failed.length - WARNING_NAMES} more` : "")
    );
  }
  if (result.deferred.sessions > 0) {
    out.push(
      `${title}${result.deferred.sessions} stored session(s) (${result.deferred.symbols} symbol(s)) were left for a later run by the daily limit; ` +
        `they take turns and each is read within a few working days. To check everything now: ${manual.replace(" --apply", "")} (dry run)`
    );
  }
  // A dry run reloads nothing: what it found is still on two bases.
  const found = result.ok ? result.reloaded.filter((r) => !r.written) : [];
  if (found.length > 0) {
    out.push(
      `${title}dry run: ${found.length} symbol(s) are re-adjusted at the feed and NOT yet reloaded (their stored series is on two bases). ` +
        `After looking at them: ${manual.replace(" --apply", result.mode === "exact" ? " --exact --apply" : " --apply")}. ` +
        `Symbols: ${names(found.map((f) => f.symbol))}`
    );
  }
  const late = result.stoppedForTime;
  if (late.sessions > 0 || late.symbols.length > 0) {
    out.push(
      `${title}the run stopped at its time limit: ${late.sessions} stored session(s) not read again` +
        (late.symbols.length > 0
          ? `, and ${late.symbols.length} re-adjusted symbol(s) NOT reloaded (on two bases${result.mode === "exact" ? "" : " until the next run"}): ${names(late.symbols)}`
          : "") +
        (result.mode === "exact"
          ? `. An exact run always starts at the oldest session, so the next one will not get further: run it by hand with a larger --budget-seconds, or none` +
            (late.symbols.length > 0 ? `, and reload what it finds: ${manual.replace(" --apply", " --exact --apply")}` : "")
          : `. The next run starts from what is stored and does them.`)
    );
  }
  if (result.unchecked.length > 0) {
    out.push(
      `${title}${result.unchecked.length} stored session(s) could not be read again, so their symbols were NOT checked by this run ` +
        `(the next run checks them again): ` +
        result.unchecked
          .slice(0, 10)
          .map((u) => `${u.session} (${u.symbols} symbol(s): ${u.reason})`)
          .join("; ")
    );
  }
  return out;
}

export async function reconcileStoredAdjustments(
  deps: ReconcileDeps,
  options: ReconcileOptions
): Promise<ReconcileResult> {
  const daily = options.mode === "daily";
  let plan: AdjustmentCheckPlan;
  if (options.mode === "exact") {
    plan = {
      checks: (await deps.storedSessions()).map((session) => ({ session, symbols: "all" as const })),
      readToday: 0,
      deferred: { sessions: 0, symbols: 0 },
    };
  } else {
    plan = planAdjustmentChecks(await deps.candidates(daily ? "latest_session" : "all"), {
      today: options.today,
      maxSessions: options.maxSessions ?? (daily ? MAX_CHECK_SESSIONS : undefined),
    });
  }

  const changed = new Map<string, Readjusted>();
  const unchecked: ReconcileCounts["unchecked"] = [];
  let compared = 0;
  let sessionsRead = 0;
  let sessionsNotRead = 0;
  for (const check of plan.checks) {
    if (options.outOfTime?.()) {
      sessionsNotRead += 1;
      continue;
    }
    try {
      const wanted = check.symbols;
      const stored = (await deps.storedAdCloses(check.session)).filter(
        (row) => wanted === "all" || wanted.has(row.symbol)
      );
      if (stored.length === 0) continue;
      const fresh = await deps.fetchSession(check.session);
      sessionsRead += 1;
      compared += stored.length;
      for (const item of findReadjustedSymbols(stored, fresh)) {
        if (!changed.has(item.symbol)) changed.set(item.symbol, { ...item, session: check.session });
      }
    } catch (error) {
      // One session that cannot be read must not stop the others being checked.
      unchecked.push({
        session: check.session,
        symbols: check.symbols === "all" ? "all" : check.symbols.size,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const counts: ReconcileCounts = {
    mode: options.mode,
    sessionsRead,
    compared,
    readToday: plan.readToday,
    deferred: plan.deferred,
    unchecked,
    stoppedForTime: { sessions: sessionsNotRead, symbols: [] },
  };
  const found = [...changed.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const ceiling = options.maxSymbols ?? (daily ? MAX_READJUSTED_SYMBOLS : Number.POSITIVE_INFINITY);
  if (found.length > ceiling) {
    return {
      ...counts,
      ok: false,
      reason: "too_many_readjusted",
      readjusted: found.length,
      symbols: found.map((f) => f.symbol),
    };
  }

  const reloaded: Extract<ReconcileResult, { ok: true }>["reloaded"] = [];
  const failed: { symbol: string; reason: string }[] = [];
  for (const item of found) {
    if (options.outOfTime?.()) {
      counts.stoppedForTime.symbols.push(item.symbol);
      continue;
    }
    try {
      const dates = await deps.storedDates(item.symbol);
      const history = await deps.fetchHistory(item.symbol, dates[0]!);
      const reload = planAdjustmentReload(item.symbol, dates, history.rows);
      if (reload.missingFromFeed.length > 0) {
        failed.push({
          symbol: item.symbol,
          reason: `${reload.missingFromFeed.length} stored date(s) not in the feed's history, first ${reload.missingFromFeed[0]}`,
        });
        continue;
      }
      if (deps.apply) await deps.apply(reload, history.readAt);
      reloaded.push({ ...item, dates: reload.updates.length, written: deps.apply !== undefined });
    } catch (error) {
      // One symbol's failure must not leave the others on two bases.
      failed.push({ symbol: item.symbol, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { ...counts, ok: true, reloaded, failed };
}

export type BackfillSessionPlan =
  | { session: string; action: "fetch" }
  | { session: string; action: "skip"; reason: "already_has_rows" | "session_in_progress" | "future_date" };

/**
 * The sessions a history load looks at, oldest first: the newest `sessions`
 * trading days, or those of [from, to]. A session that already has rows is
 * never touched.
 */
export function planMarketBarBackfill(input: {
  tradingDays: readonly string[];
  sessionsWithRows: ReadonlySet<string>;
  unsettled: (session: string) => "session_in_progress" | "future_date" | null;
  sessions?: number;
  from?: string;
  to?: string;
}): BackfillSessionPlan[] {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const days = [...new Set(input.tradingDays)].sort();
  let chosen: string[];
  if (input.from !== undefined || input.to !== undefined) {
    if (!input.from || !input.to || !iso.test(input.from) || !iso.test(input.to)) {
      throw new Error("--from and --to are both needed, as YYYY-MM-DD");
    }
    if (input.from > input.to) throw new Error(`--from ${input.from} is after --to ${input.to}`);
    chosen = days.filter((d) => d >= input.from! && d <= input.to!);
  } else {
    const n = input.sessions ?? 0;
    if (!Number.isInteger(n) || n <= 0) throw new Error("--sessions must be a positive whole number");
    chosen = days.slice(-n);
  }
  return chosen.map((session): BackfillSessionPlan => {
    if (input.sessionsWithRows.has(session)) return { session, action: "skip", reason: "already_has_rows" };
    const unsettled = input.unsettled(session);
    if (unsettled) return { session, action: "skip", reason: unsettled };
    return { session, action: "fetch" };
  });
}
