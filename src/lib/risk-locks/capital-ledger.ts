import type { RiskLockState } from "./compute-lock-state";
import { toRiskLockView } from "./view";

/**
 * Sổ nạp/rút vốn của tài khoản học phí (#32, ADR 0006) — phần THUẦN: quyết định
 * một lần đổi vốn trong Cài đặt thành sự kiện gì, bản sửa nhập nhầm nào hợp lệ,
 * và một mốc trần cứng đã ghi có bị bản sửa làm mất cơ sở không.
 *
 * Sổ là append-only. Đổi vốn ghi PHẦN CHÊNH dưới dạng nạp/rút có mốc là lúc lưu,
 * nên vốn chỉ đổi từ đó trở đi. Gõ nhầm thì không sửa bằng một lần nạp/rút ngược
 * (lần đó cũng chỉ có hiệu lực từ lúc lưu, nên mọi lệnh đóng ở giữa vẫn bị đo trên
 * con số sai) mà bằng một CORRECTION: số chênh mang đúng `occurredAt` của sự kiện
 * bị sửa, nên khi phát lại hai dòng cộng gộp tại cùng một mốc và triệt tiêu như
 * thể số sai chưa từng có. Để bản sửa không thành cửa sau gỡ khoá thật:
 * - chỉ sửa được sự kiện nạp/rút GẦN NHẤT (không phải một bản sửa);
 * - chỉ trong {@link CAPITAL_CORRECTION_WINDOW_MS} kể từ lúc sự kiện đó được ghi;
 * - bắt buộc có lý do bằng chữ; bản sửa nằm trong sổ, không xoá được.
 */

export const CAPITAL_CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000;

export type CapitalEventKind = "INITIAL" | "DEPOSIT" | "WITHDRAWAL" | "CORRECTION";

export type CapitalEventRow = {
  id: string;
  kind: CapitalEventKind;
  amountVnd: number;
  occurredAt: Date;
  reason: string;
  correctsEventId: string | null;
  createdAt: Date;
};

export type NewCapitalEvent = {
  kind: CapitalEventKind;
  amountVnd: number;
  occurredAt: Date;
  reason: string;
  correctsEventId: string | null;
};

export type CapitalChangeMode = "FLOW" | "CORRECTION";

/** Vốn nạp ròng theo sổ = tổng mọi dòng (kể cả bản sửa). */
export function netDepositsOf(events: readonly Pick<CapitalEventRow, "amountVnd">[]): number {
  return events.reduce((sum, e) => sum + e.amountVnd, 0);
}

/**
 * Sự kiện nạp/rút gần nhất còn sửa được, hoặc null. Bản sửa không tự sửa được:
 * sửa tiếp thì vẫn nhắm vào sự kiện gốc (cửa sổ tính từ lúc sự kiện gốc được ghi).
 */
export function correctableCapitalEvent(
  events: readonly CapitalEventRow[],
  now: Date
): { event: CapitalEventRow; deadline: Date } | null {
  const latest = events
    .filter((e) => e.kind !== "CORRECTION")
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (!latest) return null;
  const deadline = new Date(latest.createdAt.getTime() + CAPITAL_CORRECTION_WINDOW_MS);
  if (now.getTime() > deadline.getTime()) return null;
  return { event: latest, deadline };
}

function vnd(n: number): string {
  return `${Math.round(n).toLocaleString("vi-VN")} ₫`;
}

export type CapitalChangePlan =
  | { ok: true; event: NewCapitalEvent | null }
  | { ok: false; field: "capitalChangeMode" | "capitalReason"; message: string };

/**
 * Biến "vốn nạp ròng mới" nhập ở Cài đặt thành sự kiện cần ghi (null = không đổi).
 *
 * - Sổ trống: INITIAL, mốc là lệnh sớm nhất hoặc bây giờ, lấy cái sớm hơn — cùng
 *   quy tắc với backfill của migration, để mọi lệnh đã có được đo trên vốn này.
 * - FLOW: DEPOSIT/WITHDRAWAL bằng phần chênh, mốc là `now`.
 * - CORRECTION: phần chênh, mốc là `occurredAt` của sự kiện được sửa.
 */
