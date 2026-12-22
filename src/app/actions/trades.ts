"use server";

import { tradePriceToKvndFactor } from "@/lib/risk-locks/trade-pnl-vnd";
import { priceUnitMismatchError, tradePriceUnitLabel } from "@/lib/trades/trade-price-input-guard";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { loadSymbolAdvVnd } from "@/lib/trades/symbol-adv";
import { getSession } from "@/lib/session";
import { guardRealMoneyTradeCreation, loadRiskLockState } from "@/lib/risk-locks/load-lock-state";
import { loadSetupTradeSuggestion } from "@/lib/trades/load-screen-trade-suggestions";
import { buildOrderTicketPrefill, type OrderTicketPrefillResult } from "@/lib/trades/order-ticket-prefill";
import { DEFAULT_TARGET_R, findTargetByR } from "@/lib/trades/trade-suggestion";
import { checkLogTimeCaps } from "@/lib/trades/log-time-caps";
import { checkConfirmedQuantity, logTradeShareCeiling } from "@/lib/trades/reference-size";
import type { TradeSuggestionSnapshot } from "@/lib/trades/trade-suggestion-snapshot";
import { resolveExchange } from "@/lib/market/exchange-rules";
import type { Prisma } from "@/generated/prisma/client";
import { POSITION_SIZING_DEFAULTS, computePositionSizing, openExposureVnd } from "@/lib/position-sizing";
import { loadTerminalVerdict } from "@/lib/terminal/load-terminal-verdict";
import { roundDownToBoardLotShares } from "@/lib/paper-lab/engine/board-lot";
import {
  getPositionSizingConfig,
  getTradingAccountEquityVnd,
  type PositionSizingConfigOverrides,
} from "@/lib/trading-account-risk-config";
import { computeOpenPhase2Metrics } from "@/lib/trades/position-health";
import { computePnl } from "@/lib/validations";
import { sortDedupeGate2Bars } from "@/lib/scanner/gate2/breakout-pullback";
import type { Gate2BarInput } from "@/lib/scanner/gate2/types";
import { computeMaAtIndex } from "@/lib/scanner/early-entry/bar-metrics";
import {
  computeEarlyEntryRiskReward,
  type InvalidLevelReason,
  type TargetReason,
} from "@/lib/scanner/early-entry/risk-reward";

export type TradeActionState =
  | {
      errors?: Record<string, string[]>;
      message?: string;
      success?: boolean;
    }
  | undefined;

// Same fallbacks the what-if sizing panel on /setups uses (setups-candidate-position-sizing.tsx)
// when the user hasn't set overrides in Settings — kept identical for consistency.
// Mặc định định cỡ dùng CHUNG với các màn — xem `POSITION_SIZING_DEFAULTS`.
const {
  maxPortfolioExposurePct: DEFAULT_MAX_PORTFOLIO_EXPOSURE_PCT,
  maxPerTradeExposurePct: DEFAULT_MAX_PER_TRADE_PCT,
  baseRiskPerTradePct: DEFAULT_BASE_RISK_PER_TRADE_PCT,
  liquidityCapPct: DEFAULT_LIQUIDITY_CAP_PCT,
} = POSITION_SIZING_DEFAULTS;

/** Minimum bar history the early-entry stop/target formula needs for a full-quality read. */
const MIN_BARS_FOR_MANUAL_SUGGESTION = 65;

type PositionSizingInputs = {
  equityVnd: number | null;
  sizingConfig: PositionSizingConfigOverrides;
  currentPortfolioExposureVnd: number;
};

/** Shared by every flow that sizes a new position — setup-based and manual alike. */
async function loadPositionSizingInputs(userId: string): Promise<PositionSizingInputs> {
  const [equityVnd, sizingConfig, openTrades] = await Promise.all([
    getTradingAccountEquityVnd(userId),
    getPositionSizingConfig(userId),
    prisma.trade.findMany({
      where: { userId, status: "OPEN" },
      select: { entryPrice: true, quantity: true },
    }),
  ]);
  const currentPortfolioExposureVnd = openExposureVnd(
    openTrades.map((t) => ({ entryKvnd: t.entryPrice * tradePriceToKvndFactor(t.entryPrice), quantity: t.quantity }))
  );
  return { equityVnd, sizingConfig, currentPortfolioExposureVnd };
}

// ─── Xem trước phiếu ghi lệnh: đúng số của gợi ý lệnh (#17) ───

/** Nội dung phiếu ghi lệnh, hoặc lý do không dựng được phiếu. */
export type OrderTicketPreview = OrderTicketPrefillResult;

/**
 * Phiếu ghi lệnh điền sẵn cho một setup — chỉ đọc, không tạo lệnh nào. (Tên hàm
 * giữ từ thời phiếu còn tự tính "mức lệnh"; nay nó trả phiếu dựng từ gợi ý lệnh.)
 *
 * Trả về CHÍNH gợi ý lệnh mà F1/F2/F7 hiện (một bộ nạp, một hàm dựng): giá vào =
 * đầu trên vùng vào, cắt lỗ = đáy vùng SL, các mốc 1R/2R/3R và size tham khảo
 * (R sau phí + đệm gap). Phán quyết là của server — đúng cái mà
 * `createTradeFromSetup()` áp. Phiếu mang theo đầu vào trần của server để hiện
 * trần ngay khi người dùng sửa giá vào hoặc cắt lỗ; nơi server sẽ từ chối
 * (thiếu phán quyết, NO-TRADE, dưới 1 lô) thì phiếu không điền khối lượng.
 */
