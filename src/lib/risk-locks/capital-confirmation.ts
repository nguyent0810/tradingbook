/**
 * Dấu của một lần xác nhận đổi vốn: người dùng xác nhận MỘT thay đổi cụ thể, không
 * phải "đã đồng ý" nói chung.
 *
 * Trước đây form gửi `confirmLockChange=1` và server ghi bất kỳ thay đổi nào đi kèm.
 * Màn hình đang hỏi về một bản sửa nhập nhầm mà form gửi một lần rút, thì lần rút đó
 * được ghi vào sổ append-only. Giờ server đưa ra dấu của đúng điều nó đang hỏi, form gửi
 * trả lại, và server chỉ ghi khi dấu khớp với kế hoạch tính lại lúc đó.
 *
 * Đây không phải bí mật và không chống giả mạo: người dùng chỉ đổi được vốn của mình.
 */
import { createHash } from "node:crypto";
import type { RiskLockState } from "@/lib/risk-locks/compute-lock-state";

type PlannedEvent = { kind: string; amountVnd: number; correctsEventId: string | null };

/** Những gì của trạng thái khoá mà `describeLockStateChange` coi là "đổi". */
function lockFacts(state: RiskLockState) {
  return [state.status, state.softHalt?.lockedAt.getTime() ?? null, state.hardCap != null, state.unavailable];
}

export function capitalConfirmationToken(change: {
  newNetDepositsVnd: number;
  mode: "FLOW" | "CORRECTION";
  event: PlannedEvent;
  before: RiskLockState;
  after: RiskLockState;
}): string {
  const { event } = change;
  const facts = [
    change.newNetDepositsVnd,
    change.mode,
    event.kind,
    event.amountVnd,
    event.correctsEventId,
    lockFacts(change.before),
    lockFacts(change.after),
  ];
  return `v1:${createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 32)}`;
}

/** Điều sẽ được ghi, bằng lời. */
export function describePlannedEvent(event: PlannedEvent): string {
  const amount = `${Math.abs(Math.round(event.amountVnd)).toLocaleString("vi-VN")} ₫`;
  switch (event.kind) {
    case "CORRECTION":
      return `Sẽ ghi một bản sửa nhập nhầm, ${event.amountVnd < 0 ? "giảm" : "tăng"} ${amount}.`;
    case "INITIAL":
      return `Sẽ ghi vốn nạp ban đầu ${amount}.`;
    default:
      return `Sẽ ghi một lần ${event.amountVnd < 0 ? "rút" : "nạp"} vốn ${amount}.`;
  }
}
