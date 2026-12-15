"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { parsePositiveMoney } from "@/lib/trading-account-risk-config";
import { describeLockStateChange, netDepositsOf, planCapitalChange } from "@/lib/risk-locks/capital-ledger";
import { loadRiskLockState } from "@/lib/risk-locks/load-lock-state";

/** Optional whole-percent field (e.g. "0.75" = 0.75%) — blank means "use the system default". */
function optionalPercentField(label: string) {
  return z
    .string()
    .nullish()
    .transform((raw, ctx) => {
      const trimmed = (raw ?? "").trim();
      if (!trimmed) return null;
      const n = Number(trimmed.replace(/,/g, ""));
      if (!Number.isFinite(n) || n <= 0 || n > 100) {
        ctx.addIssue({
          code: "custom",
          message: `${label} phải là phần trăm từ 0 đến 100 (ví dụ: 0.75), hoặc để trống để dùng mặc định.`,
        });
        return z.NEVER;
      }
      return n / 100;
    });
}

const TradingSettingsSchema = z.object({
  accountEquityVnd: z
    .string()
    .transform((raw, ctx) => {
      const parsed = parsePositiveMoney(raw);
      if (parsed == null) {
        ctx.addIssue({
          code: "custom",
          message: "Nhập số tiền VND dương (ví dụ: 500000000).",
        });
        return z.NEVER;
      }
      return parsed;
    }),
  riskPerTradePct: optionalPercentField("Rủi ro mỗi lệnh"),
  maxPositionPct: optionalPercentField("Kích thước vị thế tối đa"),
  liquidityCapPct: optionalPercentField("Trần thanh khoản"),
  capitalChangeMode: z.enum(["FLOW", "CORRECTION"]).catch("FLOW"),
  capitalReason: z.string().max(2000, "Lý do quá dài.").catch(""),
  confirmLockChange: z.string().nullish(),
});

export type TradingSettingsState =
  | {
      errors?: Record<string, string[]>;
      message?: string;
      success?: boolean;
      /**
       * Lần đổi vốn này đổi trạng thái khoá rủi ro: CHƯA ghi gì. Gửi lại cùng giá
       * trị kèm `confirmLockChange=1` để ghi.
       */
      needsConfirmation?: {
        description: string;
        accountEquityVnd: string;
        capitalChangeMode: "FLOW" | "CORRECTION";
      };
    }
  | undefined;

/** Hai lần lưu đồng thời: sổ đã đổi giữa lúc tính và lúc ghi. */
class LedgerMovedError extends Error {}