export async function previewTradeLevelsForSetup(setupId: string): Promise<OrderTicketPreview> {
  const session = await getSession();
  if (!session) {
    return { ok: false, message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }

  const setup = await prisma.setupCandidate.findUnique({ where: { id: setupId } });
  if (!setup) {
    return { ok: false, message: "Không tìm thấy setup." };
  }

  const verdict = await loadTerminalVerdict();
  const loaded = await loadSetupTradeSuggestion({
    userId: session.userId,
    setup,
    verdictLevel: verdict.level,
  });
  return buildOrderTicketPrefill({
    result: loaded.result,
    sizingUnavailable: loaded.sizingUnavailable,
    sizing: loaded.sizingInput,
    advVnd: loaded.advVnd,
    // Cùng cách server xếp hạng khi ghi lệnh: khác A là B.
    tier: setup.quality === "A" ? "A" : "B",
    verdictBlockedReason: verdict.blockedReason ?? null,
  });
}

// ─── Ghi lệnh từ setup (chỉ ghi vào sổ; app không gửi lệnh, ADR 0003) ───

/** Ô bỏ trống nghĩa là "không nhập", không phải 0. */
const blankToUndefined = (v: unknown) =>
  v === null || v === undefined || String(v).trim() === "" ? undefined : v;

const ConfirmEntrySchema = z.object({
  setupId: z.string().min(1, "Thiếu setup."),
  confirmedEntryPrice: z.coerce.number().positive("Giá vào lệnh phải là số dương."),
  /** Cắt lỗ trên phiếu (kVND). Bỏ trống = đáy vùng SL của gợi ý lệnh. */
  confirmedStopLoss: z.preprocess(
    blankToUndefined,
    z.coerce.number().positive("Cắt lỗ phải là số dương.").optional()
  ),
  /** Chốt lời trên phiếu (kVND). Bỏ trống = mốc 2R của gợi ý lệnh. */
  confirmedTakeProfit: z.preprocess(
    blankToUndefined,
    z.coerce.number().positive("Chốt lời phải là số dương.").optional()
  ),
  /**
   * Khối lượng người dùng chốt trên phiếu. Bỏ trống = trần server tính.
   *
   * Chỉ được **nhỏ hơn hoặc bằng** trần mà server tự dựng lại (rủi ro xấu nhất có
   * đệm gap, trần tỷ trọng/thanh khoản, lô 100, phán quyết phiên) tại giá vào và
   * cắt lỗ của phiếu. Server không bao giờ nới nó lên.
   */
  confirmedQuantity: z.preprocess(
    blankToUndefined,
    z.coerce
      .number()
      .int("Khối lượng phải là số nguyên.")
      .positive("Khối lượng phải là số dương.")
      .optional()
  ),
});

/**
 * Ghi vào sổ một lệnh người dùng vào theo gợi ý lệnh của setup. Phiếu gửi giá
 * vào, cắt lỗ, chốt lời và khối lượng nó đã hiện (ô nào cũng sửa được); server
 * dựng lại gợi ý lệnh, tự đọc lại mọi đầu vào định cỡ, kiểm khối lượng theo trần
 * rủi ro xấu nhất của chính nó, rồi lưu gợi ý lệnh lúc ghi — kèm thời điểm — cạnh
 * bản chụp setup. Lệnh được tạo ở trạng thái OPEN.
 */
export async function createTradeFromSetup(
  _prevState: TradeActionState,
  formData: FormData
): Promise<TradeActionState> {
  const session = await getSession();
  if (!session) {
    return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }
  // Khoá rủi ro (ADR 0005, #29): soft halt, trần cứng, kill switch — chặn trước mọi bước khác.
  const lock = await guardRealMoneyTradeCreation(session.userId);
  if (!lock.ok) return { message: lock.message };

  const parsed = ConfirmEntrySchema.safeParse({
    setupId: formData.get("setupId"),
    confirmedEntryPrice: formData.get("confirmedEntryPrice"),
    confirmedStopLoss: formData.get("confirmedStopLoss"),
    confirmedTakeProfit: formData.get("confirmedTakeProfit"),
    confirmedQuantity: formData.get("confirmedQuantity"),
  });
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }
  const { setupId, confirmedEntryPrice } = parsed.data;

  const setup = await prisma.setupCandidate.findUnique({
    where: { id: setupId },
    include: { symbol: { select: { symbol: true, exchange: true } } },
  });
  if (!setup) {
    return { message: "Không tìm thấy setup." };
  }

  const existing = await prisma.trade.findFirst({
    where: { setupId, userId: session.userId, status: { in: ["PLANNED", "OPEN"] } },
  });
  if (existing) {
    return { message: "Đã có lệnh đang mở hoặc lên kế hoạch từ setup này." };
  }

  const [{ equityVnd, sizingConfig, currentPortfolioExposureVnd }, verdict, adv] =
    await Promise.all([
      loadPositionSizingInputs(session.userId),
      loadTerminalVerdict(),
      loadSymbolAdvVnd(prisma, setup.symbolId, setup.barDate),
    ]);

  // Fail closed: đọc ADV hỏng ⇒ KHÔNG ghi lệnh. Ghi tiếp với ADV rỗng nghĩa là
  // bỏ trần thanh khoản đúng lúc không ai biết trần đó lẽ ra bằng bao nhiêu.
  if (!adv.ok) {
    return {
      message:
        "Không đọc được giá trị giao dịch bình quân của mã nên không kiểm được trần thanh khoản — " +
        "chưa ghi lệnh. Thử lại sau. " +
        adv.error,
    };
  }

  // Gợi ý lệnh như lúc ghi: cùng bộ nạp các màn dùng, cùng phán quyết server vừa
  // đọc. Nó là mặc định cho ô bỏ trống và là bản chụp lưu kèm lệnh.
  const loaded = await loadSetupTradeSuggestion({
    userId: session.userId,
    setup,
    verdictLevel: verdict.level,
  });
  const suggestionResult = loaded.result;
  if (!suggestionResult || !suggestionResult.ok) {
    return {
      message: `Không dựng được gợi ý lệnh cho setup này nên chưa ghi lệnh — ${
        suggestionResult?.detail ?? "không nạp được nến hoặc sàn của mã"
      }.`,
    };
  }
  const suggestion = suggestionResult.suggestion;

  const stopKvnd = parsed.data.confirmedStopLoss ?? suggestion.stopZone.low;
  const defaultTarget = findTargetByR(suggestion.targets, DEFAULT_TARGET_R);
  const takeProfitKvnd = parsed.data.confirmedTakeProfit ?? defaultTarget?.price ?? null;
  if (confirmedEntryPrice <= stopKvnd) {
    return { errors: { confirmedStopLoss: ["Cắt lỗ phải thấp hơn giá vào lệnh."] } };
  }
  if (takeProfitKvnd != null && takeProfitKvnd <= confirmedEntryPrice) {
    return { errors: { confirmedTakeProfit: ["Chốt lời phải cao hơn giá vào lệnh."] } };
  }

  // Trần của SERVER, tính lại từ đầu vào tự đọc, cùng quy tắc với size tham khảo
  // (rủi ro xấu nhất = R sau phí + đệm gap), tại giá vào và cắt lỗ của phiếu.
  const ceiling = logTradeShareCeiling({
    equityVnd,
    riskPerTradePct: sizingConfig.riskPerTradePct ?? DEFAULT_BASE_RISK_PER_TRADE_PCT,
    maxPerTradeExposurePct: sizingConfig.maxPositionPct ?? DEFAULT_MAX_PER_TRADE_PCT,
    maxPortfolioExposurePct: DEFAULT_MAX_PORTFOLIO_EXPOSURE_PCT,
    liquidityCapPct: sizingConfig.liquidityCapPct ?? DEFAULT_LIQUIDITY_CAP_PCT,
    currentExposureVnd: currentPortfolioExposureVnd,
    tier: setup.quality === "A" ? "A" : "B",
    exchange: resolveExchange(setup.symbol.exchange).exchange,
    entryKvnd: confirmedEntryPrice,
    stopKvnd,
    advVnd: adv.value,
    verdictLevel: verdict.level,
    verdictBlockedReason: verdict.blockedReason ?? null,
  });
  if (!ceiling.ok) {
    return { message: ceiling.message };
  }
  const lot = checkConfirmedQuantity(ceiling, parsed.data.confirmedQuantity ?? null);
  if (!lot.ok) {
    return { errors: { confirmedQuantity: [lot.message] } };
  }

  // Trần cứng ADR 0005: tổng rủi ro mở (gồm đệm gap) và số vị thế mỗi ngành.
  // `equityVnd` đã được kiểm khác null ở trần khối lượng ở trên.
  const caps = await checkLogTimeCaps({
    userId: session.userId,
    equityVnd: equityVnd ?? 0,
    newTrade: {
      symbol: setup.symbol.symbol,
      exchange: setup.symbol.exchange,
      entryKvnd: confirmedEntryPrice,
      stopKvnd,
      quantity: lot.quantity,
    },
  });
  if (!caps.ok) return { message: caps.error };
  if (caps.verdict.blocks.length > 0) {
    return { message: caps.verdict.blocks.map((b) => b.message).join(" ") };
  }

  const entryLocationVsZone =
    confirmedEntryPrice > setup.pullbackZoneHigh
      ? "ABOVE_ZONE"
      : confirmedEntryPrice < setup.pullbackZoneLow
        ? "BELOW_ZONE"
        : "IN_ZONE";

  // Chốt lời trùng mốc nào thì ghi mốc đó; giá tự gõ thì không có mốc.
  const targetR = suggestion.targets.find((t) => t.price === takeProfitKvnd)?.r ?? null;
  const suggestionSnapshot: TradeSuggestionSnapshot = { schemaVersion: 1, targetR, suggestion };

  const trade = await prisma.trade.create({
    data: {
      userId: session.userId,
      setupId: setup.id,
      symbol: setup.symbol.symbol,
      direction: "LONG",
      status: "OPEN",
      entryDate: new Date(),
      entryPrice: confirmedEntryPrice,
      quantity: lot.quantity,
      stopLoss: stopKvnd,
      initialStopLoss: stopKvnd,
      takeProfit: takeProfitKvnd,
      // Giá trị vị thế phải khớp khối lượng thực ghi.
      positionSize: lot.quantity * confirmedEntryPrice * 1000,
      entryLocationVsZone,
      setupSnapshot: {
        quality: setup.quality,
        breakoutLevel: setup.breakoutLevel,
        pullbackZoneLow: setup.pullbackZoneLow,
        pullbackZoneHigh: setup.pullbackZoneHigh,
        entryRangeLow: suggestion.entryZone.low,
        entryRangeHigh: suggestion.entryZone.high,
        asOfBarDate: suggestion.asOfSession,
      },
      suggestionSnapshot: suggestionSnapshot as unknown as Prisma.InputJsonValue,
      suggestionSnapshotAt: new Date(),
    },
  });

  revalidatePath("/book");
  revalidatePath("/setups");
  revalidatePath("/dashboard");
  // F7 cũng định cỡ theo `currentPortfolioExposureVnd`. Đường dẫn động cần
  // `type: "page"` (xem `next/dist/docs/.../revalidatePath.md`), và làm mới mọi
  // mã chứ không riêng mã vừa ghi: trần danh mục là số dùng chung.
  revalidatePath("/symbol/[symbol]", "page");

  return {
    success: true,
    message:
      `Đã ghi lệnh ${trade.symbol} — ${lot.quantity.toLocaleString("vi-VN")} cp @ ${confirmedEntryPrice.toLocaleString("vi-VN")} nghìn ₫.` +
      (caps.verdict.warnings.length > 0 ? ` ${caps.verdict.warnings.join(" ")}` : ""),
  };
}

