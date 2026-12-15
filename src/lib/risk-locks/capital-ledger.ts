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
 * - chỉ sửa được một sự kiện nạp/rút/ban đầu (không phải một bản sửa) GHI trong
 *   {@link CAPITAL_CORRECTION_WINDOW_MS} vừa qua — bất kỳ sự kiện nào trong cửa sổ,
 *   không chỉ sự kiện gần nhất, để gõ nhầm rồi nhập lại số đúng vẫn sửa được;
 * - bản sửa chỉ được đưa số tiền của sự kiện đó VỀ PHÍA 0: số sau sửa nằm giữa 0
 *   và số gốc (cùng dấu hoặc bằng 0, trị tuyệt đối không lớn hơn). Phần vượt quá là
 *   tiền thật vào/ra, phải ghi thành nạp/rút có mốc bây giờ;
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

/** Một sự kiện còn sửa được như nhập nhầm. */
export type CorrectableCapitalEvent = {
  event: CapitalEventRow;
  /** Số tiền sau mọi bản sửa đã ghi cho nó. */
  effectiveAmountVnd: number;
  /** Hết hạn sửa: lúc ghi + {@link CAPITAL_CORRECTION_WINDOW_MS}. */
  deadline: Date;
};

/**
 * Mọi sự kiện nạp/rút/ban đầu còn sửa được, mới ghi nhất trước. Bản sửa không tự
 * sửa được: sửa tiếp thì vẫn nhắm vào sự kiện gốc (cửa sổ tính từ lúc sự kiện gốc
 * được ghi).
 */
export function correctableCapitalEvents(events: readonly CapitalEventRow[], now: Date): CorrectableCapitalEvent[] {
  return events
    .filter((e) => e.kind !== "CORRECTION")
    .map((event) => ({
      event,
      effectiveAmountVnd:
        event.amountVnd +
        events.filter((c) => c.kind === "CORRECTION" && c.correctsEventId === event.id).reduce((s, c) => s + c.amountVnd, 0),
      deadline: new Date(event.createdAt.getTime() + CAPITAL_CORRECTION_WINDOW_MS),
    }))
    .filter((c) => now.getTime() <= c.deadline.getTime())
    .sort((a, b) => b.event.createdAt.getTime() - a.event.createdAt.getTime());
}

/**
 * Khoảng số tiền mà một bản sửa được đưa sự kiện về: giữa 0 và số gốc.
 */
export function correctionBounds(original: number): { min: number; max: number } {
  return { min: Math.min(0, original), max: Math.max(0, original) };
}

/**
 * Các sự kiện còn sửa được mà một lần đổi vốn `deltaVnd` (đang định ghi thành
 * nạp/rút) sẽ đảo lại ít nhất một phần — dấu hiệu người dùng đang sửa một lần gõ
 * nhầm bằng nạp/rút, cách không gỡ được lỗ đã đo trên con số nhầm.
 */
export function correctablesReversedBy(
  correctables: readonly { effectiveAmountVnd: number }[],
  deltaVnd: number
): number[] {
  const out: number[] = [];
  correctables.forEach((c, i) => {
    if (deltaVnd !== 0 && c.effectiveAmountVnd !== 0 && Math.sign(c.effectiveAmountVnd) !== Math.sign(deltaVnd)) out.push(i);
  });
  return out;
}

function vnd(n: number): string {
  return `${Math.round(n).toLocaleString("vi-VN")} ₫`;
}

export type CapitalChangePlan =
  | { ok: true; event: NewCapitalEvent | null }
  | { ok: false; field: "capitalChangeMode" | "capitalReason" | "accountEquityVnd"; message: string };

const KIND_LABEL: Record<CapitalEventKind, string> = {
  INITIAL: "vốn nạp ban đầu",
  DEPOSIT: "lần nạp",
  WITHDRAWAL: "lần rút",
  CORRECTION: "bản sửa",
};

