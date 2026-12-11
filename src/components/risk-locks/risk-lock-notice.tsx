"use client";

import { useEffect, useState } from "react";
import { getRiskLockStatus } from "@/app/actions/risk-locks";
import type { RiskLockView } from "@/lib/risk-locks/view";

/**
 * Dòng trạng thái khoá rủi ro trong phiếu ghi lệnh (ADR 0005). Chỉ hiện khi đang
 * khoá; server vẫn tự kiểm khi ghi, dòng này chỉ cho biết trước lý do.
 */
export function RiskLockNotice() {
  const [view, setView] = useState<RiskLockView | null>(null);

  useEffect(() => {
    let cancelled = false;
    getRiskLockStatus()
      .then((v) => {
        if (!cancelled) setView(v);
      })
      .catch(() => {
        // Đọc trạng thái lỗi: server vẫn chặn khi ghi; ở đây chỉ báo không đọc được.
        if (!cancelled) {
          setView({
            status: "UNAVAILABLE",
            locked: true,
            label: "Không đọc được trạng thái khoá rủi ro",
            reasons: ["Server kiểm lại khoá khi ghi lệnh."],
            killSwitchActive: false,
            hardCap: false,
            softHalt: null,
            summary: null,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!view || !view.locked) return null;
  return (
    <div
      className="tm-note"
      role="alert"
      data-testid="risk-lock-notice"
      style={{ margin: "9px 11px", display: "block", color: "var(--tm-down)" }}
    >
      <strong>{view.label}.</strong> {view.reasons.join(" ")} Chi tiết ở màn Sổ lệnh.
    </div>
  );
}