// ─── Close trade ───

const CloseTradeSchema = z.object({
  tradeId: z.string().min(1, "Thiếu lệnh."),
  exitPrice: z.coerce.number().positive("Giá thoát lệnh phải là số dương."),
  exitReason: z
    .enum([
      "TAKE_PROFIT_HIT",
      "STOP_LOSS_HIT",
      "ZONE_INVALIDATED",
      "STRUCTURE_BROKEN",
      "HEALTH_DEGRADED_EOD",
      "TIME_STOP",
      "MANUAL_RULE_BASED_EXIT",
    ])
    .optional()
    .or(z.literal("")),
  exitDiscipline: z
    .enum(["FOLLOWED_PLAN", "EARLY_EXIT_RULE_BASED", "EMOTIONAL_EXIT", "RULE_VIOLATION"])
    .optional()
    .or(z.literal("")),
  exitNote: z.string().max(2000, "Ghi chú quá dài.").optional().default(""),
});

export async function closeTrade(
  _prevState: TradeActionState,
  formData: FormData
): Promise<TradeActionState> {
  const session = await getSession();
  if (!session) {
    return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }

  const parsed = CloseTradeSchema.safeParse({
    tradeId: formData.get("tradeId"),
    exitPrice: formData.get("exitPrice"),
    exitReason: formData.get("exitReason"),
    exitDiscipline: formData.get("exitDiscipline"),
    exitNote: formData.get("exitNote"),
  });
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }
  const { tradeId, exitPrice, exitReason, exitDiscipline, exitNote } = parsed.data;

  const trade = await prisma.trade.findUnique({ where: { id: tradeId } });
  if (!trade || trade.userId !== session.userId) {
    return { message: "Không tìm thấy lệnh." };
  }
  if (trade.status !== "OPEN") {
    return { message: "Lệnh này không ở trạng thái đang mở." };
  }

  // Giá thoát đi thẳng vào phép tính lãi/lỗ trên số thô: chặn nhầm đơn vị
  // (đồng ↔ nghìn ₫) trước khi nó thành một khoản lỗ sai cỡ 1.000 lần trong sổ.
  const exitUnitError = priceUnitMismatchError({
    field: "Giá thoát",
    entryPrice: trade.entryPrice,
    price: exitPrice,
  });
  if (exitUnitError) return { errors: { exitPrice: [exitUnitError] } };

  const realizedPnl = computePnl(trade.direction, trade.entryPrice, exitPrice, trade.quantity, trade.fees);
  const { rMultiple } = computeOpenPhase2Metrics({
    direction: trade.direction,
    entryPrice: trade.entryPrice,
    latestClose: exitPrice,
    // R is measured against the stop the trade was PLANNED with, so a stop moved
    // later cannot flatter the result. EXPLICIT LEGACY FALLBACK: trades logged
    // before #22 have no `initialStopLoss`; for them the current stop is the only
    // stop on record, so use it.
    stopLoss: trade.initialStopLoss ?? trade.stopLoss,
    takeProfit: trade.takeProfit,
  });
  const outcome = realizedPnl > 0 ? "WIN" : realizedPnl < 0 ? "LOSS" : "BREAKEVEN";

  await prisma.trade.update({
    where: { id: tradeId },
    data: {
      status: "CLOSED",
      exitDate: new Date(),
      exitPrice,
      realizedPnl,
      rMultiple,
      outcome,
      exitReason: exitReason || null,
      // Lowering the stop mid-trade is a rule violation regardless of what the
      // trader ticks at close (#22).
      exitDiscipline: trade.stopLoosenedAt ? "RULE_VIOLATION" : exitDiscipline || null,
      exitNote: exitNote || null,
    },
  });

  // Đóng vị thế làm GIẢM `currentPortfolioExposureVnd` — F2/F7 định cỡ lệnh sau
  // trên số đó, nên phải làm mới cùng bộ như hai đường ghi lệnh.
  revalidatePath("/book");
  revalidatePath("/setups");
  revalidatePath("/dashboard");
  revalidatePath("/symbol/[symbol]", "page");

  // Đóng lệnh là thao tác của người dùng: nếu lệnh thua này đưa drawdown chạm trần
  // lỗ cứng thì ghi HARD_CAP_REACHED NGAY (#32), không đợi lần tạo lệnh kế tiếp —
  // nếu đợi, một lần nạp/sửa vốn xen giữa có thể khiến mốc đó không bao giờ được ghi.
  // `loadRiskLockState` không bao giờ ném; lệnh đã đóng xong dù bước này lỗi.
  const lock = await loadRiskLockState(session.userId, { persistHardCap: true });
  if (lock.hardCap) {
    return {
      success: true,
      message: `Đã đóng lệnh ${trade.symbol}. Trần lỗ cứng −15% đã chạm: tài khoản học phí đã đóng, tạo lệnh tiền thật mới bị khoá.`,
    };
  }

  return { success: true, message: `Đã đóng lệnh ${trade.symbol}.` };
}

