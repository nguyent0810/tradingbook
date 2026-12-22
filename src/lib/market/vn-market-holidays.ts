/**
 * Weekdays on which the Vietnamese exchanges do not trade.
 *
 * Why a static list: the app has no feed for the exchange calendar, and without
 * one a Tết closure (5 sessions) reads as "data stalled".
 *
 * Status of each entry:
 *  - "observed": the day has passed and BOTH bar feeds (VNDirect dchart, DNSE
 *    Entrade) hold no VNINDEX session for it — checked 2026-12-22. All fourteen
 *    2026 entries are of this kind; they match HOSE notice 2294/TB-SGDHCM
 *    (09/12/2025) plus the three closures added during the year (02/01, 24/11).
 *  - "expected": NOT announced by HOSE/HNX. Derived from the Labour Code fixed
 *    dates, Government Office letter 10065/VPCP-KGVX (02/10/2026) on the 2027
 *    civil-servant breaks, and Resolution 28/2026/QH16 (24/11). The exchanges
 *    publish their schedule in December and may differ, notably on which days
 *    around Tết and National Day are closed. Re-check when the 2027 notice is out.
 *
 * Outside {@link VN_MARKET_HOLIDAYS_FROM}..{@link VN_MARKET_HOLIDAYS_TO} nothing
 * is known: callers must treat the calendar as "weekdays only" and say so
 * (`SessionLagDto.holidaysKnown === false`).
 */

export type VnMarketHoliday = {
  /** VN calendar day, `YYYY-MM-DD`. Always a weekday. */
  day: string;
  name: string;
  status: "observed" | "expected";
};

export const VN_MARKET_HOLIDAYS_FROM = "2026-01-01";
export const VN_MARKET_HOLIDAYS_TO = "2027-12-31";

const TET_2026 = "Tết Nguyên đán Bính Ngọ";
const TET_2027 = "Tết Nguyên đán Đinh Mùi";

export const VN_MARKET_HOLIDAY_LIST: readonly VnMarketHoliday[] = [
  { day: "2026-01-01", name: "Tết Dương lịch", status: "observed" },
  { day: "2026-01-02", name: "Tết Dương lịch (hoán đổi)", status: "observed" },
  { day: "2026-02-16", name: TET_2026, status: "observed" },
  { day: "2026-02-17", name: TET_2026, status: "observed" },
  { day: "2026-02-18", name: TET_2026, status: "observed" },
  { day: "2026-02-19", name: TET_2026, status: "observed" },
  { day: "2026-02-20", name: TET_2026, status: "observed" },
  { day: "2026-04-27", name: "Giỗ Tổ Hùng Vương (nghỉ bù)", status: "observed" },
  { day: "2026-04-30", name: "Ngày Chiến thắng 30/4", status: "observed" },
  { day: "2026-05-01", name: "Quốc tế Lao động", status: "observed" },
  { day: "2026-08-31", name: "Quốc khánh", status: "observed" },
  { day: "2026-09-01", name: "Quốc khánh", status: "observed" },
  { day: "2026-09-02", name: "Quốc khánh", status: "observed" },
  { day: "2026-11-24", name: "Ngày Văn hóa Việt Nam", status: "observed" },

  { day: "2027-01-01", name: "Tết Dương lịch", status: "expected" },
  { day: "2027-02-04", name: TET_2027, status: "expected" },
  { day: "2027-02-05", name: TET_2027, status: "expected" },
  { day: "2027-02-08", name: TET_2027, status: "expected" },
  { day: "2027-02-09", name: TET_2027, status: "expected" },
  { day: "2027-02-10", name: TET_2027, status: "expected" },
  { day: "2027-04-16", name: "Giỗ Tổ Hùng Vương", status: "expected" },
  { day: "2027-04-30", name: "Ngày Chiến thắng 30/4", status: "expected" },
  { day: "2027-05-03", name: "Quốc tế Lao động (nghỉ bù)", status: "expected" },
  { day: "2027-09-02", name: "Quốc khánh", status: "expected" },
  { day: "2027-09-03", name: "Quốc khánh", status: "expected" },
  { day: "2027-11-24", name: "Ngày Văn hóa Việt Nam", status: "expected" },
];

export const VN_MARKET_HOLIDAYS: ReadonlySet<string> = new Set(
  VN_MARKET_HOLIDAY_LIST.map((h) => h.day)
);

/** True when every day of [from, to] lies inside the range the list covers. */
export function vnMarketHolidaysCover(from: string, to: string): boolean {
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;
  return lo >= VN_MARKET_HOLIDAYS_FROM && hi <= VN_MARKET_HOLIDAYS_TO;
}

/** The holiday set with the range it is known for — the one entry point for callers. */
export function loadTradingHolidays(): { holidays: ReadonlySet<string>; from: string; to: string } {
  return { holidays: VN_MARKET_HOLIDAYS, from: VN_MARKET_HOLIDAYS_FROM, to: VN_MARKET_HOLIDAYS_TO };
}
