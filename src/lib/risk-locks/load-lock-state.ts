import { prisma } from "@/lib/prisma";
import { getTradingAccountEquityVnd } from "@/lib/trading-account-risk-config";
import { computeRiskLockState, type RiskLockState } from "./compute-lock-state";
import { tradePnlVnd } from "./trade-pnl-vnd";

export type LoadRiskLockOptions = {
  now?: Date;
  /**
   * Ghi sự kiện HARD_CAP_REACHED bất biến khi phát lại thấy trần cứng. CHỈ bật từ
   * một thao tác của người dùng (guard tạo lệnh) — không bao giờ từ một lần tải
   * trang hay đọc trạng thái, để dữ liệu nghi sai không đóng vĩnh viễn tài khoản
   * chỉ vì có người mở màn Sổ lệnh.
   */
  persistHardCap?: boolean;
};

/**
 * Đọc mọi đầu vào của khoá rủi ro cho một người dùng và tính trạng thái.
 *
 * Vốn nạp ròng: app chưa có dữ liệu nạp/rút, nên **vốn tài khoản trong Cài đặt
 * (`UserTradingSettings.accountEquityVnd`, hoặc biến môi trường dự phòng) được
 * dùng làm vốn nạp ban đầu** và là vốn nạp ròng duy nhất. Mọi `Trade` là lệnh
 * tiền thật của tài khoản học phí (paper nằm ở bảng `PaperTrade` riêng).
 * Lãi lỗ quy về đồng qua `tradePnlVnd` (lệnh nghìn ₫ lẫn lệnh cũ nhập theo đồng).
 *
 * Với `persistHardCap`, lần đầu phát lại thấy trần cứng thì ghi một sự kiện
 * HARD_CAP_REACHED bất biến, để đổi vốn trong Cài đặt sau đó không mở lại được
 * tài khoản. Trạng thái không tính được (kể cả dữ liệu lệnh bất thường) không
 * bao giờ được ghi thành trần cứng.
 *
 * Không bao giờ ném: lỗi đọc dữ liệu ⇒ trạng thái khoá kèm lý do (fail closed).
 */
export async function loadRiskLockState(
  userId: string,
  { now = new Date(), persistHardCap = false }: LoadRiskLockOptions = {}
): Promise<RiskLockState> {
  try {
    const [netDepositsVnd, closed, reviews, events] = await Promise.all([
      getTradingAccountEquityVnd(userId),
      prisma.trade.findMany({
        where: { userId, status: "CLOSED" },
        select: { id: true, symbol: true, exitDate: true, entryPrice: true, realizedPnl: true, exitDiscipline: true },
      }),
      prisma.haltReview.findMany({
        where: { userId },
        select: { id: true, createdAt: true, cause: true, adjustment: true },
      }),
      prisma.riskLockEvent.findMany({
        where: { userId },
        select: { kind: true, createdAt: true, reason: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);

    const hardCapRecordedAt = events.find((e) => e.kind === "HARD_CAP_REACHED")?.createdAt ?? null;
    const state = computeRiskLockState({
      now,
      netDepositsVnd,
      closedTrades: closed.map((t) => ({
        id: t.id,
        symbol: t.symbol,
        closedAt: t.exitDate,
        realizedPnlVnd: tradePnlVnd(t),
        discipline: t.exitDiscipline,
      })),
      reviews,
      killSwitchEvents: events
        .filter((e) => e.kind !== "HARD_CAP_REACHED")
        .map((e) => ({
          kind: e.kind === "KILL_SWITCH_ENGAGED" ? ("ENGAGED" as const) : ("RELEASED" as const),
          at: e.createdAt,
          reason: e.reason,
        })),
      hardCapRecordedAt,
    });

    if (persistHardCap && state.hardCap && !state.hardCap.recorded && state.unavailable == null) {
      await prisma.riskLockEvent.create({
        data: {
          userId,
          kind: "HARD_CAP_REACHED",
          reason: `Drawdown từ đỉnh vốn chạm trần lỗ cứng lúc đóng lệnh ${state.hardCap.at.toISOString()}.`,
          detail: {
            reachedAt: state.hardCap.at.toISOString(),
            drawdownPct: state.hardCap.drawdownPct,
            equityVnd: state.metrics?.equityVnd ?? null,
            peakVnd: state.metrics?.peakVnd ?? null,
          },
        },
      });
    }
    return state;
  } catch (e) {
    console.error("[risk-locks] load failed:", e);
    const reason = `Không đọc được dữ liệu khoá rủi ro (${String(e)}).`;
    return {
      status: "UNAVAILABLE",
      locked: true,
      reasons: [`${reason} Tạo lệnh tiền thật mới đang bị khoá cho tới khi đọc được.`],
      hardCap: null,
      killSwitch: null,
      softHalt: null,
      unavailable: reason,
      metrics: null,
    };
  }
}

export type RealMoneyTradeGuard = { ok: true } | { ok: false; message: string; state: RiskLockState };

/**
 * Gọi ở ĐẦU mỗi đường tạo lệnh tiền thật. Khoá ⇒ trả thông báo mô tả, không tạo lệnh.
 */
export async function guardRealMoneyTradeCreation(userId: string): Promise<RealMoneyTradeGuard> {
  const state = await loadRiskLockState(userId, { persistHardCap: true });
  if (!state.locked) return { ok: true };
  return {
    ok: false,
    message: `Chưa ghi lệnh: tạo lệnh tiền thật mới đang bị khoá. ${state.reasons.join(" ")}`,
    state,
  };
}