// ─── Manual trade entry (no scanner setup) ───

function barRowToGate2Input(row: {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}): Gate2BarInput {
  return { date: row.date, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume };
}

export type ManualTradeLevelsPreview =
  | {
      ok: true;
      latestClose: number;
      suggestedStopLoss: number;
      stopReason: InvalidLevelReason;
      suggestedTakeProfit: number;
      targetReason: TargetReason;
      riskRewardRatio: number | null;
      suggestedQuantity: number | null;
      /**
       * Vì sao không gợi ý được khối lượng — `null` khi gợi ý được.
       *
       * Bắt buộc có: một `suggestedQuantity: null` trơn khiến giao diện phải tự
       * đoán lý do, và trước đây nó đoán sai ("chưa đặt vốn") kể cả khi thật ra
       * truy vấn ADV hỏng.
       */
      suggestedQuantityBlockedReason: string | null;
      asOfBarDate: string;
    }
  | { ok: false; message: string };

/**
 * Formula-based stop/target suggestion for a symbol with no scanner setup —
 * reuses the early-entry module's own technical read (swing/compression/MA/ATR
 * candidates for the stop, structural resistance for the target). A setup
 * has a Gợi ý lệnh instead (`previewTradeLevelsForSetup`); a symbol without one
 * keeps this path. Read-only — no trade is created here.
 */
