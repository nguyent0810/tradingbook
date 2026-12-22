/**
 * Keeps a daily bar that is still forming out of the database.
 *
 * The free chart feeds return a bar for the current day while the session is
 * open. A bar import that runs then (GitHub delayed scheduled runs into the next
 * session in December 2026) would store a half-day bar as the day's bar, and
 * the scan and the prospective recorder would read it as settled.
 *
 * Bar days are VN calendar days stored as UTC midnight (scripts/vn_free_bars.py
 * `_vn_session_day`), so the bar's ISO day is compared with the VN calendar day
 * of the wall clock. Pure: the clock is a parameter.
 */

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Minutes after VN midnight from which the day's bar counts as settled: 15:30.
 * The closing auction ends 14:45 and negotiated trades end 15:00. It must stay
 * before the earliest import trigger (16:00 ICT), or an on-time run would drop
 * the very session it exists to import.
 */
export const SESSION_SETTLED_MINUTES_VN = 15 * 60 + 30;

export type UnsettledBarReason = "session_in_progress" | "future_date";

/** VN calendar day (YYYY-MM-DD) and minutes since VN midnight for an instant. */
export function vnDayAndMinutes(now: Date): { day: string; minutes: number } {
  const vn = new Date(now.getTime() + VN_UTC_OFFSET_MS);
  return {
    day: vn.toISOString().slice(0, 10),
    minutes: vn.getUTCHours() * 60 + vn.getUTCMinutes(),
  };
}

/**
 * Why a bar dated `barDayIso` must not be stored at `now`, or null when it may.
 * - a day after the VN "today" cannot exist yet;
 * - today's bar before {@link SESSION_SETTLED_MINUTES_VN} is still forming.
 */
export function unsettledBarReason(barDayIso: string, now: Date): UnsettledBarReason | null {
  const { day, minutes } = vnDayAndMinutes(now);
  if (barDayIso > day) return "future_date";
  if (barDayIso === day && minutes < SESSION_SETTLED_MINUTES_VN) return "session_in_progress";
  return null;
}
