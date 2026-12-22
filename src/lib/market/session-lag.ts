/**
 * How many trading sessions the stored data is behind the session that should
 * already be imported — the question "is today's data in yet?", which none of
 * the alignment checks answers (they compare stored dates with each other).
 *
 * The existing stall flag (`dataStallFlag`) only speaks from 3 weekdays and
 * counts "today" before today's import is due, so one or two lost sessions are
 * silent. This counts against an explicit expectation instead.
 *
 * Pure: clock and holidays are parameters. Session days are VN calendar days
 * (`YYYY-MM-DD`), as stored in the bar tables.
 */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Minutes after VN midnight by which a session's import should have finished:
 * 19:30. The primary trigger fires 16:17 ICT and a run takes ~30 min; the
 * fallback fires 18:17 ICT. Before this, the day's session is not yet expected.
 */
export const IMPORT_DEADLINE_MINUTES_VN = 19 * 60 + 30;

/** Sessions behind from which the level is "stalled" rather than "late". */
export const SESSION_LAG_STALLED_FROM = 3;

export type SessionLagLevel = "ok" | "late" | "stalled" | "unknown";

export type SessionLagDto = {
  /** Latest session whose import deadline has passed (`YYYY-MM-DD`). */
  expectedSession: string;
  /** Latest VNINDEX bar day, or null when there is none. */
  benchmarkSession: string | null;
  /** Latest equity bar day (max over all symbols), or null. */
  equitySession: string | null;
  /** Trading days after `benchmarkSession` up to `expectedSession`; 0 = current; null = no data. */
  benchmarkLagSessions: number | null;
  equityLagSessions: number | null;
  /** The larger of the MEASURED lags; null when neither series has data. */
  lagSessions: number | null;
  /**
   * ok = 0 behind · late = 1–2 behind · stalled = 3 or more, or one series has
   * no bars at all · unknown = neither series has bars.
   * A closure the calendar does not know counts as missing sessions (see `holidaysKnown`).
   */
  level: SessionLagLevel;
  /**
   * True when the count stopped at the SESSION_LAG_SCAN_DAYS calendar-day scan limit:
   * the real lag is AT LEAST `lagSessions`, and `message` says "ít nhất".
   */
  lagIsLowerBound: boolean;
  /**
   * Which MEASURED series is behind (lag > 0); "both" when equally behind. A
   * series with no bars at all is never named here — see `missing`.
   */
  behind: "benchmark" | "equity" | "both" | null;
  /** Series with no bars at all. Its lag cannot be measured and is null. */
  missing: "benchmark" | "equity" | "both" | null;
  /** Vietnamese sentence for display; null when level is "ok". */
  message: string | null;
  /**
   * True when a holiday calendar was supplied and covers every day between the
   * stored data and `expectedSession`. False = weekdays only: a closure then
   * counts as missing sessions, and `message` says so.
   */
  holidaysKnown: boolean;
};

/** A holiday list with the range of days it is known for. */
export type SessionCalendar = {
  holidays: ReadonlySet<string>;
  /** First and last day the list covers (`YYYY-MM-DD`). */
  from: string;
  to: string;
};

function isTradingDay(day: Date, holidays: ReadonlySet<string>): boolean {
  const dow = day.getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(day.toISOString().slice(0, 10));
}

/** Latest trading day whose import deadline has passed at `now`. */
export function expectedLatestSession(
  now: Date,
  holidays: ReadonlySet<string> = new Set(),
  /** Minutes after VN midnight from which the day itself counts. */
  deadlineMinutes: number = IMPORT_DEADLINE_MINUTES_VN
): string {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const minutes = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  const cursor = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
  if (minutes < deadlineMinutes) cursor.setUTCDate(cursor.getUTCDate() - 1);
  // Bounded: no closure is anywhere near 60 days.
  for (let i = 0; i < 60 && !isTradingDay(cursor, holidays); i++) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return cursor.toISOString().slice(0, 10);
}

/** Calendar days the lag count scans before giving up (a bit over two years). */
export const SESSION_LAG_SCAN_DAYS = 800;

/**
 * Trading days strictly after `from` up to and including `to`; 0 when
 * `from >= to`. `capped` is true when the scan limit was reached first: `n` is
 * then a lower bound.
 */