export async function previewManualTradeLevels(symbolInput: string): Promise<ManualTradeLevelsPreview> {
  const session = await getSession();
  if (!session) {
    return { ok: false, message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }

  const symbol = symbolInput.trim().toUpperCase();
  if (!symbol) {
    return { ok: false, message: "Vui lòng nhập mã cổ phiếu." };
  }

  const stockSymbol = await prisma.stockSymbol.findUnique({ where: { symbol } });
  if (!stockSymbol) {
    return {
      ok: false,
      message: "Mã chưa được hệ thống theo dõi — không thể tính gợi ý hoặc theo dõi sức khỏe tự động cho mã này.",
    };
  }

  const rows = await prisma.stockDailyBar.findMany({
    where: { symbolId: stockSymbol.id },
    orderBy: { date: "desc" },
    take: 120,
    select: { date: true, open: true, high: true, low: true, close: true, volume: true },
  });
  if (rows.length < MIN_BARS_FOR_MANUAL_SUGGESTION) {
    return { ok: false, message: "Không đủ dữ liệu lịch sử giá để tính gợi ý (tối thiểu 65 phiên)." };
  }

  const bars = sortDedupeGate2Bars(rows.reverse().map(barRowToGate2Input));
  const idx = bars.length - 1;
  const close = bars[idx]!.close;
  const { ma20, ma50 } = computeMaAtIndex(bars, idx);
  const result = computeEarlyEntryRiskReward(bars, idx, ma20, ma50);
  if (result.stopLevel == null || result.targetPrice == null || result.invalidLevelReason == null || result.targetReason == null) {
    return { ok: false, message: "Không tìm được mức cắt lỗ/chốt lãi hợp lệ từ dữ liệu giá gần đây của mã này." };
  }

  const [{ equityVnd, sizingConfig, currentPortfolioExposureVnd }, adv] = await Promise.all([
    loadPositionSizingInputs(session.userId),
    loadSymbolAdvVnd(prisma, stockSymbol.id, bars[idx]!.date),
  ]);
  // ADV hỏng ⇒ KHÔNG gợi ý khối lượng. Trước đây chỗ này ép lỗi thành `null` với
  // lý lẽ "chỉ là gợi ý" — nhưng bỏ trần thanh khoản vì một lỗi truy vấn thì con
  // số gợi ý có thể RỘNG HƠN thực tế, mà giao diện lại không có gì để nói ra
  // điều đó. Thiếu hàng ADV (`ok: true, value: null`) là chuyện khác: khi đó cả
  // hệ thống cùng không có trần, và gợi ý vẫn đúng với những gì biết được.
  //
  // No scanner quality tier for a manual entry — use the more conservative
  // Tier-B risk multiplier (half budget) rather than assuming Tier A.
  const sizing = adv.ok
    ? computePositionSizing({
        // Vốn chưa đặt ⇒ `ZERO_EQUITY` ⇒ không gợi ý. Dựng gợi ý trên một con số
        // vốn mặc định là gợi ý sai.
        accountEquityVnd: equityVnd ?? 0,
        maxPortfolioExposurePct: DEFAULT_MAX_PORTFOLIO_EXPOSURE_PCT,
        currentPortfolioExposureVnd,
        maxPerTradeExposurePct: sizingConfig.maxPositionPct ?? DEFAULT_MAX_PER_TRADE_PCT,
        baseRiskPerTradePct: sizingConfig.riskPerTradePct ?? DEFAULT_BASE_RISK_PER_TRADE_PCT,
        quality: "B",
        entryKVnd: close,
        stopKVnd: result.stopLevel,
        liquidityCapPct: sizingConfig.liquidityCapPct ?? DEFAULT_LIQUIDITY_CAP_PCT,
        symbolAvgDailyValueVnd: adv.value,
      })
    : null;
  const lot = sizing?.ok ? roundDownToBoardLotShares(sizing.value.qFinalShares) : null;
  const suggestedQuantityBlockedReason = !adv.ok
    ? `Không đọc được giá trị giao dịch bình quân của mã nên không kiểm được trần thanh khoản. ${adv.error}`
    : sizing == null || !sizing.ok
      ? "Chưa đặt vốn tài khoản ở Cài đặt (F5) nên chưa gợi ý được khối lượng."
      : lot == null || !lot.ok
        ? "Khối lượng gợi ý dưới 1 lô (100 cổ phiếu)."
        : null;

  return {
    ok: true,
    latestClose: close,
    suggestedStopLoss: result.stopLevel,
    stopReason: result.invalidLevelReason,
    suggestedTakeProfit: result.targetPrice,
    targetReason: result.targetReason,
    riskRewardRatio: result.riskRewardRatio,
    suggestedQuantity: lot?.ok ? lot.quantity : null,
    suggestedQuantityBlockedReason,
    asOfBarDate: bars[idx]!.date.toISOString(),
  };
}

const ManualTradeSchema = z.object({
  symbol: z
    .string()
    .min(1, "Vui lòng nhập mã cổ phiếu.")
    .max(10, "Mã cổ phiếu quá dài.")
    .transform((v) => v.toUpperCase().trim()),
  entryPrice: z.coerce.number().positive("Giá vào lệnh phải là số dương."),
  quantity: z.coerce.number().positive("Khối lượng phải là số dương."),
  stopLoss: z.coerce.number().positive("Cắt lỗ phải là số dương."),
  takeProfit: z.coerce.number().positive("Chốt lãi phải là số dương.").optional().or(z.literal("")),
  fees: z.coerce.number().min(0, "Phí không được âm.").default(0),
  notes: z.string().max(2000, "Ghi chú quá dài.").optional().default(""),
});

/**
 * Trades logged outside a scanner setup — e.g. a symbol/thesis the scanner
 * never surfaced. Requires the symbol to already be tracked (StockSymbol +
 * daily bars) so the nightly health-check job can actually monitor it; a
 * trade the system can't price would sit unwatched, defeating the whole
 * point of automated tracking.
 *
 * KHỐI LƯỢNG Ở ĐÂY KHÔNG BỊ CHẶN THEO ĐỊNH CỠ, VÀ ĐÓ LÀ CÓ CHỦ ĐÍCH.
 *
 * Bàn giao §5 ghi rõ modal này "dùng cho lệnh khớp NGOÀI hệ thống" — nó ghi lại
 * một giao dịch ĐÃ xảy ra, không phải đặt một lệnh mới. Từ chối ghi vì vượt trần
 * thanh khoản sẽ là từ chối ghi nhận sự thật: sổ lệnh mất một vị thế đang mở
 * thật, `currentPortfolioExposureVnd` tính thiếu, và mọi lệnh sau đó lại được
 * định cỡ RỘNG hơn mức đúng. Chặn ở đây làm hệ thống kém an toàn hơn, không phải
 * an toàn hơn.
 *
 * Thay vì chặn, khi khối lượng ghi vào vượt mức mà tham số rủi ro cho phép thì
 * nói thẳng điều đó trong thông báo — người dùng biết vị thế nằm ngoài chính
 * sách, còn hệ thống vẫn ghi đúng thực tế.
 */
export async function createManualTrade(
  _prevState: TradeActionState,
  formData: FormData
): Promise<TradeActionState> {
  const session = await getSession();
  if (!session) {
    return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }
  // Khoá rủi ro (ADR 0005, #29): soft halt, trần cứng, kill switch — chặn trước mọi bước khác.
  const lock = await guardRealMoneyTradeCreation(session.userId);
  if (!lock.ok) return { message: lock.message };

  const parsed = ManualTradeSchema.safeParse({
    symbol: formData.get("symbol"),
    entryPrice: formData.get("entryPrice"),
    quantity: formData.get("quantity"),
    stopLoss: formData.get("stopLoss"),
    takeProfit: formData.get("takeProfit"),
    fees: formData.get("fees"),
    notes: formData.get("notes"),
  });
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }
  const { symbol, entryPrice, quantity, stopLoss, takeProfit, fees, notes } = parsed.data;

  if (entryPrice <= stopLoss) {
    return { errors: { stopLoss: ["Cắt lỗ phải thấp hơn giá vào lệnh."] } };
  }

  const stockSymbol = await prisma.stockSymbol.findUnique({ where: { symbol } });
  if (!stockSymbol) {
    return {
      message: "Mã chưa được hệ thống theo dõi — không thể ghi lệnh (sẽ không được theo dõi sức khỏe tự động).",
    };
  }

  // Trần cứng ADR 0005 đọc TRƯỚC khi ghi (lệnh mới chưa nằm trong sổ). Lệnh tay là
  // lệnh đã khớp: không chặn, chỉ cảnh báo — cùng cách trần khối lượng ADR 0004.
  const capWarnings = await manualCapWarnings({
    userId: session.userId,
    symbol,
    exchange: stockSymbol.exchange,
    entryKvnd: entryPrice,
    stopKvnd: stopLoss,
    quantity,
  });

  const trade = await prisma.trade.create({
    data: {
      userId: session.userId,
      setupId: null,
      symbol,
      direction: "LONG",
      status: "OPEN",
      entryDate: new Date(),
      entryPrice,
      quantity,
      stopLoss,
      initialStopLoss: stopLoss,
      takeProfit: takeProfit === "" || takeProfit == null ? null : takeProfit,
      fees,
      notes: notes || null,
      // Giá lưu theo nghìn ₫/cp nên phải nhân 1.000 để `positionSize` là ĐỒNG —
      // cùng đơn vị mà đường ghi lệnh từ thiết lập đang dùng.
      positionSize: entryPrice * quantity * 1000,
    },
  });

  // Vị thế mở mới làm `currentPortfolioExposureVnd` đổi, mà F1/F2/F7 đều định cỡ
  // lệnh SAU dựa trên số đó — phải làm mới đúng như đường ghi lệnh từ thiết lập,
  // nếu không các màn kia vẫn hiện khối lượng tính trên exposure cũ.
  revalidatePath("/book");
  revalidatePath("/setups");
  revalidatePath("/dashboard");
  revalidatePath("/symbol/[symbol]", "page");

  const overLimit = await describeManualSizeOverrun({
    userId: session.userId,
    symbolId: stockSymbol.id,
    entryKVnd: entryPrice,
    stopKVnd: stopLoss,
    quantity,
  });

  return {
    success: true,
    message:
      `Đã ghi lệnh thủ công ${trade.symbol} — ${quantity.toLocaleString("vi-VN")} cp @ ${entryPrice.toLocaleString("vi-VN")} nghìn ₫.` +
      (overLimit ? ` ${overLimit}` : "") +
      (capWarnings.length > 0 ? ` ${capWarnings.join(" ")}` : ""),
  };
}

