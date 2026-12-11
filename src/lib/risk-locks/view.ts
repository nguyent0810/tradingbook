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
  };
}
