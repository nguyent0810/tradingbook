import { prisma } from "@/lib/prisma";
import { parseTradingAccountEquityVndFromEnv } from "@/lib/trading-account-risk-config";
import { isHardCapRecordVoided, type CapitalEventRow, type NewCapitalEvent } from "./capital-ledger";
import { computeRiskLockState, type RiskLockInput, type RiskLockState } from "./compute-lock-state";
import { tradePnlVnd } from "./trade-pnl-vnd";

export type LoadRiskLockOptions = {
  now?: Date;
  /**
   * Ghi sự kiện HARD_CAP_REACHED bất biến khi phát lại thấy trần cứng. CHỈ bật từ
   * một thao tác của người dùng (guard tạo lệnh, đóng lệnh) — không bao giờ từ một lần tải
   * trang hay đọc trạng thái, để dữ liệu nghi sai không đóng vĩnh viễn tài khoản
   * chỉ vì có người mở màn Sổ lệnh.
   */
  persistHardCap?: boolean;
  /**
   * Sự kiện vốn GIẢ ĐỊNH cộng thêm vào sổ khi tính — để Cài đặt xem trước trạng
   * thái khoá sau một lần đổi vốn mà chưa ghi gì. Không dùng cùng `persistHardCap`.
   */
  extraCapitalEvents?: readonly NewCapitalEvent[];
};

/** Mọi đầu vào của khoá rủi ro đọc từ DB, trước khi tính. */
export type RiskLockInputs = {
  input: RiskLockInput;
  capitalEvents: CapitalEventRow[];
};

/**
 * Đọc đầu vào. Vốn nạp: sổ nạp/rút vốn `CapitalEvent` (#32). Sổ trống thì dùng
 * biến môi trường `TRADING_ACCOUNT_EQUITY_VND` như một khoản nạp trước mọi lịch
 * sử; KHÔNG đọc `UserTradingSettings.accountEquityVnd` (cột đó chỉ còn cho định
 * cỡ vị thế). Mốc HARD_CAP_REACHED đã ghi được giữ, trừ khi một bản sửa nhập
 * nhầm ghi sau nó đã sửa con số vốn mà nó được đo trên (`isHardCapRecordVoided`).
 */
export async function loadRiskLockInputs(
  userId: string,
  now: Date,
  extraCapitalEvents: readonly NewCapitalEvent[] = []
): Promise<RiskLockInputs> {
  const [capitalEvents, closed, reviews, events] = await Promise.all([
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
      orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
    }),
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
      select: { kind: true, createdAt: true, reason: true, detail: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const ledger = [...capitalEvents, ...extraCapitalEvents];
  const capital: Pick<RiskLockInput, "capitalEvents" | "netDepositsVnd"> =
    ledger.length > 0
      ? { capitalEvents: ledger.map((e) => ({ occurredAt: e.occurredAt, amountVnd: e.amountVnd })) }
      : { netDepositsVnd: parseTradingAccountEquityVndFromEnv() };

  // Sự kiện giả định (xem trước) được coi như ghi lúc `now`, để bản xem trước của
  // một bản sửa nhập nhầm thấy đúng việc nó làm mất cơ sở mốc trần cứng.
  const ledgerRows: CapitalEventRow[] = [
    ...capitalEvents,
    ...extraCapitalEvents.map((e, i) => ({ ...e, id: `preview-${i}`, createdAt: now })),
  ];
  const hardCapRecordedAt =
    events
      .filter((e) => e.kind === "HARD_CAP_REACHED")
      .find((e) => !isHardCapRecordVoided({ createdAt: e.createdAt, reachedAt: reachedAtOf(e) }, ledgerRows))
      ?.createdAt ?? null;

  return {
    capitalEvents,
    input: {
      now,
      ...capital,
      closedTrades: closed.map((t) => ({
        id: t.id,
        symbol: t.symbol,
        closedAt: t.exitDate,
        realizedPnlVnd: tradePnlVnd(t),
        discipline: t.exitDiscipline,
      })),
      reviews,
      killSwitchEvents: events
        // Chỉ sự kiện kill switch; HARD_CAP_REACHED / HARD_CAP_VOIDED là dấu vết trần cứng.
        .filter((e) => e.kind === "KILL_SWITCH_ENGAGED" || e.kind === "KILL_SWITCH_RELEASED")
        .map((e) => ({
          kind: e.kind === "KILL_SWITCH_ENGAGED" ? ("ENGAGED" as const) : ("RELEASED" as const),
          at: e.createdAt,
          reason: e.reason,
        })),
      hardCapRecordedAt,
    },
  };
}

/** Lúc chạm trần ghi trong `detail.reachedAt`; thiếu thì lấy lúc ghi (luôn ≥ lúc chạm). */
export function reachedAtOf(e: { createdAt: Date; detail: unknown }): Date {
  const raw =
    e.detail && typeof e.detail === "object" && "reachedAt" in e.detail
      ? (e.detail as { reachedAt?: unknown }).reachedAt
      : null;
  const d = typeof raw === "string" ? new Date(raw) : null;
  return d && Number.isFinite(d.getTime()) ? d : e.createdAt;
}

/**
 * Đọc mọi đầu vào của khoá rủi ro cho một người dùng và tính trạng thái.
 *
 * Vốn nạp: sổ nạp/rút vốn `CapitalEvent` (#32, xem `loadRiskLockInputs`), mỗi
 * dòng áp vào vốn tại mốc của nó. Mọi `Trade` là lệnh tiền thật của tài khoản học
 * phí (paper nằm ở bảng `PaperTrade` riêng).
 * Lãi lỗ quy về đồng qua `tradePnlVnd` (lệnh nghìn ₫ lẫn lệnh cũ nhập theo đồng).
 *
 * Với `persistHardCap`, lần đầu phát lại thấy trần cứng thì ghi một sự kiện
 * HARD_CAP_REACHED bất biến, để nạp thêm vốn sau đó không mở lại được tài khoản
 * (chỉ bản sửa nhập nhầm của chính con số vốn nó được đo trên mới làm nó mất cơ sở). Trạng thái không tính được (kể cả dữ liệu lệnh bất thường) không
 * bao giờ được ghi thành trần cứng.
 *
 * Không bao giờ ném: lỗi đọc dữ liệu ⇒ trạng thái khoá kèm lý do (fail closed).
 */
export async function loadRiskLockState(
  userId: string,
  { now = new Date(), persistHardCap = false, extraCapitalEvents = [] }: LoadRiskLockOptions = {}
): Promise<RiskLockState> {
  try {
    const { input } = await loadRiskLockInputs(userId, now, extraCapitalEvents);
    const state = computeRiskLockState(input);

    if (persistHardCap && extraCapitalEvents.length === 0 && state.hardCap && !state.hardCap.recorded && state.unavailable == null) {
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