/**
 * Cảnh báo (không chặn) khi lệnh tay đã khớp làm vượt trần cứng ADR 0005. Không đủ
 * dữ liệu (chưa đặt vốn, đọc sổ hỏng) ⇒ im lặng, như `describeManualSizeOverrun`.
 */
async function manualCapWarnings(p: {
  userId: string;
  symbol: string;
  exchange: string | null;
  entryKvnd: number;
  stopKvnd: number;
  quantity: number;
}): Promise<string[]> {
  try {
    const equityVnd = await getTradingAccountEquityVnd(p.userId);
    if (equityVnd == null || !Number.isFinite(equityVnd) || equityVnd <= 0) return [];
    const caps = await checkLogTimeCaps({
      userId: p.userId,
      equityVnd,
      newTrade: {
        symbol: p.symbol,
        exchange: p.exchange,
        entryKvnd: p.entryKvnd,
        stopKvnd: p.stopKvnd,
        quantity: p.quantity,
      },
    });
    if (!caps.ok) return [];
    const over = caps.verdict.blocks.map(
      (b) => `Lưu ý: ${b.message} Lệnh vẫn được ghi vì đã khớp ngoài hệ thống.`
    );
    return [...over, ...caps.verdict.warnings];
  } catch (e) {
    console.error("[trades] manual cap check failed:", e);
    return [];
  }
}

