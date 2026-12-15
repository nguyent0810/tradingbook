import { RISK_LOCK_THRESHOLDS as T, VN_UTC_OFFSET_MS } from "./thresholds";

/**
 * Trạng thái khoá tạo lệnh tiền thật của tài khoản học phí (ADR 0002, ADR 0005).
 *
 * Hàm THUẦN: mọi dữ liệu — lệnh đã đóng, vốn nạp, review, sự kiện kill switch,
 * mốc trần cứng đã ghi, và `now` — được truyền vào. Không đọc DB, không đọc đồng
 * hồ. Không tính được thì KHOÁ kèm lý do (fail closed), không bao giờ mở.
 *
 * Cách tính: phát lại theo thứ tự thời gian mọi lệnh đóng và mọi review.
 * - Vốn tại t = tổng nạp/rút trong sổ vốn có mốc ≤ t + tổng lãi lỗ ròng (sau phí)
 *   của lệnh đóng tới t (#32). Nạp/rút giữ nguyên drawdown và lỗ tuần tính theo %.
 * - Đỉnh vốn = vốn lớn nhất từng đạt, ghi tại mốc nạp ban đầu và mỗi lần đóng lệnh.
 * - Lỗ tuần = lãi lỗ của lệnh đóng trong tuần (thứ Hai–Chủ nhật, giờ VN) / vốn
 *   cuối tuần trước (tuần đầu: vốn nạp).
 * - Điều kiện tiền (drawdown, lỗ tuần, trần cứng) chỉ xét khi một lệnh THUA đóng:
 *   lệnh lãi/hoà vốn không thể làm chúng xấu đi, và sau review ADR yêu cầu đúng
 *   như vậy để khoản lỗ cũ không khoá lại ngay.
 * - Chuỗi thua và cửa sổ 10 lệnh chỉ đếm lệnh đóng sau review hiệu lực gần nhất.
 */

export type RiskLockStatus = "OPEN" | "SOFT_HALT" | "HARD_CAP" | "KILL_SWITCH" | "UNAVAILABLE";

export type ClosedTradeInput = {
  id: string;
  symbol: string;
  closedAt: Date | null;
  /** Lãi lỗ ròng sau phí, đơn vị ĐỒNG (không phải nghìn ₫). */
  realizedPnlVnd: number | null;
  /** Nhãn Tuân thủ (`TradeExitDiscipline`), null = chưa gán. */
  discipline: string | null;
};

export type HaltReviewInput = {
  id: string;
  createdAt: Date;
  cause: string;
  adjustment: string;
};

export type KillSwitchEventInput = {
  kind: "ENGAGED" | "RELEASED";
  at: Date;
  reason: string | null;
};

/** Một dòng tiền của sổ nạp/rút vốn (#32): số tiền có dấu, áp vào vốn tại `occurredAt`. */
export type CapitalFlowInput = {
  occurredAt: Date;
  /** Đồng, có dấu: dương = nạp, âm = rút. */
  amountVnd: number;
};

export type RiskLockInput = {
  now: Date;
  /**
   * Sổ nạp/rút vốn (#32, ADR 0006). Khi có, đây là nguồn vốn nạp duy nhất: mỗi
   * dòng áp vào vốn tại đúng thời điểm của nó, không co giãn lịch sử.
   */
  capitalEvents?: readonly CapitalFlowInput[];
  /**
   * Dạng rút gọn cũ: một khoản nạp duy nhất áp trước mọi lịch sử. Chỉ dùng khi
   * không có `capitalEvents` (biến môi trường dự phòng, test). null = chưa có vốn.
   */
  netDepositsVnd?: number | null;
  closedTrades: readonly ClosedTradeInput[];
  reviews: readonly HaltReviewInput[];
  killSwitchEvents: readonly KillSwitchEventInput[];
  /** Thời điểm trần cứng đã được ghi lại trước đó (sự kiện bất biến), nếu có. */
  hardCapRecordedAt: Date | null;
};

export type SoftHaltTrigger =
  | { kind: "DRAWDOWN"; drawdownPct: number; equityVnd: number; peakVnd: number }
  | { kind: "WEEKLY_LOSS"; weeklyPct: number; weekPnlVnd: number; weekBaseVnd: number; weekStart: Date }
  | { kind: "LOSS_STREAK"; streak: number }
  | { kind: "RULE_VIOLATIONS"; count: number; window: number };