export function planCapitalChange(p: {
  events: readonly CapitalEventRow[];
  newNetDepositsVnd: number;
  mode: CapitalChangeMode;
  reason: string;
  now: Date;
  earliestTradeAt: Date | null;
}): CapitalChangePlan {
  const reason = p.reason.trim();
  const current = netDepositsOf(p.events);
  const delta = Math.round(p.newNetDepositsVnd - current);

  if (p.events.length === 0) {
    if (p.mode === "CORRECTION") {
      return { ok: false, field: "capitalChangeMode", message: "Sổ vốn chưa có lần nhập nào để sửa." };
    }
    const at =
      p.earliestTradeAt && p.earliestTradeAt.getTime() < p.now.getTime() ? p.earliestTradeAt : p.now;
    return {
      ok: true,
      event: {
        kind: "INITIAL",
        amountVnd: Math.round(p.newNetDepositsVnd),
        occurredAt: at,
        reason: reason || `Vốn nạp ban đầu ${vnd(p.newNetDepositsVnd)}, nhập trong Cài đặt.`,
        correctsEventId: null,
      },
    };
  }

  if (delta === 0) return { ok: true, event: null };

  if (p.mode === "CORRECTION") {
    const target = correctableCapitalEvent(p.events, p.now);
    if (!target) {
      return {
        ok: false,
        field: "capitalChangeMode",
        message:
          "Không còn lần nhập vốn nào sửa được: chỉ lần nhập gần nhất, trong 24 giờ kể từ lúc ghi, mới được sửa như nhập nhầm. Thay đổi này cần ghi thành nạp hoặc rút từ bây giờ.",
      };
    }
    if (!reason) {
      return { ok: false, field: "capitalReason", message: "Sửa nhập nhầm cần lý do bằng chữ." };
    }
    return {
      ok: true,
      event: {
        kind: "CORRECTION",
        amountVnd: delta,
        occurredAt: target.event.occurredAt,
        reason,
        correctsEventId: target.event.id,
      },
    };
  }

  return {
    ok: true,
    event: {
      kind: delta > 0 ? "DEPOSIT" : "WITHDRAWAL",
      amountVnd: delta,
      occurredAt: p.now,
      reason:
        reason ||
        `${delta > 0 ? "Nạp" : "Rút"} ${vnd(Math.abs(delta))} trong Cài đặt: vốn nạp ròng ${vnd(current)} → ${vnd(p.newNetDepositsVnd)}.`,
      correctsEventId: null,
    },
  };
}

/**
 * Mốc trần cứng đã ghi mất cơ sở khi một bản sửa nhập nhầm, ghi SAU mốc đó, sửa
 * một sự kiện có hiệu lực tại hoặc trước lúc chạm trần: con số vốn mà trần cứng
 * được đo trên đó đã được khai là nhập nhầm. Khi đó phát lại quyết định lại — nếu
 * vẫn chạm thì trần cứng được ghi lại ở thao tác kế tiếp. Bản sửa sự kiện sau mốc
 * chạm trần không thể đổi kết quả nên không làm mất cơ sở.
 */
export function isHardCapRecordVoided(
  record: { createdAt: Date; reachedAt: Date },
  events: readonly CapitalEventRow[]
): boolean {
  const byId = new Map(events.map((e) => [e.id, e]));
  return events.some((c) => {
    if (c.kind !== "CORRECTION" || !c.correctsEventId) return false;
    if (c.createdAt.getTime() <= record.createdAt.getTime()) return false;
    const target = byId.get(c.correctsEventId);
    return target != null && target.occurredAt.getTime() <= record.reachedAt.getTime();
  });
}

/**
 * Mô tả thay đổi trạng thái khoá do một lần đổi vốn gây ra, hoặc null khi không đổi.
 * "Đổi" = khác trạng thái, khác mốc soft halt, hoặc có/mất trần cứng.
 */
export function describeLockStateChange(before: RiskLockState, after: RiskLockState): string | null {
  const same =
    before.status === after.status &&
    (before.softHalt?.lockedAt.getTime() ?? null) === (after.softHalt?.lockedAt.getTime() ?? null) &&
    (before.hardCap != null) === (after.hardCap != null) &&
    before.unavailable === after.unavailable;
  if (same) return null;
  const b = toRiskLockView(before);
  const a = toRiskLockView(after);
  const detail = after.reasons.length > 0 ? ` ${after.reasons.join(" ")}` : "";
  return `Thay đổi vốn này đổi trạng thái khoá rủi ro: hiện tại là “${b.label}”, sau khi lưu sẽ là “${a.label}”.${detail}`;
}