/**
 * Câu cảnh báo khi khối lượng vừa ghi vượt mức định cỡ cho phép — hoặc `null`
 * nếu nằm trong hạn mức, hoặc nếu không đủ dữ liệu để kết luận.
 *
 * Không đủ dữ liệu ⇒ IM LẶNG, không đoán: một cảnh báo dựng trên vốn tài khoản
 * chưa đặt hay ADV không đọc được cũng là một con số bịa.
 */
async function describeManualSizeOverrun(params: {
  userId: string;
  symbolId: string;
  entryKVnd: number;
  stopKVnd: number;
  quantity: number;
}): Promise<string | null> {
  try {
    const [{ equityVnd, sizingConfig, currentPortfolioExposureVnd }, adv] = await Promise.all([
      loadPositionSizingInputs(params.userId),
      loadSymbolAdvVnd(prisma, params.symbolId, new Date()),
    ]);
    if (equityVnd == null || !Number.isFinite(equityVnd) || equityVnd <= 0) return null;
    // ADV hỏng ⇒ im lặng: một cảnh báo "vượt hạn mức" tính thiếu trần thanh
    // khoản là một cảnh báo sai, tệ hơn là không cảnh báo.
    if (!adv.ok) return null;
    const advVnd = adv.value;

    // Trừ lại chính lệnh vừa ghi: nếu không, nó tự chiếm hạn mức của chính nó.
    const exposureBefore = Math.max(
      0,
      currentPortfolioExposureVnd - params.entryKVnd * 1000 * params.quantity
    );

    const sizing = computePositionSizing({
      accountEquityVnd: equityVnd,
      maxPortfolioExposurePct: DEFAULT_MAX_PORTFOLIO_EXPOSURE_PCT,
      currentPortfolioExposureVnd: exposureBefore,
      maxPerTradeExposurePct: sizingConfig.maxPositionPct ?? DEFAULT_MAX_PER_TRADE_PCT,
      baseRiskPerTradePct: sizingConfig.riskPerTradePct ?? DEFAULT_BASE_RISK_PER_TRADE_PCT,
      quality: "B",
      entryKVnd: params.entryKVnd,
      stopKVnd: params.stopKVnd,
      liquidityCapPct: sizingConfig.liquidityCapPct ?? DEFAULT_LIQUIDITY_CAP_PCT,
      symbolAvgDailyValueVnd: advVnd,
    });
    if (!sizing.ok) return null;

    const allowed = roundDownToBoardLotShares(sizing.value.qFinalShares);
    if (!allowed.ok || params.quantity <= allowed.quantity) return null;

    return (
      `Lưu ý: khối lượng này vượt mức định cỡ cho phép (${allowed.quantity.toLocaleString("vi-VN")} cp` +
      (sizing.value.liquidityCapBinding ? ", trần thanh khoản đang chặn" : "") +
      "). Lệnh vẫn được ghi vì đây là lệnh đã khớp ngoài hệ thống — nhưng vị thế nằm ngoài chính sách rủi ro."
    );
  } catch (e) {
    console.error("[trades] manual size overrun check failed:", e);
    return null;
  }
}

