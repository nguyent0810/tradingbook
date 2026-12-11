/**
 * Ngưỡng khoá rủi ro của tài khoản học phí — chốt ở ADR 0005, không chỉnh sau khi
 * đã nhìn kết quả. Phần trăm viết dạng số nguyên phần trăm để so sánh bằng phép
 * nhân số nguyên (xem `compute-lock-state.ts`), tránh sai số dấu phẩy động đúng
 * tại ngưỡng.
 */
export const RISK_LOCK_THRESHOLDS = {
  /** Soft halt: drawdown từ đỉnh vốn ≤ −8%. */
  softHaltDrawdownPct: 8,
  /** Hard cap: drawdown từ đỉnh vốn ≤ −15% — đóng tài khoản học phí. */
  hardCapDrawdownPct: 15,
  /** Soft halt: lỗ tuần (thứ Hai–Chủ nhật, giờ VN) ≤ −3% vốn cuối tuần trước. */
  weeklyLossPct: 3,
  /** Soft halt: số lệnh thua liên tiếp. */
  lossStreak: 5,
  /** Soft halt: số lệnh `RULE_VIOLATION`… */
  ruleViolations: 2,
  /** …trong bấy nhiêu lệnh đóng gần nhất. */
  ruleViolationWindow: 10,
} as const;

/** Asia/Ho_Chi_Minh là UTC+7 quanh năm (không có giờ mùa hè). */
export const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