export function countTradingDays(
  from: string,
  to: string,
  holidays: ReadonlySet<string> = new Set()
): { n: number; capped: boolean } {
  const cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(end.getTime())) return { n: 0, capped: false };
  let n = 0;
  for (let i = 0; i < SESSION_LAG_SCAN_DAYS && cursor < end; i++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (isTradingDay(cursor, holidays)) n++;
  }
  return { n, capped: cursor < end };
}

export function tradingDaysBetween(
  from: string,
  to: string,
  holidays: ReadonlySet<string> = new Set()
): number {
  return countTradingDays(from, to, holidays).n;
}

function fmtDayVi(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

export function buildSessionLag(params: {
  benchmarkSession: string | null;
  equitySession: string | null;
  now: Date;
  /** Exchange holidays with their covered range. Omitted = weekdays only. */
  calendar?: SessionCalendar;
}): SessionLagDto {
  const holidays = params.calendar?.holidays ?? new Set<string>();
  const expectedSession = expectedLatestSession(params.now, holidays);
  const lagOf = (s: string | null) => (s ? countTradingDays(s, expectedSession, holidays) : null);
  const bLag = lagOf(params.benchmarkSession);
  const eLag = lagOf(params.equitySession);
  const b = bLag?.n ?? null;
  const e = eLag?.n ?? null;
  // Known only if the list covers the whole stretch being counted.
  const earliest = [params.benchmarkSession, params.equitySession, expectedSession]
    .filter((d): d is string => d != null)
    .sort()[0]!;
  const cal = params.calendar;
  const holidaysKnown =
    cal != null && earliest >= cal.from && earliest <= cal.to && expectedSession >= cal.from && expectedSession <= cal.to;
  const missing: SessionLagDto["missing"] =
    b == null && e == null ? "both" : b == null ? "benchmark" : e == null ? "equity" : null;
  const base = {
    holidaysKnown,
    expectedSession,
    benchmarkSession: params.benchmarkSession,
    equitySession: params.equitySession,
    benchmarkLagSessions: b,
    equityLagSessions: e,
    missing,
  };

  if (missing === "both") {
    return {
      ...base,
      lagSessions: null,
      lagIsLowerBound: false,
      level: "unknown",
      behind: null,
      message: "Chưa có dữ liệu nến nào trong cơ sở dữ liệu.",
    };
  }

  // Only measured series carry a lag; a missing one is reported as missing, never as "N behind".
  const lagSessions = Math.max(b ?? 0, e ?? 0);
  const behind: SessionLagDto["behind"] =
    lagSessions === 0
      ? null
      : b != null && e != null
        ? b === e
          ? "both"
          : b > e
            ? "benchmark"
            : "equity"
        : b != null
          ? "benchmark"
          : "equity";
  // The bound applies when the series that sets the lag hit the scan limit.
  const lagIsLowerBound =
    (bLag != null && bLag.capped && bLag.n === lagSessions) ||
    (eLag != null && eLag.capped && eLag.n === lagSessions);

  if (missing == null && lagSessions === 0) {
    return { ...base, lagSessions: 0, lagIsLowerBound: false, level: "ok", behind: null, message: null };
  }

  const level: SessionLagLevel =
    missing != null || lagSessions >= SESSION_LAG_STALLED_FROM ? "stalled" : "late";
  const parts: string[] = [];
  if (missing === "benchmark") parts.push("VNINDEX không có dữ liệu.");
  if (missing === "equity") parts.push("Nến cổ phiếu không có dữ liệu.");
  if (behind != null) {
    const who = behind === "both" ? "Dữ liệu" : behind === "benchmark" ? "VNINDEX" : "Nến cổ phiếu";
    const latest = behind === "equity" ? params.equitySession : params.benchmarkSession;
    parts.push(
      `${who} dừng ở phiên ${latest ? fmtDayVi(latest) : "không xác định"}, chậm ` +
        `${lagIsLowerBound ? "ít nhất " : ""}${lagSessions} phiên so với ` +
        `phiên ${fmtDayVi(expectedSession)} lẽ ra đã nhập xong.`
    );
    if (!holidaysKnown) parts.push("Nếu sàn nghỉ lễ thì bỏ qua.");
  }
  return { ...base, lagSessions, lagIsLowerBound, level, behind, message: parts.join(" ") };
}
