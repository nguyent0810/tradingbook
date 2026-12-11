"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { loadRiskLockState } from "@/lib/risk-locks/load-lock-state";
import { toRiskLockView, type RiskLockView } from "@/lib/risk-locks/view";

/**
 * Khoá rủi ro của tài khoản học phí (#29, ADR 0005): đọc trạng thái, bật/mở kill
 * switch, ghi review, và gán nhãn Tuân thủ còn thiếu cho lệnh đã đóng (điều kiện
 * để review mở được soft halt). Mọi bản ghi ở đây là append-only.
 */

export type RiskLockActionState =
  | { errors?: Record<string, string[]>; message?: string; success?: boolean }
  | undefined;

const SESSION_EXPIRED = "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại.";

function revalidateTradeScreens() {
  revalidatePath("/book");
  revalidatePath("/setups");
  revalidatePath("/symbol/[symbol]", "page");
}

/** Trạng thái khoá hiện tại của người dùng đang đăng nhập (chỉ đọc). */
export async function getRiskLockStatus(): Promise<RiskLockView | null> {
  const session = await getSession();
  if (!session) return null;
  return toRiskLockView(await loadRiskLockState(session.userId));
}

const ReasonSchema = z.string().trim().max(2000, "Lý do quá dài.");

/** Kill switch: khoá thủ công bất cứ lúc nào. Lý do tuỳ chọn, vẫn được ghi. */
export async function engageKillSwitch(
  _prev: RiskLockActionState,
  formData: FormData
): Promise<RiskLockActionState> {
  const session = await getSession();
  if (!session) return { message: SESSION_EXPIRED };
  const parsed = ReasonSchema.safeParse(formData.get("reason") ?? "");
  if (!parsed.success) return { errors: { reason: parsed.error.issues.map((i) => i.message) } };

  const state = await loadRiskLockState(session.userId);
  if (state.killSwitch) return { message: "Kill switch đã đang bật." };

  await prisma.riskLockEvent.create({
    data: { userId: session.userId, kind: "KILL_SWITCH_ENGAGED", reason: parsed.data || null },
  });
  revalidateTradeScreens();
  return { success: true, message: "Kill switch đã bật: tạo lệnh tiền thật mới đang khoá." };
}

/** Mở lại kill switch: chỉ bằng một lý do bằng chữ (không rỗng); lần mở được ghi lại. */
export async function releaseKillSwitch(
  _prev: RiskLockActionState,
  formData: FormData
): Promise<RiskLockActionState> {
  const session = await getSession();
  if (!session) return { message: SESSION_EXPIRED };
  const parsed = ReasonSchema.min(1, "Mở lại kill switch cần một lý do bằng chữ.").safeParse(
    formData.get("reason") ?? ""
  );
  if (!parsed.success) return { errors: { reason: parsed.error.issues.map((i) => i.message) } };

  const state = await loadRiskLockState(session.userId);
  if (!state.killSwitch) return { message: "Kill switch không đang bật." };

  await prisma.riskLockEvent.create({
    data: { userId: session.userId, kind: "KILL_SWITCH_RELEASED", reason: parsed.data },
  });
  revalidateTradeScreens();
  const still = state.hardCap || state.softHalt || state.unavailable;
  return {
    success: true,
    message: still
      ? "Kill switch đã mở; tạo lệnh vẫn khoá vì một khoá khác đang hiệu lực."
      : "Kill switch đã mở.",
  };
}

const ReviewSchema = z.object({
  cause: z.string().trim().min(1, "Review cần nguyên nhân bằng chữ.").max(4000, "Quá dài."),
  adjustment: z.string().trim().min(1, "Review cần điều chỉnh bằng chữ.").max(4000, "Quá dài."),
});

/**
 * Ghi review cho soft halt. Chỉ nhận khi đang có soft halt, không có trần cứng,
 * và mọi lệnh đóng từ lần khoá đã có nhãn Tuân thủ — đúng điều kiện ADR 0005.
 */