// ─── Update stop loss on an open position ───

const UpdateStopSchema = z.object({
  tradeId: z.string().min(1, "Thiếu lệnh."),
  stopLoss: z.coerce.number().positive("Giá cắt lỗ phải là số dương."),
});

/**
 * Dời cắt lỗ của một vị thế đang mở.
 *
 * Giá vào, khối lượng và chốt lời giữ nguyên. Mỗi lần đổi ghi một dòng
 * `TradeStopChange` bất biến cùng giao dịch; hạ cắt lỗ (nới rủi ro) gắn cờ
 * `stopLoosenedAt`. Cho phép trailing stop bằng/cao hơn giá vào (#22); R tính theo
 * `initialStopLoss` nên không sai dấu.
 */
export async function updateTradeStopLoss(
  _prevState: TradeActionState,
  formData: FormData
): Promise<TradeActionState> {
  const session = await getSession();
  if (!session) {
    return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }

  const parsed = UpdateStopSchema.safeParse({
    tradeId: formData.get("tradeId"),
    stopLoss: formData.get("stopLoss"),
  });
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }
  const { tradeId, stopLoss } = parsed.data;

  const trade = await prisma.trade.findFirst({
    where: { id: tradeId, userId: session.userId },
    select: {
      id: true,
      symbol: true,
      status: true,
      direction: true,
      entryPrice: true,
      stopLoss: true,
      initialStopLoss: true,
    },
  });
  if (!trade) return { message: "Không tìm thấy lệnh." };
  if (trade.status !== "OPEN") {
    return { message: "Chỉ dời được cắt lỗ của lệnh đang mở." };
  }
  // Nhầm đơn vị (đồng ↔ nghìn ₫) — không phải kiểm tra "stop so với giá", xem ghi chú dưới.
  const stopUnitError = priceUnitMismatchError({
    field: "Cắt lỗ",
    entryPrice: trade.entryPrice,
    price: stopLoss,
  });
  if (stopUnitError) return { errors: { stopLoss: [stopUnitError] } };
  // Trailing stops legitimately sit at or above the entry price once the trade is
  // in profit, so there is deliberately no `stopLoss < entryPrice` check here
  // (the entry-time paths still require it). There is no latest-price sanity
  // rule on this path today either; none is invented here.
  if (trade.stopLoss != null && stopLoss === trade.stopLoss) {
    return { message: "Cắt lỗ không đổi." };
  }

  // Loosening = moving the stop AWAY from price: lower for LONG, higher for SHORT.
  // (Every creation path today logs LONG; this stays direction-aware so a SHORT
  // can never be mis-flagged the day one exists.)
  const loosening =
    trade.stopLoss != null &&
    (trade.direction === "SHORT" ? stopLoss > trade.stopLoss : stopLoss < trade.stopLoss);
  const firstStop = trade.stopLoss == null;
  const now = new Date();

  // History row and the stop move commit together or not at all.
  await prisma.$transaction(async (tx) => {
    await tx.tradeStopChange.create({
      data: {
        tradeId: trade.id,
        fromPrice: trade.stopLoss,
        toPrice: stopLoss,
        changedAt: now,
        reason: firstStop ? "INITIAL" : loosening ? "LOOSENED" : "TIGHTENED",
        isLoosening: loosening,
      },
    });
    await tx.trade.update({
      where: { id: trade.id },
      data: {
        stopLoss,
        // No initial stop yet: a legacy trade freezes the stop it is about to lose;
        // a stop-less trade (unknown risk, ADR 0005) takes the first stop entered
        // as its planned stop.
        ...(trade.initialStopLoss == null
          ? { initialStopLoss: trade.stopLoss ?? stopLoss }
          : {}),
        ...(loosening ? { stopLoosenedAt: now } : {}),
      },
    });
  });

  revalidatePath("/book");
  revalidatePath("/dashboard");

  return {
    success: true,
    message:
      `Đã cập nhật cắt lỗ ${trade.symbol} → ${stopLoss.toLocaleString("vi-VN")} ${tradePriceUnitLabel(trade.entryPrice)}.` +
      (loosening ? " Hạ cắt lỗ là nới rủi ro — lệnh bị gắn cờ vi phạm kỷ luật." : ""),
  };
}

// ─── Post-trade note on a closed trade ───

const ExitNoteSchema = z.object({
  tradeId: z.string().min(1, "Thiếu lệnh."),
  exitNote: z.string().max(2000, "Ghi chú quá dài.").default(""),
});

/** Ghi chú sau lệnh cho một lệnh đã đóng — chỉ sửa phần rút kinh nghiệm. */
export async function updateTradeExitNote(
  _prevState: TradeActionState,
  formData: FormData
): Promise<TradeActionState> {
  const session = await getSession();
  if (!session) {
    return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };
  }

  const parsed = ExitNoteSchema.safeParse({
    tradeId: formData.get("tradeId"),
    exitNote: formData.get("exitNote") ?? "",
  });
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }
  const { tradeId, exitNote } = parsed.data;

  const trade = await prisma.trade.findFirst({
    where: { id: tradeId, userId: session.userId },
    select: { id: true, symbol: true, status: true },
  });
  if (!trade) return { message: "Không tìm thấy lệnh." };
  if (trade.status !== "CLOSED") {
    return { message: "Chỉ ghi được ghi chú sau lệnh cho lệnh đã đóng." };
  }

  await prisma.trade.update({ where: { id: trade.id }, data: { exitNote } });
  revalidatePath("/book");

  return { success: true, message: `Đã lưu ghi chú sau lệnh ${trade.symbol}.` };
}
