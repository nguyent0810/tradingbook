import type { RiskLockState, RiskLockStatus } from "./compute-lock-state";
import { RISK_LOCK_THRESHOLDS as T } from "./thresholds";

/** Trạng thái khoá ở dạng tuần tự hoá được, cho màn Sổ lệnh và các phiếu ghi lệnh. */
export type RiskLockView = {
  status: RiskLockStatus;
  locked: boolean;
  /** Nhãn ngắn của trạng thái, lời văn mô tả. */
  label: string;
  reasons: string[];
  killSwitchActive: boolean;
  hardCap: boolean;
  /** Có soft halt đang hiệu lực — review mở được nó khi đủ điều kiện. */
  softHalt: { lockedAt: string; unlabeledTrades: { id: string; symbol: string }[] } | null;
  /** Một dòng số liệu hiện tại; null khi không tính được. */
  summary: string | null;
  /** Cùng số liệu với `summary`, tách thành từng ô so với ngưỡng; thiếu/rỗng khi không tính được. */
  tiles?: RiskLockTile[];
};

/** Một số liệu khoá so với ngưỡng soft halt của nó (ADR 0005). */
export type RiskLockTile = {
  key: string;
  value: string;
  /** Ngưỡng, viết thành chữ. */
  limit: string;
  /** Phần đã dùng của ngưỡng, 0–1 (1 = đã chạm). */
  used: number;
};

const LABEL: Record<RiskLockStatus, string> = {
  OPEN: "Tạo lệnh tiền thật đang mở",
  SOFT_HALT: "Ngưỡng dừng mềm: tạo lệnh mới đang khoá",
  HARD_CAP: "Trần lỗ cứng: tài khoản học phí đã đóng",
  KILL_SWITCH: "Kill switch đang bật: tạo lệnh mới đang khoá",
  UNAVAILABLE: "Không tính được trạng thái khoá: tạo lệnh mới đang khoá",
};

function pct(n: number): string {
  return n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

function used(amount: number, limit: number): number {
  if (!Number.isFinite(amount) || limit <= 0) return 0;
  return Math.min(1, Math.max(0, amount / limit));
}

export function toRiskLockTiles(m: NonNullable<RiskLockState["metrics"]>): RiskLockTile[] {
  return [
    {
      key: "Drawdown từ đỉnh vốn",
      value: `${pct(m.drawdownPct)}%`,
      limit: `ngưỡng −${T.softHaltDrawdownPct}% · trần −${T.hardCapDrawdownPct}%`,
      used: used(-m.drawdownPct, T.softHaltDrawdownPct),
    },
    {
      key: "Lãi/lỗ tuần",
      value: `${pct(m.weeklyPct)}%`,
      limit: `ngưỡng −${T.weeklyLossPct}%`,
      used: used(-m.weeklyPct, T.weeklyLossPct),
    },
    {
      key: "Chuỗi thua",
      value: `${m.lossStreak}/${T.lossStreak}`,
      limit: `ngưỡng ${T.lossStreak} lệnh liên tiếp`,
      used: used(m.lossStreak, T.lossStreak),
    },
    {
      key: "Vi phạm quy tắc",
      value: `${m.ruleViolationsInWindow}/${T.ruleViolations}`,
      limit: `trong ${T.ruleViolationWindow} lệnh gần nhất`,
      used: used(m.ruleViolationsInWindow, T.ruleViolations),
    },
  ];
}

export function toRiskLockView(state: RiskLockState): RiskLockView {
  const m = state.metrics;
  return {
    status: state.status,
    locked: state.locked,
    label: LABEL[state.status],
    reasons: state.reasons,
    killSwitchActive: state.killSwitch != null,
    hardCap: state.hardCap != null,
    softHalt: state.softHalt
      ? { lockedAt: state.softHalt.lockedAt.toISOString(), unlabeledTrades: state.softHalt.unlabeledTrades }
      : null,
    summary: m
      ? `Drawdown từ đỉnh vốn ${pct(m.drawdownPct)}% (ngưỡng −${T.softHaltDrawdownPct}%, trần −${T.hardCapDrawdownPct}%) · ` +
        `lãi/lỗ tuần ${pct(m.weeklyPct)}% (ngưỡng −${T.weeklyLossPct}%) · chuỗi thua ${m.lossStreak}/${T.lossStreak} · ` +
        `vi phạm trong ${T.ruleViolationWindow} lệnh gần nhất ${m.ruleViolationsInWindow}/${T.ruleViolations}`
      : null,
    tiles: m ? toRiskLockTiles(m) : [],
  };
}