export async function updateTradingSettings(
  _prevState: TradingSettingsState,
  formData: FormData
): Promise<TradingSettingsState> {
  const session = await getSession();
  if (!session) {
    return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }

  const parsed = TradingSettingsSchema.safeParse({
    accountEquityVnd: formData.get("accountEquityVnd"),
    riskPerTradePct: formData.get("riskPerTradePct"),
    maxPositionPct: formData.get("maxPositionPct"),
    liquidityCapPct: formData.get("liquidityCapPct"),
    capitalChangeMode: formData.get("capitalChangeMode") ?? "FLOW",
    capitalReason: formData.get("capitalReason") ?? "",
    confirmLockChange: formData.get("confirmLockChange"),
  });

  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }

  const values = {
    accountEquityVnd: parsed.data.accountEquityVnd,
    riskPerTradePct: parsed.data.riskPerTradePct,
    maxPositionPct: parsed.data.maxPositionPct,
    liquidityCapPct: parsed.data.liquidityCapPct,
  };
  const userId = session.userId;
  const now = new Date();

  const { prisma } = await import("@/lib/prisma");
  // Vốn nhập ở đây là VỐN NẠP RÒNG. Không ghi đè: phần chênh so với sổ nạp/rút vốn
  // được ghi thành một sự kiện có mốc (#32). `accountEquityVnd` vẫn được cập nhật
  // cho định cỡ vị thế, nhưng khoá rủi ro chỉ đọc sổ.
  const [events, earliestTrade] = await Promise.all([
    prisma.capitalEvent.findMany({
      where: { userId },
      select: {
        id: true,
        kind: true,
        amountVnd: true,
        occurredAt: true,
        reason: true,
        correctsEventId: true,
        createdAt: true,
      },
    }),
    prisma.trade.findFirst({
      where: { userId },
      orderBy: { entryDate: "asc" },
      select: { entryDate: true, createdAt: true },
    }),
  ]);
  const earliestTradeAt = earliestTrade
    ? new Date(Math.min(earliestTrade.entryDate.getTime(), earliestTrade.createdAt.getTime()))
    : null;

  const plan = planCapitalChange({
    events,
    newNetDepositsVnd: parsed.data.accountEquityVnd,
    mode: parsed.data.capitalChangeMode,
    reason: parsed.data.capitalReason,
    now,
    earliestTradeAt,
  });
  if (!plan.ok) return { errors: { [plan.field]: [plan.message] } };
  const capitalEvent = plan.event;

  if (capitalEvent && parsed.data.confirmLockChange !== "1") {
    const [before, after] = await Promise.all([
      loadRiskLockState(userId, { now }),
      loadRiskLockState(userId, { now, extraCapitalEvents: [capitalEvent] }),
    ]);
    const description = describeLockStateChange(before, after);
    if (description) {
      return {
        message: "Chưa lưu: thay đổi vốn này đổi trạng thái khoá rủi ro, cần xác nhận.",
        needsConfirmation: {
          description,
          accountEquityVnd: String(formData.get("accountEquityVnd") ?? ""),
          capitalChangeMode: parsed.data.capitalChangeMode,
        },
      };
    }
  }

  const expectedNet = netDepositsOf(events);
  try {
    await prisma.$transaction(async (tx) => {
      if (capitalEvent) {
        // Kiểm tra lạc quan: sổ phải còn đúng như lúc tính phần chênh.
        const rows = await tx.capitalEvent.findMany({ where: { userId }, select: { amountVnd: true } });
        if (rows.length !== events.length || Math.round(netDepositsOf(rows)) !== Math.round(expectedNet)) throw new LedgerMovedError();
        await tx.capitalEvent.create({ data: { userId, ...capitalEvent } });
      }
      await tx.userTradingSettings.upsert({
        where: { userId },
        update: values,
        create: { userId, ...values },
      });
    });
  } catch (e) {
    if (e instanceof LedgerMovedError) {
      return { message: "Chưa lưu: sổ vốn vừa đổi ở một lần lưu khác; vốn hiện tại hiện ra sau khi tải lại trang." };
    }
    throw e;
  }

  // Vốn, rủi ro mỗi lệnh và trần thanh khoản là ĐẦU VÀO của định cỡ vị thế —
  // F2 và F7 đều tính khối lượng từ chúng, và server action ghi lệnh cũng vậy.
  // Bỏ sót hai màn kia sẽ để chúng hiện khối lượng tính trên tham số cũ trong
  // khi server đã dùng tham số mới: đúng lớp lỗi "màn và server lệch nhau".
  revalidatePath("/dashboard");
  revalidatePath("/settings");
  revalidatePath("/setups");
  revalidatePath("/book");
  revalidatePath("/symbol/[symbol]", "page");


  const message = !capitalEvent
    ? "Đã cập nhật tham số."
    : capitalEvent.kind === "CORRECTION"
      ? "Đã ghi bản sửa nhập nhầm vào sổ vốn, có hiệu lực từ mốc của lần nhập được sửa."
      : capitalEvent.kind === "INITIAL"
        ? "Đã ghi vốn nạp ban đầu vào sổ vốn."
        : `Đã ghi một lần ${capitalEvent.kind === "DEPOSIT" ? "nạp" : "rút"} vốn, có hiệu lực từ bây giờ.`;
  return { success: true, message };
}
