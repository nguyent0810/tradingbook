import Link from "next/link";
import { getSession } from "@/lib/session";
import { loadRiskLockState } from "@/lib/risk-locks/load-lock-state";
import type { RiskLockStatus } from "@/lib/risk-locks/compute-lock-state";

/** Cùng bộ nhãn ngắn với chip trong panel Khoá rủi ro của Sổ lệnh. */
const SHORT_LABEL: Record<RiskLockStatus, string> = {
  OPEN: "Mở",
  SOFT_HALT: "Tạm dừng",
  HARD_CAP: "Đã khoá",
  KILL_SWITCH: "Đã khoá",
  UNAVAILABLE: "Không xác định",
};

const TONE: Record<RiskLockStatus, "open" | "halt" | "locked"> = {
  OPEN: "open",
  SOFT_HALT: "halt",
  HARD_CAP: "locked",
  KILL_SWITCH: "locked",
  UNAVAILABLE: "halt",
};

export function RiskLockChipView({ status }: { status: RiskLockStatus }) {
  return (
    <Link href="/book" className={`lt-lockchip lt-lockchip--${TONE[status]}`}>
      <span className="lt-lockchip__dot" aria-hidden="true" />
      <span className="lt-lockchip__k">Khoá rủi ro:</span> {SHORT_LABEL[status]}
    </Link>
  );
}

/**
 * Trạng thái khoá rủi ro ở thanh trên của mọi màn, bấm vào mở Sổ lệnh.
 * Đọc lỗi thì không vẽ gì: panel trong Sổ lệnh vẫn là nơi báo lỗi đầy đủ.
 */
export async function RiskLockChip() {
  const session = await getSession();
  if (!session) return null;
  let status: RiskLockStatus;
  try {
    status = (await loadRiskLockState(session.userId)).status;
  } catch (e) {
    console.error("[shell] risk lock chip failed:", e);
    return null;
  }
  return <RiskLockChipView status={status} />;
}