export async function recordHaltReview(
  _prev: RiskLockActionState,
  formData: FormData
): Promise<RiskLockActionState> {
  const session = await getSession();
  if (!session) return { message: SESSION_EXPIRED };
  const parsed = ReviewSchema.safeParse({
    cause: formData.get("cause") ?? "",
    adjustment: formData.get("adjustment") ?? "",
  });
  if (!parsed.success) return { errors: parsed.error.flatten().fieldErrors };

  const state = await loadRiskLockState(session.userId);
  if (state.hardCap) {
    return { message: "Trần lỗ cứng đã chạm: review không mở lại được tài khoản học phí (ADR 0002, ADR 0005)." };
  }
  if (!state.softHalt) return { message: "Không có soft halt đang hiệu lực để review." };
  if (state.softHalt.unlabeledTrades.length > 0) {
    return {
      message: `Review chưa ghi được: còn lệnh đóng sau lần khoá chưa có nhãn Tuân thủ (${state.softHalt.unlabeledTrades
        .map((t) => t.symbol)
        .join(", ")}).`,
    };
  }

  await prisma.haltReview.create({
    data: {
      userId: session.userId,
      cause: parsed.data.cause,
      adjustment: parsed.data.adjustment,
      lockedAt: state.softHalt.lockedAt,
    },
  });
  revalidateTradeScreens();
  const after = await loadRiskLockState(session.userId);
  return {
    success: true,
    message: after.softHalt
      ? "Đã ghi review, nhưng soft halt vẫn hiệu lực."
      : after.locked
        ? "Đã ghi review; soft halt đã mở, tạo lệnh vẫn khoá vì một khoá khác đang hiệu lực."
        : "Đã ghi review; soft halt đã mở.",
  };
}

const LabelSchema = z.object({
  tradeId: z.string().min(1, "Thiếu lệnh."),
  exitDiscipline: z.enum(["FOLLOWED_PLAN", "EARLY_EXIT_RULE_BASED", "EMOTIONAL_EXIT", "RULE_VIOLATION"], {
    message: "Chọn một nhãn Tuân thủ.",
  }),
});

/**
 * Gán nhãn Tuân thủ cho một lệnh đã đóng CHƯA có nhãn. Không bao giờ ghi đè nhãn
 * đã có; lệnh từng bị hạ stop luôn là `RULE_VIOLATION` (#22).
 */
export async function labelClosedTradeDiscipline(
  _prev: RiskLockActionState,
  formData: FormData
): Promise<RiskLockActionState> {
  const session = await getSession();
  if (!session) return { message: SESSION_EXPIRED };
  const parsed = LabelSchema.safeParse({
    tradeId: formData.get("tradeId"),
    exitDiscipline: formData.get("exitDiscipline"),
  });
  if (!parsed.success) return { errors: parsed.error.flatten().fieldErrors };

  const trade = await prisma.trade.findFirst({
    where: { id: parsed.data.tradeId, userId: session.userId },
    select: { id: true, symbol: true, status: true, exitDiscipline: true, stopLoosenedAt: true },
  });
  if (!trade) return { message: "Không tìm thấy lệnh." };
  if (trade.status !== "CLOSED") return { message: "Chỉ gán nhãn Tuân thủ cho lệnh đã đóng." };
  if (trade.exitDiscipline != null) return { message: "Lệnh này đã có nhãn Tuân thủ; nhãn không bị ghi đè." };

  const label = trade.stopLoosenedAt ? "RULE_VIOLATION" : parsed.data.exitDiscipline;
  // Điều kiện `exitDiscipline: null` trong WHERE: hai lần gửi đồng thời không ghi đè nhau.
  const updated = await prisma.trade.updateMany({
    where: { id: trade.id, exitDiscipline: null },
    data: { exitDiscipline: label },
  });
  if (updated.count === 0) return { message: "Lệnh này đã có nhãn Tuân thủ; nhãn không bị ghi đè." };
  revalidateTradeScreens();
  return { success: true, message: `Đã gán nhãn Tuân thủ cho ${trade.symbol}.` };
}
