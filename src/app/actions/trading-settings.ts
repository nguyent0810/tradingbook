"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { parsePositiveMoney } from "@/lib/trading-account-risk-config";
import {
  describeLockStateChange,
  hardCapRecordsVoidedBy,
  planCapitalChange,
  type CapitalEventRow,
} from "@/lib/risk-locks/capital-ledger";
import { capitalConfirmationToken, describePlannedEvent } from "@/lib/risk-locks/capital-confirmation";
import { loadRiskLockState, reachedAtOf } from "@/lib/risk-locks/load-lock-state";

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
  capitalCorrectsEventId: z.string().trim().max(200).nullish().catch(null),
  confirmLockChange: z.string().nullish(),
});

export type TradingSettingsState =
  | {
      errors?: Record<string, string[]>;
      message?: string;
      success?: boolean;
      /**
       * Lần đổi vốn này cần xác nhận: CHƯA ghi gì. Gửi lại cùng giá trị kèm
       * `confirmLockChange=<token>` để ghi. Dấu không khớp với thay đổi tính lại
       * lúc đó (giá trị khác, kiểu khác, trạng thái khoá đã đổi, hay form cũ gửi
       * `1`) thì hỏi lại với dấu mới, không ghi.
       */
      needsConfirmation?: {
        description: string;
        token: string;
        accountEquityVnd: string;
        capitalChangeMode: "FLOW" | "CORRECTION";
        capitalCorrectsEventId: string | null;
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
    capitalCorrectsEventId: formData.get("capitalCorrectsEventId"),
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
    correctsEventId: parsed.data.capitalChangeMode === "CORRECTION" ? parsed.data.capitalCorrectsEventId || null : null,
  });
  if (!plan.ok) return { errors: { [plan.field]: [plan.message] } };
  const capitalEvent = plan.event;

  if (capitalEvent) {
    const [before, after] = await Promise.all([
      loadRiskLockState(userId, { now }),
      loadRiskLockState(userId, { now, extraCapitalEvents: [capitalEvent] }),
    ]);
    // Một sự kiện làm sổ không phát lại được (vốn ≤ 0 tại một mốc, lệnh đóng trước
    // mốc nạp đầu tiên, lệnh lỗ vượt vốn) sẽ để khoá ở "không tính được" mãi mãi,
    // vì sổ append-only. Từ chối thẳng, không cho xác nhận. Sổ ĐANG hỏng thì không
    // chặn ở đây, để một lần đổi vốn còn sửa được nó.
    if (after.unavailable != null && before.unavailable == null) {
      const equityNow = before.metrics?.equityVnd;
      return {
        errors: {
          accountEquityVnd: [
            `Không lưu được: sau thay đổi này sổ vốn không tính được (${after.unavailable}) — khoá rủi ro sẽ đứng ở “không tính được” vĩnh viễn. ` +
              (equityNow != null
                ? `Vốn hiện có theo sổ (vốn nạp ròng cộng lãi lỗ đã thực hiện) là ${Math.round(equityNow).toLocaleString("vi-VN")} ₫; lần rút không được bằng hoặc vượt con số đó. `
                : "") +
              "Kiểm tra lại số vừa nhập.",
          ],
        },
      };
    }
    const lockChange = describeLockStateChange(before, after);
    const token = capitalConfirmationToken({
      newNetDepositsVnd: parsed.data.accountEquityVnd,
      mode: parsed.data.capitalChangeMode,
      event: capitalEvent,
      before,
      after,
    });
    const confirmed = parsed.data.confirmLockChange || null;
    // Đã xác nhận một điều KHÁC với điều sắp ghi: hỏi lại, kể cả khi thay đổi này
    // tự nó không cần xác nhận. Người dùng tưởng đang lưu việc khác.
    const mismatch = confirmed != null && confirmed !== token;
    if (mismatch || (confirmed == null && lockChange)) {
      return {
        message: mismatch
          ? "Chưa lưu: điều vừa xác nhận không khớp với thay đổi sắp ghi, cần xác nhận lại."
          : "Chưa lưu: thay đổi vốn này đổi trạng thái khoá rủi ro, cần xác nhận.",
        needsConfirmation: {
          description: mismatch
            ? `Điều vừa xác nhận không khớp với thay đổi sắp ghi. ${describePlannedEvent(capitalEvent)} ${lockChange ?? "Trạng thái khoá rủi ro không đổi."}`
            : lockChange!,
          token,
          accountEquityVnd: String(formData.get("accountEquityVnd") ?? ""),
          capitalChangeMode: parsed.data.capitalChangeMode,
          capitalCorrectsEventId: capitalEvent.correctsEventId,
        },
      };
    }
  }

  const expectedIds = events.map((e) => e.id).sort().join(",");
  try {
    await prisma.$transaction(async (tx) => {
      if (capitalEvent) {
        // Khoá theo người dùng cho tới hết giao dịch: hai lần lưu đồng thời ở READ
        // COMMITTED đều có thể đọc sổ cũ rồi cùng ghi. Với khoá này, lần sau chờ lần
        // trước commit rồi mới đọc lại sổ, và thấy nó đã đổi.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
        const rows: CapitalEventRow[] = await tx.capitalEvent.findMany({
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
        });
        if (rows.map((r) => r.id).sort().join(",") !== expectedIds) throw new LedgerMovedError();
        const created: CapitalEventRow = await tx.capitalEvent.create({ data: { userId, ...capitalEvent } });

        // Bản sửa làm mất cơ sở một mốc trần cứng đã ghi: để lại dấu vết kiểm toán.
        if (created.kind === "CORRECTION") {
          const records = (
            await tx.riskLockEvent.findMany({
              where: { userId, kind: "HARD_CAP_REACHED" },
              select: { id: true, createdAt: true, detail: true },
            })
          ).map((r) => ({ id: r.id, createdAt: r.createdAt, reachedAt: reachedAtOf(r) }));
          for (const r of hardCapRecordsVoidedBy(records, rows, created)) {
            await tx.riskLockEvent.create({
              data: {
                userId,
                kind: "HARD_CAP_VOIDED",
                reason:
                  `Mốc trần cứng ${r.id} (chạm lúc ${r.reachedAt.toISOString()}) mất cơ sở: bản sửa nhập nhầm ${created.id} ` +
                  `sửa lần nhập vốn ${created.correctsEventId} có hiệu lực trước lúc chạm trần. Lý do sửa: ${created.reason}`,
                detail: {
                  hardCapEventId: r.id,
                  reachedAt: r.reachedAt.toISOString(),
                  correctionId: created.id,
                  correctsEventId: created.correctsEventId,
                  correctionAmountVnd: created.amountVnd,
                },
              },
            });
          }
        }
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