/**
 * Biến "vốn nạp ròng mới" nhập ở Cài đặt thành sự kiện cần ghi (null = không đổi).
 *
 * - Sổ trống: INITIAL, mốc là lệnh sớm nhất hoặc bây giờ, lấy cái sớm hơn — cùng
 *   quy tắc với backfill của migration, để mọi lệnh đã có được đo trên vốn này.
 * - FLOW: DEPOSIT/WITHDRAWAL bằng phần chênh, mốc là `now`.
 * - CORRECTION: phần chênh, mốc là `occurredAt` của sự kiện được sửa
 *   (`correctsEventId`, mặc định là sự kiện còn sửa được ghi gần nhất). Bị từ chối
 *   nếu số sau sửa của sự kiện đó ra ngoài khoảng giữa 0 và số gốc
 *   ({@link correctionBounds}): phần vượt quá là nạp/rút thật, ghi ở chế độ FLOW.
 *
 * Không kiểm tra phát lại: việc từ chối một sự kiện làm sổ không tính được nằm ở
 * server action (cần lệnh đã đóng).
 */
export function planCapitalChange(p: {
  events: readonly CapitalEventRow[];
  newNetDepositsVnd: number;
  mode: CapitalChangeMode;
  reason: string;
  now: Date;
  earliestTradeAt: Date | null;
  correctsEventId?: string | null;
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
    const correctables = correctableCapitalEvents(p.events, p.now);
    const target = p.correctsEventId
      ? correctables.find((c) => c.event.id === p.correctsEventId)
      : correctables[0];
    if (!target) {
      return {
        ok: false,
        field: "capitalChangeMode",
        message: p.correctsEventId
          ? "Lần nhập vốn được chọn không còn sửa được: chỉ lần nạp/rút ghi trong 24 giờ qua mới sửa được như nhập nhầm. Thay đổi này cần ghi thành nạp hoặc rút từ bây giờ."
          : "Không còn lần nhập vốn nào sửa được: chỉ lần nạp/rút ghi trong 24 giờ qua mới sửa được như nhập nhầm. Thay đổi này cần ghi thành nạp hoặc rút từ bây giờ.",
      };
    }
    if (!reason) {
      return { ok: false, field: "capitalReason", message: "Sửa nhập nhầm cần lý do bằng chữ." };
    }
    const original = target.event.amountVnd;
    const corrected = Math.round(target.effectiveAmountVnd + delta);
    const { min, max } = correctionBounds(original);
    if (corrected < min || corrected > max) {
      const others = current - target.effectiveAmountVnd;
      const lo = Math.round(others + min);
      const hi = Math.round(others + max);
      return {
        ok: false,
        field: "accountEquityVnd",
        message:
          `Bản sửa nhập nhầm chỉ được đưa ${KIND_LABEL[target.event.kind]} ${vnd(original)} về phía 0 (từ 0 đến ${vnd(original)}), ` +
          `nên vốn nạp ròng sau bản sửa phải trong khoảng ${vnd(lo)} – ${vnd(hi)}. ` +
          `Phần vượt quá là tiền thật vào/ra: sửa tới giới hạn đó, rồi ghi phần còn lại thành một lần nạp hoặc rút từ bây giờ.`,
      };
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
 * Các mốc trần cứng mà bản sửa `correction` (vừa ghi) làm mất cơ sở — tức chưa mất
 * cơ sở trước nó, và mất sau nó. Dùng để ghi dấu vết kiểm toán HARD_CAP_VOIDED.
 */
export function hardCapRecordsVoidedBy<R extends { createdAt: Date; reachedAt: Date }>(
  records: readonly R[],
  ledgerBefore: readonly CapitalEventRow[],
  correction: CapitalEventRow
): R[] {
  const after = [...ledgerBefore, correction];
  return records.filter((r) => !isHardCapRecordVoided(r, ledgerBefore) && isHardCapRecordVoided(r, after));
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