export type RiskLockMetrics = {
  equityVnd: number;
  peakVnd: number;
  /** Phần trăm, âm khi dưới đỉnh (−8 = −8%). */
  drawdownPct: number;
  weekStart: Date;
  weekPnlVnd: number;
  weekBaseVnd: number;
  weeklyPct: number;
  /** Chuỗi thua hiện tại, chỉ đếm lệnh đóng sau review hiệu lực gần nhất. */
  lossStreak: number;
  /** Số `RULE_VIOLATION` trong cửa sổ 10 lệnh hiện tại (cùng mốc đếm). */
  ruleViolationsInWindow: number;
  /** Mốc bắt đầu đếm (review hiệu lực gần nhất), null = từ đầu. */
  countersSince: Date | null;
};

export type RiskLockState = {
  /** Trạng thái nặng nhất: HARD_CAP > UNAVAILABLE > KILL_SWITCH > SOFT_HALT > OPEN. */
  status: RiskLockStatus;
  locked: boolean;
  /** Các dòng mô tả, một dòng cho mỗi khoá đang hiệu lực. */
  reasons: string[];
  hardCap: { at: Date; drawdownPct: number | null; recorded: boolean } | null;
  killSwitch: { engagedAt: Date; reason: string | null } | null;
  softHalt: {
    lockedAt: Date;
    triggers: SoftHaltTrigger[];
    /** Lệnh đóng sau lần khoá còn thiếu nhãn Tuân thủ — review chưa mở được khoá khi còn lệnh ở đây. */
    unlabeledTrades: { id: string; symbol: string }[];
  } | null;
  /** Lý do fail closed; null khi tính được. */
  unavailable: string | null;
  metrics: RiskLockMetrics | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Nửa đêm thứ Hai (giờ VN) của tuần chứa `t`, dưới dạng mốc UTC. */
export function vnWeekStart(t: Date): Date {
  const local = t.getTime() + VN_UTC_OFFSET_MS;
  const localMidnight = Math.floor(local / DAY_MS) * DAY_MS;
  const dow = new Date(localMidnight).getUTCDay(); // 0 = Chủ nhật
  const sinceMonday = (dow + 6) % 7;
  return new Date(localMidnight - sinceMonday * DAY_MS - VN_UTC_OFFSET_MS);
}

function validDate(d: Date | null | undefined): d is Date {
  return d instanceof Date && Number.isFinite(d.getTime());
}

/** Phần trăm vi-VN, 2 chữ số thập phân: −8.0001 → "−8". */
function pct(n: number): string {
  return n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

function vnd(n: number): string {
  return `${Math.round(n).toLocaleString("vi-VN")} ₫`;
}

function vnDate(d: Date): string {
  return new Date(d.getTime() + VN_UTC_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
}

export function describeTrigger(t: SoftHaltTrigger): string {
  switch (t.kind) {
    case "DRAWDOWN":
      return `drawdown từ đỉnh vốn ${pct(t.drawdownPct)}% (vốn ${vnd(t.equityVnd)}, đỉnh ${vnd(t.peakVnd)}), chạm ngưỡng −${T.softHaltDrawdownPct}%`;
    case "WEEKLY_LOSS":
      return `lỗ tuần ${pct(t.weeklyPct)}% (${vnd(t.weekPnlVnd)} trên vốn cuối tuần trước ${vnd(t.weekBaseVnd)}), chạm ngưỡng −${T.weeklyLossPct}%`;
    case "LOSS_STREAK":
      return `${t.streak} lệnh thua liên tiếp, chạm ngưỡng ${T.lossStreak}`;
    case "RULE_VIOLATIONS":
      return `${t.count} lệnh vi phạm quy tắc (RULE_VIOLATION) trong ${t.window} lệnh đóng gần nhất, chạm ngưỡng ${T.ruleViolations}`;
  }
}

function unavailableState(
  reason: string,
  killSwitch: RiskLockState["killSwitch"],
  hardCapRecordedAt: Date | null
): RiskLockState {
  const hardCap = hardCapRecordedAt ? { at: hardCapRecordedAt, drawdownPct: null, recorded: true } : null;
  const reasons = [
    ...(hardCap ? [hardCapReason(hardCap)] : []),
    `Không tính được trạng thái khoá rủi ro: ${reason} Tạo lệnh tiền thật mới đang bị khoá cho tới khi tính được.`,
    ...(killSwitch ? [killSwitchReason(killSwitch)] : []),
  ];
  return {
    status: hardCap ? "HARD_CAP" : "UNAVAILABLE",
    locked: true,
    reasons,
    hardCap,
    killSwitch,
    softHalt: null,
    unavailable: reason,
    metrics: null,
  };
}

function hardCapReason(h: NonNullable<RiskLockState["hardCap"]>): string {
  const dd = h.drawdownPct != null ? ` (drawdown ${pct(h.drawdownPct)}%)` : "";
  return (
    `Trần lỗ cứng −${T.hardCapDrawdownPct}% đã chạm lúc ${vnDate(h.at)}${dd}: tài khoản học phí đã đóng, quay về paper (ADR 0002). ` +
    "Review không mở lại được; chỉ một quyết định mới ghi thành ADR mới cho mở tài khoản mới."
  );
}

function killSwitchReason(k: NonNullable<RiskLockState["killSwitch"]>): string {
  const why = k.reason?.trim() ? ` Lý do đã ghi: “${k.reason.trim()}”.` : "";
  return `Kill switch đang bật từ ${vnDate(k.engagedAt)}.${why} Mở lại cần một lý do bằng chữ.`;
}

function softHaltReason(s: NonNullable<RiskLockState["softHalt"]>): string {
  const triggers = s.triggers.map(describeTrigger).join("; ");
  const pending =
    s.unlabeledTrades.length > 0
      ? ` Còn ${s.unlabeledTrades.length} lệnh đóng sau lần khoá chưa có nhãn Tuân thủ (${s.unlabeledTrades
          .map((t) => t.symbol)
          .join(", ")}).`
      : "";
  return (
    `Ngưỡng dừng mềm chạm lúc ${vnDate(s.lockedAt)}: ${triggers}. ` +
    `Tạo lệnh mới đang khoá tới khi có bản review ghi sau lần khoá, có nguyên nhân và điều chỉnh bằng chữ, và mọi lệnh đóng từ lần khoá đã có nhãn Tuân thủ.${pending}`
  );
}

/** Kill switch: lần bật cuối chưa có lần mở kèm lý do không rỗng sau nó. */
function resolveKillSwitch(events: readonly KillSwitchEventInput[]): RiskLockState["killSwitch"] {
  const sorted = events
    .filter((e) => validDate(e.at))
    .slice()
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  let engaged: RiskLockState["killSwitch"] = null;
  for (const e of sorted) {
    if (e.kind === "ENGAGED") {
      engaged ??= { engagedAt: e.at, reason: e.reason };
    } else if (engaged && (e.reason ?? "").trim().length > 0) {
      // Mở lại không có lý do thì không có hiệu lực.
      engaged = null;
    }
  }
  return engaged;
}

/** Mở đầu lý do fail closed khi một lệnh lãi/lỗ vượt 100% vốn trước nó. */
export const ANOMALOUS_TRADE_REASON_PREFIX = "dữ liệu lệnh bất thường (đơn vị?)";

/** Dòng nạp/rút làm vốn không dương: dữ liệu sổ sai, khoá kèm lý do. */
class FlowError extends Error {}

export function computeRiskLockState(input: RiskLockInput): RiskLockState {
  let killSwitch: RiskLockState["killSwitch"];
  try {
    killSwitch = resolveKillSwitch(input.killSwitchEvents);
  } catch (e) {
    // Không đọc được kill switch: coi như đang bật.
    return unavailableState(`sự kiện kill switch không đọc được (${String(e)}).`, null, input.hardCapRecordedAt);
  }

  try {
    return computeInner(input, killSwitch);
  } catch (e) {
    if (e instanceof FlowError) return unavailableState(e.message, killSwitch, input.hardCapRecordedAt);
    return unavailableState(`lỗi khi tính (${String(e)}).`, killSwitch, input.hardCapRecordedAt);
  }
}

/** Reason when no account capital is set; the Book panel links to Settings on it. */
export const MISSING_CAPITAL_REASON =
  "chưa có vốn tài khoản học phí trong Cài đặt (F5) — thiếu vốn nạp để đo drawdown và lỗ tuần.";

/**
 * Gom sổ nạp/rút thành các dòng tiền theo thời điểm (cùng mốc thì cộng gộp — một
 * bản sửa nhập nhầm mang đúng mốc của sự kiện nó sửa nên triệt tiêu tại chỗ).
 * null = sổ có dòng hỏng.
 */
function normalizeFlows(input: RiskLockInput): { atMs: number; amount: number }[] | null {
  if (input.capitalEvents == null) {
    const d = input.netDepositsVnd;
    if (d == null) return [];
    if (!Number.isFinite(d)) return null;
    return [{ atMs: Number.NEGATIVE_INFINITY, amount: Math.round(d) }];
  }
  const byAt = new Map<number, number>();
  for (const e of input.capitalEvents) {
    if (!validDate(e.occurredAt) || !Number.isFinite(e.amountVnd)) return null;
    const at = e.occurredAt.getTime();
    byAt.set(at, (byAt.get(at) ?? 0) + e.amountVnd);
  }
  return [...byAt.entries()]
    .map(([atMs, amount]) => ({ atMs, amount: Math.round(amount) }))
    .filter((f) => f.amount !== 0)
    .sort((a, b) => a.atMs - b.atMs);
}

function computeInner(input: RiskLockInput, killSwitch: RiskLockState["killSwitch"]): RiskLockState {
  const flows = normalizeFlows(input);
  if (flows == null) {
    return unavailableState(
      "sổ nạp/rút vốn có dòng thiếu thời điểm hoặc số tiền.",
      killSwitch,
      input.hardCapRecordedAt
    );
  }
  if (flows.length === 0 || flows[0].amount <= 0) {
    return unavailableState(
      MISSING_CAPITAL_REASON,
      killSwitch,
      input.hardCapRecordedAt
    );
  }
  if (!validDate(input.now)) {
    return unavailableState("thiếu thời điểm hiện tại.", killSwitch, input.hardCapRecordedAt);
  }

  const broken = input.closedTrades.filter(
    (t) => !validDate(t.closedAt) || t.realizedPnlVnd == null || !Number.isFinite(t.realizedPnlVnd)
  );
  if (broken.length > 0) {
    return unavailableState(
      `${broken.length} lệnh đã đóng thiếu thời điểm đóng hoặc lãi lỗ thực hiện (${broken
        .map((t) => t.symbol)
        .join(", ")}).`,
      killSwitch,
      input.hardCapRecordedAt
    );
  }

  // Làm tròn về đồng: các phép so ngưỡng dưới đây là số nguyên, chính xác tại ngưỡng
  // (đỉnh vốn chỉ thành số lẻ khi có nạp/rút sau mốc đầu, xem `applyFlow`).
  const trades = input.closedTrades
    .map((t) => ({ ...t, closedAt: t.closedAt as Date, pnl: Math.round(t.realizedPnlVnd as number) }))
    .sort((a, b) => a.closedAt.getTime() - b.closedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const reviews = input.reviews
    .filter((r) => validDate(r.createdAt))
    .slice()
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  let equity = 0;
  let peak = 0;
  let weekStartMs: number | null = null;
  let weekBase = 0;
  let weekPnl = 0;
  let fi = 0;

  /**
   * Nạp/rút điều chỉnh vốn TỪ thời điểm của nó trở đi và không phải lãi lỗ (ADR
   * 0005, ADR 0006). Đỉnh vốn, vốn đầu tuần và lãi lỗ tuần được nhân cùng hệ số
   * vốn sau / vốn trước, nên drawdown và lỗ tuần tính theo % KHÔNG đổi tại mốc
   * nạp/rút: nạp thêm không xoá được drawdown đã có, rút ra không tạo drawdown.
   * Khoá đã chạm trước mốc đó giữ nguyên vì phát lại không bao giờ quay lại.
   */
  const applyFlow = (f: { atMs: number; amount: number }) => {
    const before = equity;
    const after = equity + f.amount;
    if (!(after > 0)) {
      const when = Number.isFinite(f.atMs) ? ` lúc ${vnDate(new Date(f.atMs))}` : "";
      throw new FlowError(`vốn sau dòng nạp/rút${when} (${vnd(f.amount)}) không dương (${vnd(after)}).`);
    }
    if (before <= 0) {
      peak = after;
    } else {
      const k = after / before;
      peak *= k;
      if (weekStartMs != null && Number.isFinite(f.atMs) && vnWeekStart(new Date(f.atMs)).getTime() === weekStartMs) {
        weekBase *= k;
        weekPnl *= k;
      }
    }
    equity = after;
  };
  const applyFlowsUpTo = (ms: number) => {
    while (fi < flows.length && flows[fi].atMs <= ms) applyFlow(flows[fi++]);
  };
  let countersSince: Date | null = null;
  /** Lệnh đóng sau mốc đếm, theo thứ tự — cho chuỗi thua và cửa sổ 10 lệnh. */
  let counted: { pnl: number; discipline: string | null }[] = [];
  let halt: { lockedAt: Date; triggers: SoftHaltTrigger[] } | null = null;
  let hardCap: { at: Date; drawdownPct: number } | null = null;

  const streakOf = (rows: typeof counted) => {
    let n = 0;
    for (let i = rows.length - 1; i >= 0 && rows[i].pnl < 0; i--) n++;
    return n;
  };
  const violationsOf = (rows: typeof counted) =>
    rows.slice(-T.ruleViolationWindow).filter((r) => r.discipline === "RULE_VIOLATION").length;
  const ddPct = (eq: number, pk: number) => (eq / pk - 1) * 100;

  const tryReview = (r: HaltReviewInput) => {
    if (!halt) return;
    if (r.createdAt.getTime() <= halt.lockedAt.getTime()) return;
    if (!r.cause.trim() || !r.adjustment.trim()) return;
    const lockMs = halt.lockedAt.getTime();
    const sinceLock = trades.filter(
      (t) => t.closedAt.getTime() > lockMs && t.closedAt.getTime() <= r.createdAt.getTime()
    );
    if (sinceLock.some((t) => t.discipline == null)) return;
    halt = null;
    countersSince = r.createdAt;
    counted = [];
  };

  let ri = 0;
  for (const t of trades) {
    // Review ghi trước thời điểm lệnh này đóng thì áp trước nó.
    while (ri < reviews.length && reviews[ri].createdAt.getTime() < t.closedAt.getTime()) {
      tryReview(reviews[ri++]);
    }
    // Nạp/rút có mốc tới (và đúng) lúc lệnh đóng thì áp trước lệnh.
    applyFlowsUpTo(t.closedAt.getTime());

    if (equity <= 0) {
      return unavailableState(
        `lệnh ${t.symbol} đóng lúc ${vnDate(t.closedAt)}, trước mốc nạp vốn đầu tiên trong sổ nạp/rút vốn.`,
        killSwitch,
        input.hardCapRecordedAt
      );
    }

    // Kiểm tra hợp lý: một lệnh lãi/lỗ quá 100% vốn trước nó gần như chắc là sai
    // đơn vị (đồng ghi thành nghìn ₫ hoặc ngược lại). Khoá nhưng KHÔNG coi là trần
    // cứng — trần cứng là vĩnh viễn, không được dựng trên dữ liệu nghi sai.
    if (Math.abs(t.pnl) > equity) {
      return unavailableState(
        `${ANOMALOUS_TRADE_REASON_PREFIX}: lệnh ${t.symbol} đóng lúc ${vnDate(t.closedAt)} có lãi lỗ ${vnd(t.pnl)}, ` +
          `vượt 100% vốn trước lệnh (${vnd(equity)}).`,
        killSwitch,
        input.hardCapRecordedAt
      );
    }
    const ws = vnWeekStart(t.closedAt).getTime();
    if (ws !== weekStartMs) {
      weekStartMs = ws;
      weekBase = equity; // vốn cuối tuần trước = vốn trước lệnh đầu tiên của tuần này
      weekPnl = 0;
    }
    equity += t.pnl;
    weekPnl += t.pnl;
    if (equity > peak) peak = equity;
    counted.push({ pnl: t.pnl, discipline: t.discipline });

    const losing = t.pnl < 0;
    // Trần cứng: equity/peak − 1 ≤ −15%  ⇔  100·equity ≤ (100 − 15)·peak.
    if (losing && !hardCap && 100 * equity <= (100 - T.hardCapDrawdownPct) * peak) {
      hardCap = { at: t.closedAt, drawdownPct: ddPct(equity, peak) };
    }

    if (!halt) {
      const triggers: SoftHaltTrigger[] = [];
      if (losing) {
        if (100 * equity <= (100 - T.softHaltDrawdownPct) * peak) {
          triggers.push({ kind: "DRAWDOWN", drawdownPct: ddPct(equity, peak), equityVnd: equity, peakVnd: peak });
        }
        if (weekBase <= 0) throw new Error("vốn cuối tuần trước không dương");
        if (100 * weekPnl <= -T.weeklyLossPct * weekBase) {
          triggers.push({
            kind: "WEEKLY_LOSS",
            weeklyPct: (weekPnl / weekBase) * 100,
            weekPnlVnd: weekPnl,
            weekBaseVnd: weekBase,
            weekStart: new Date(ws),
          });
        }
      }
      const streak = streakOf(counted);
      if (streak >= T.lossStreak) triggers.push({ kind: "LOSS_STREAK", streak });
      const violations = violationsOf(counted);
      if (violations >= T.ruleViolations) {
        triggers.push({ kind: "RULE_VIOLATIONS", count: violations, window: T.ruleViolationWindow });
      }
      if (triggers.length > 0) halt = { lockedAt: t.closedAt, triggers };
    }
  }
  while (ri < reviews.length) tryReview(reviews[ri++]);
  applyFlowsUpTo(Number.POSITIVE_INFINITY);

  // Số liệu tại `now`: sang tuần mới thì lỗ tuần về 0 trên vốn hiện tại.
  const nowWeek = vnWeekStart(input.now).getTime();
  const curWeekPnl = nowWeek === weekStartMs ? weekPnl : 0;
  const curWeekBase = nowWeek === weekStartMs ? weekBase : equity;
  const metrics: RiskLockMetrics = {
    equityVnd: equity,
    peakVnd: peak,
    drawdownPct: ddPct(equity, peak),
    weekStart: new Date(nowWeek),
    weekPnlVnd: curWeekPnl,
    weekBaseVnd: curWeekBase,
    weeklyPct: curWeekBase > 0 ? (curWeekPnl / curWeekBase) * 100 : 0,
    lossStreak: streakOf(counted),
    ruleViolationsInWindow: violationsOf(counted),
    countersSince,
  };

  const replayedCap: { at: Date; drawdownPct: number } | null = hardCap;
  const hardCapState: RiskLockState["hardCap"] = input.hardCapRecordedAt
    ? { at: input.hardCapRecordedAt, drawdownPct: replayedCap?.drawdownPct ?? null, recorded: true }
    : replayedCap
      ? { at: replayedCap.at, drawdownPct: replayedCap.drawdownPct, recorded: false }
      : null;

  // `halt` được gán cả trong `tryReview`, nên khai báo lại kiểu đầy đủ ở đây.
  const finalHalt: { lockedAt: Date; triggers: SoftHaltTrigger[] } | null = halt;
  const softHalt: RiskLockState["softHalt"] = finalHalt
    ? {
        lockedAt: finalHalt.lockedAt,
        triggers: finalHalt.triggers,
        unlabeledTrades: trades
          .filter((t) => t.closedAt.getTime() > finalHalt.lockedAt.getTime() && t.discipline == null)
          .map((t) => ({ id: t.id, symbol: t.symbol })),
      }
    : null;

  const reasons: string[] = [];
  if (hardCapState) reasons.push(hardCapReason(hardCapState));
  if (killSwitch) reasons.push(killSwitchReason(killSwitch));
  if (softHalt) reasons.push(softHaltReason(softHalt));

  const status: RiskLockStatus = hardCapState
    ? "HARD_CAP"
    : killSwitch
      ? "KILL_SWITCH"
      : softHalt
        ? "SOFT_HALT"
        : "OPEN";

  return {
    status,
    locked: status !== "OPEN",
    reasons,
    hardCap: hardCapState,
    killSwitch,
    softHalt,
    unavailable: null,
    metrics,
  };
}
