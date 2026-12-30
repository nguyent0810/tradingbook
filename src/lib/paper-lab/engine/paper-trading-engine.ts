import type { PrismaClient } from "@/generated/prisma/client";
import type { PaperExitReason } from "@/generated/prisma/client";
import type { AgentDecisionOutput } from "@/lib/paper-lab/types/agent-decision.schema";
import { PAPER_DEFAULT_FEE_BPS } from "@/lib/paper-lab/constants";
import {
  computeNotionalVnd,
  computeRMultipleLong,
  computeRiskAtStopVnd,
  calendarDaysBetween,
} from "@/lib/paper-lab/engine/units";
import {
  resolveFillPriceKVnd,
  simulateFeeVnd,
  validateAgentDecisionForExecution,
  type OrderValidationContext,
} from "@/lib/paper-lab/engine/order-validator";
import {
  applyBoardLotToBuyDecision,
  formatBoardLotRejectionReason,
  roundDownSellQuantity,
} from "@/lib/paper-lab/engine/board-lot";
import { isDnaEngineEnabled } from "@/lib/paper-lab/dna/dna-engine-flag";
import { getManagerDna } from "@/lib/paper-lab/dna/manager-configs";
import { computeTrailingUpdate } from "@/lib/paper-lab/engine/trailing";
import {
  buyFillBlock,
  describeFillBlock,
  sellFillBlock,
  type FillBlock,
  type SessionBar,
} from "@/lib/paper-lab/engine/fill-constraints";

export type ExecuteDecisionParams = {
  portfolioId: string;
  agentDbId: string;
  decisionDbId: string;
  decision: AgentDecisionOutput;
  sessionDate: Date;
  bar: SessionBar;
  validationCtx: OrderValidationContext;
};

export async function executeValidatedDecision(
  prisma: PrismaClient,
  params: ExecuteDecisionParams
): Promise<{ orderId: string | null; positionId: string | null; rejected: boolean; reason?: string }> {
  const existingOrder = await prisma.paperOrder.findFirst({
    where: { decisionId: params.decisionDbId },
  });
  if (existingOrder) {
    const position = await prisma.paperPosition.findFirst({
      where: {
        portfolioId: params.portfolioId,
        symbol: params.decision.symbol,
        status: { in: ["OPEN", "PARTIAL"] },
      },
    });
    return {
      orderId: existingOrder.id,
      positionId: position?.id ?? null,
      rejected: existingOrder.status === "REJECTED",
      reason: existingOrder.rejectionReason ?? undefined,
    };
  }

  const action = params.decision.action;
  let decisionForExecution = params.decision;

  if (action === "BUY" || action === "ADD") {
    // A position whose stop or target exit is waiting to be filled is for sale
    // (see markPositionsAndDetectExits). Nothing is added to it.
    const forSale = await prisma.paperPosition.findFirst({
      where: {
        portfolioId: params.portfolioId,
        symbol: params.decision.symbol,
        status: { in: ["OPEN", "PARTIAL"] },
        pendingExitReason: { not: null },
      },
    });
    if (forSale) {
      return rejectOrder(
        prisma,
        params,
        `Exit pending (${forSale.pendingExitReason}): nothing is bought into a position that is waiting to be sold`
      );
    }
    const { decision: rounded, lot } = applyBoardLotToBuyDecision(params.decision);
    if (!lot.ok) {
      return rejectOrder(
        prisma,
        params,
        formatBoardLotRejectionReason(lot)
      );
    }
    decisionForExecution = rounded;
  }

  const validation = validateAgentDecisionForExecution(
    decisionForExecution,
    params.validationCtx
  );
  if (!validation.ok) {
    await prisma.agentDecision.update({
      where: { id: params.decisionDbId },
      data: {
        validationStatus: "INVALID",
        validationErrors: validation.reasons,
      },
    });
    const order = await prisma.paperOrder.create({
      data: {
        portfolioId: params.portfolioId,
        decisionId: params.decisionDbId,
        symbol: params.decision.symbol,
        side: "BUY",
        quantity: decisionForExecution.quantity ?? 0,
        priceKvnd: decisionForExecution.entry_price ?? 0,
        status: "REJECTED",
        rejectionReason: validation.reasons.join("; "),
        sessionDate: params.sessionDate,
      },
    });
    return { orderId: order.id, positionId: null, rejected: true, reason: validation.reasons.join("; ") };
  }

  if (action === "BUY" || action === "ADD") {
    const quantity = decisionForExecution.quantity ?? 0;
    const block = buyFillBlock(params.bar, quantity);
    if (block) return rejectOrder(prisma, params, describeFillBlock(block, params.bar, quantity));
    return openOrAddPosition(prisma, { ...params, decision: decisionForExecution });
  }

  if (action === "EXIT" || action === "REDUCE" || action === "SELL") {
    return closeOrReducePosition(prisma, { ...params, decision: decisionForExecution });
  }

  return { orderId: null, positionId: null, rejected: true, reason: "Unsupported action" };
}

/**
 * Thrown inside a sale's transaction when the position is no longer what was
 * read (closed, or its quantity changed). Throwing rolls the transaction back,
 * cash credit included.
 *
 * Why the credit comes before the claim: every fill writes two rows, the
 * portfolio's and the position's. A buy takes the portfolio first (its cash
 * debit). If a sale took the position first, a buy that adds to a position and
 * a sale of that same position, running at once, could each hold the row the
 * other needs and deadlock. So every fill takes the portfolio row first and
 * the position row second. The credit is an increment: it never writes a
 * balance read earlier.
 */
class PositionChanged extends Error {
  constructor() {
    super("Position changed before the sale was recorded");
    this.name = "PositionChanged";
  }
}

function positionChangedAs<T>(value: T) {
  return (error: unknown): T => {
    if (error instanceof PositionChanged) return value;
    throw error;
  };
}

type ExitLevels = {
  pendingExitReason: PaperExitReason | null;
  stopLossKvnd: number;
  trailingStopKvnd: number | null;
  takeProfitKvnd: number;
};

/**
 * The exit a session's bar makes due for a position held through that whole
 * session with these levels, or null.
 */
function exitDueOnBar(
  levels: ExitLevels,
  bar: SessionBar,
  dnaEnabled: boolean
): { reason: PaperExitReason; priceKvnd: number } | null {
  // With trailing on, the stored (prior) trailing stop: the trail computed
  // from this bar is written only after the exit is decided.
  const stop = dnaEnabled
    ? Math.max(levels.stopLossKvnd, levels.trailingStopKvnd ?? levels.stopLossKvnd)
    : levels.stopLossKvnd;
  // Due since an earlier session: sold at this close.
  if (levels.pendingExitReason) return { reason: levels.pendingExitReason, priceKvnd: bar.close };
  // The open is the first price of the session. Opened at or below the
  // stop: the stop order fills there, at min(stop, open), not at a stop
  // price that never traded. Opened at or above the target: the target
  // fills there, at max(target, open).
  const open = bar.open != null && bar.open > 0 ? bar.open : null;
  if (open != null && open <= stop) return { reason: "STOP_LOSS_HIT", priceKvnd: open };
  if (open != null && open >= levels.takeProfitKvnd) return { reason: "TAKE_PROFIT_HIT", priceKvnd: open };
  if (bar.low <= stop) return { reason: "STOP_LOSS_HIT", priceKvnd: stop };
  if (bar.high >= levels.takeProfitKvnd) return { reason: "TAKE_PROFIT_HIT", priceKvnd: levels.takeProfitKvnd };
  return null;
}

/** Trail and excursion figures of a position held through the session, to store for the next one. */
function trailAfterBar(
  pos: {
    avgEntryKvnd: number;
    stopLossKvnd: number;
    initialRiskPerShareKvnd: number | null;
    highWaterMarkKvnd: number | null;
    trailingStopKvnd: number | null;
    maxFavorableExcursionKvnd: number;
    maxAdverseExcursionKvnd: number;
  },
  agentSlug: string,
  bar: SessionBar
) {
  const dna = getManagerDna(agentSlug);
  const t = computeTrailingUpdate({
    avgEntryKvnd: pos.avgEntryKvnd,
    stopLossKvnd: pos.stopLossKvnd,
    initialRiskPerShareKvnd: pos.initialRiskPerShareKvnd,
    highWaterMarkKvnd: pos.highWaterMarkKvnd,
    trailingStopKvnd: pos.trailingStopKvnd,
    maxFavorableExcursionKvnd: pos.maxFavorableExcursionKvnd,
    maxAdverseExcursionKvnd: pos.maxAdverseExcursionKvnd,
    bar,
    trailingEnabled: dna?.position.trailing.enabled ?? false,
    breakevenAtR: dna?.position.trailing.breakevenAtR ?? null,
  });
  return {
    highWaterMarkKvnd: t.highWaterMarkKvnd,
    maxFavorableExcursionKvnd: t.maxFavorableExcursionKvnd,
    maxAdverseExcursionKvnd: t.maxAdverseExcursionKvnd,
    trailingStopKvnd: t.trailingStopKvnd,
  };
}

function alreadyChecked(pos: { lastMarkedSession: Date | null }, sessionDate: Date): boolean {
  return pos.lastMarkedSession != null && pos.lastMarkedSession.getTime() >= sessionDate.getTime();
}

/** Thrown inside an add's transaction: the shares already held are to be sold, so none are bought. */
class AddRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddRefused";
  }
}

/**
 * An add replaces the position's entry, stop and target, and it is bought at the
 * session's close. The shares already held were there all session, so this is
 * the session's check of the position, made on the levels it had BEFORE the add;
 * the close-out then passes over it. The new levels meet a price for the first
 * time on the next session.
 *
 * Returns what to store with the add. Throws AddRefused when the session has
 * already taken the old shares out (close-out sells them at their level), or has
 * raised their trail to the price of the add or above it (they are sold at the
 * next open, and the new shares would be with them).
 */
async function checkHoldingBeforeAdd(
  tx: Pick<PrismaClient, "paperPortfolio">,
  existing: ExitLevels & Parameters<typeof trailAfterBar>[0] & { openedAt: Date; lastMarkedSession: Date | null },
  params: { portfolioId: string; sessionDate: Date; bar: SessionBar },
  fillKvnd: number
) {
  const dnaEnabled = isDnaEngineEnabled();
  // The high-water mark starts again from the add: a high from before it, set
  // against the new entry and risk, would raise the trail to a price the new
  // shares never saw. The trail earned so far is kept; it is never lowered.
  const restart = dnaEnabled ? { highWaterMarkKvnd: fillKvnd } : {};
  if (
    existing.openedAt.getTime() >= params.sessionDate.getTime() ||
    alreadyChecked(existing, params.sessionDate)
  ) {
    return restart;
  }

  const due = exitDueOnBar(existing, params.bar, dnaEnabled);
  if (due) {
    throw new AddRefused(`Exit due this session (${due.reason}): nothing is bought into a position that is to be sold`);
  }
  if (!dnaEnabled) return { lastMarkedSession: params.sessionDate };

  const { agent } = await tx.paperPortfolio.findUniqueOrThrow({
    where: { id: params.portfolioId },
    select: { agent: { select: { slug: true } } },
  });
  const trail = trailAfterBar(existing, agent.slug, params.bar);
  if (trail.trailingStopKvnd >= fillKvnd) {
    throw new AddRefused("Trailing stop at or above the price: nothing is bought into a position that is sold at the next open");
  }
  return { ...trail, ...restart, lastMarkedSession: params.sessionDate };
}

async function openOrAddPosition(
  prisma: PrismaClient,
  params: ExecuteDecisionParams
) {
  const { decision, portfolioId, decisionDbId, sessionDate, bar } = params;
  const entry = decision.entry_price!;
  const stop = decision.stop_loss!;
  const tp = decision.take_profit!;
  const qty = decision.quantity!;
  const { fillKVnd } = resolveFillPriceKVnd({
    orderPriceKVnd: entry,
    barLowKVnd: bar.low,
    barHighKVnd: bar.high,
    barCloseKVnd: bar.close,
  });
  const notional = computeNotionalVnd(fillKVnd, qty);
  const fees = simulateFeeVnd(notional, PAPER_DEFAULT_FEE_BPS);

  const cost = BigInt(notional + fees);

  // A buy is one unit of work: the cash debit, the order, the position and the
  // decision's status land together or not at all. Before this, a failure
  // between the writes left a FILLED order with the cash already gone and no
  // position to show for it.
  //
  // The cash is taken first, with a conditional decrement: the balance is
  // checked by the same statement that lowers it, so two buys of one portfolio
  // cannot both spend the same money.
  const filled = await prisma.$transaction(async (tx) => {
    const debited = await tx.paperPortfolio.updateMany({
      where: { id: portfolioId, cashVnd: { gte: cost } },
      data: { cashVnd: { decrement: cost } },
    });
    if (debited.count === 0) return null;

    const order = await tx.paperOrder.create({
      data: {
        portfolioId,
        decisionId: decisionDbId,
        symbol: decision.symbol,
        side: "BUY",
        quantity: qty,
        priceKvnd: fillKVnd,
        status: "FILLED",
        sessionDate,
        filledAt: new Date(),
        feesVnd: BigInt(fees),
      },
    });

    const existing = await tx.paperPosition.findFirst({
      where: {
        portfolioId,
        symbol: decision.symbol,
        status: { in: ["OPEN", "PARTIAL"] },
      },
    });

    let positionId: string;
    if (existing && params.decision.action === "ADD") {
      const newQty = existing.quantity + qty;
      const avgEntry =
        (existing.avgEntryKvnd * existing.quantity + fillKVnd * qty) / newQty;
      const checked = await checkHoldingBeforeAdd(tx, existing, params, fillKVnd);
      const updated = await tx.paperPosition.update({
        where: { id: existing.id },
        data: {
          ...checked,
          quantity: newQty,
          avgEntryKvnd: avgEntry,
          stopLossKvnd: stop,
          takeProfitKvnd: tp,
          riskAmountVnd: BigInt(computeRiskAtStopVnd(avgEntry, stop, newQty)),
          status: "OPEN",
          // Phase 4: pyramiding bookkeeping (only ever reached via an ADD decision).
          addsCount: { increment: 1 },
          initialRiskPerShareKvnd: Math.max(avgEntry - stop, 0),
        },
      });
      positionId = updated.id;
    } else {
      const created = await tx.paperPosition.create({
        data: {
          portfolioId,
          symbol: decision.symbol,
          quantity: qty,
          avgEntryKvnd: fillKVnd,
          stopLossKvnd: stop,
          takeProfitKvnd: tp,
          riskAmountVnd: BigInt(computeRiskAtStopVnd(fillKVnd, stop, qty)),
          status: "OPEN",
          // Phase 0.5 contract: initialize lifecycle. Never transitioned yet.
          lifecycle: "OPEN",
          // Phase 0: initialize position-management state on open. Trailing/add/
          // partial EXECUTION is deferred; these are seed values only.
          highWaterMarkKvnd: fillKVnd,
          trailingStopKvnd: stop,
          initialRiskPerShareKvnd: Math.max(fillKVnd - stop, 0),
          addsCount: 0,
          partialsCount: 0,
          maxFavorableExcursionKvnd: 0,
          maxAdverseExcursionKvnd: 0,
          openedAt: sessionDate,
          entryDecisionId: decisionDbId,
        },
      });
      positionId = created.id;
    }

    await tx.agentDecision.update({
      where: { id: decisionDbId },
      data: { validationStatus: "VALID" },
    });

    return { orderId: order.id, positionId };
  }).catch((error: unknown) => {
    if (error instanceof AddRefused) return error;
    throw error;
  });

  if (filled instanceof AddRefused) return rejectOrder(prisma, params, filled.message);
  if (!filled) {
    return rejectOrder(prisma, params, "Insufficient cash after fees");
  }

  return { orderId: filled.orderId, positionId: filled.positionId, rejected: false };
}

async function closeOrReducePosition(
  prisma: PrismaClient,
  params: ExecuteDecisionParams
) {
  const { portfolioId, decisionDbId, sessionDate, bar, decision } = params;
  const position = await prisma.paperPosition.findFirst({
    where: {
      portfolioId,
      symbol: decision.symbol,
      status: { in: ["OPEN", "PARTIAL"] },
    },
  });

  if (!position) {
    return rejectOrder(prisma, params, "No open position");
  }

  // Phase 4: REDUCE honors the decision's requested sell quantity (from the
  // manager's reduceFraction) when provided; legacy REDUCE (quantity null) keeps
  // the historical half-sell behavior.
  const reduceQtyRaw =
    decision.action === "REDUCE"
      ? Math.max(1, Math.min(position.quantity, decision.quantity ?? Math.floor(position.quantity / 2)))
      : position.quantity;

  // An exit sells the whole holding, odd lot included: a price adjustment can
  // leave 625 shares, and rounded down to 600 the last 25 could never be sold
  // (below one lot, every later order for them was refused). Only a part sale
  // is held to the board lot.
  let reduceQty = position.quantity;
  if (decision.action === "REDUCE") {
    const sellLot = roundDownSellQuantity(reduceQtyRaw);
    if (!sellLot.ok) {
      return rejectOrder(prisma, params, formatBoardLotRejectionReason(sellLot));
    }
    reduceQty = sellLot.quantity;
  }

  // The agent's exit is not filled today; nothing is carried over. An agent
  // whose reason to sell still holds decides the same again next session.
  const block = sellFillBlock(bar, reduceQty);
  if (block) {
    return rejectOrder(prisma, params, describeFillBlock(block, bar, reduceQty), {
      side: "SELL",
      quantity: reduceQty,
      priceKvnd: bar.close,
    });
  }

  const { fillKVnd } = resolveFillPriceKVnd({
    orderPriceKVnd: bar.close,
    barLowKVnd: bar.low,
    barHighKVnd: bar.high,
    barCloseKVnd: bar.close,
  });

  const notional = computeNotionalVnd(fillKVnd, reduceQty);
  const fees = simulateFeeVnd(notional, PAPER_DEFAULT_FEE_BPS);
  const realized = Math.round(
    (fillKVnd - position.avgEntryKvnd) * 1000 * reduceQty - fees
  );

  // A position already due to leave on its stop or target keeps that reason:
  // the agent's own sale of it is the same exit getting filled, in part or whole.
  const exitReason: PaperExitReason = position.pendingExitReason ?? "AGENT_EXIT";
  const rMult = computeRMultipleLong(position.avgEntryKvnd, fillKVnd, position.stopLossKvnd);
  const remaining = position.quantity - reduceQty;

  // The sale is one unit of work: the order, the cash credit, the trade row and
  // the position change land together or not at all. The position is claimed
  // first, against the quantity read above, so a second writer that got there
  // first leaves this one with nothing to do rather than a second credit.
  const orderId = await prisma
    .$transaction(async (tx) => {
    // Portfolio row first, position row second: the order every fill takes its
    // locks in (see PositionChanged).
    await tx.paperPortfolio.update({
      where: { id: portfolioId },
      data: { cashVnd: { increment: BigInt(notional - fees) } },
    });

    const claimed = await tx.paperPosition.updateMany({
      where: {
        id: position.id,
        status: { in: ["OPEN", "PARTIAL"] },
        quantity: position.quantity,
      },
      data:
        remaining <= 0
          ? { quantity: 0, status: "CLOSED", closedAt: sessionDate, pendingExitReason: null, pendingExitSince: null }
          : {
              quantity: remaining,
              status: "PARTIAL",
              // Open risk is for the shares still held, not for those just sold.
              riskAmountVnd: BigInt(computeRiskAtStopVnd(position.avgEntryKvnd, position.stopLossKvnd, remaining)),
              // Phase 4: count partial-profit reductions (inert for legacy positions).
              ...(decision.action === "REDUCE" ? { partialsCount: { increment: 1 } } : {}),
            },
    });
    if (claimed.count === 0) throw new PositionChanged();

    const order = await tx.paperOrder.create({
      data: {
        portfolioId,
        decisionId: decisionDbId,
        symbol: decision.symbol,
        side: "SELL",
        quantity: reduceQty,
        priceKvnd: fillKVnd,
        status: "FILLED",
        sessionDate,
        filledAt: new Date(),
        feesVnd: BigInt(fees),
      },
    });

    await tx.paperTrade.create({
      data: {
        positionId: position.id,
        exitReason,
        quantity: reduceQty,
        entryKvnd: position.avgEntryKvnd,
        exitKvnd: fillKVnd,
        realizedPnlVnd: BigInt(realized),
        rMultiple: rMult,
        holdingDays: calendarDaysBetween(position.openedAt, sessionDate),
        closedSessionDate: sessionDate,
      },
    });

    await tx.agentDecision.update({
      where: { id: decisionDbId },
      data: { validationStatus: "VALID" },
    });

    return order.id;
    })
    .catch(positionChangedAs(null));

  if (orderId == null) {
    return rejectOrder(prisma, params, "Position changed before the sale was recorded");
  }

  return { orderId, positionId: position.id, rejected: false };
}

async function rejectOrder(
  prisma: PrismaClient,
  params: ExecuteDecisionParams,
  reason: string,
  /** What the refused order was, when it was not the decision's own buy. */
  as?: { side: "BUY" | "SELL"; quantity: number; priceKvnd: number }
) {
  await prisma.agentDecision.update({
    where: { id: params.decisionDbId },
    data: { validationStatus: "INVALID", validationErrors: [reason] },
  });
  const order = await prisma.paperOrder.create({
    data: {
      portfolioId: params.portfolioId,
      decisionId: params.decisionDbId,
      symbol: params.decision.symbol,
      side: as?.side ?? "BUY",
      quantity: as?.quantity ?? params.decision.quantity ?? 0,
      priceKvnd: as?.priceKvnd ?? params.decision.entry_price ?? 0,
      status: "REJECTED",
      rejectionReason: reason,
      sessionDate: params.sessionDate,
    },
  });
  return { orderId: order.id, positionId: null, rejected: true, reason };
}

/** An exit that was due on a session and could not be filled on it. */
export type BlockedExit = {
  agentSlug: string;
  symbol: string;
  positionId: string;
  reason: PaperExitReason;
  block: FillBlock;
  /** The first session the exit was due on. */
  dueSince: string;
};

/**
 * Checks every open position against the session's bar: raises trailing stops,
 * and sells what hit its stop or target.
 *
 * A position bought on this session is not checked: it was bought at the close,
 * so the bar's open, high and low are prices from before it. It is only marked,
 * and its high-water mark, trail and excursions start at the price it was bought
 * at. A position added to on this session was checked by the add, on the levels
 * it had before it (checkHoldingBeforeAdd).
 *
 * An exit the session's trading does not allow (the session closed at the
 * floor, or the holding is more than a tenth of the matched volume) is not
 * filled. It is written on the position (`pendingExitReason`,
 * `pendingExitSince`) and tried again on every following session, whatever the
 * price does meanwhile: the stop was hit, the shares are for sale. It then
 * sells at that session's close, because the level that triggered it is gone.
 */
export async function markPositionsAndDetectExits(
  prisma: PrismaClient,
  sessionDate: Date,
  marks: Map<string, SessionBar>,
  /** Receives one line per exit that was due and could not be written. */
  issues?: string[],
  /** Receives every exit that was due and that the session did not allow. */
  blocked?: BlockedExit[],
  options?: {
    /**
     * Positions the session must not touch: not checked, not sold, not marked
     * (corporate-actions.ts, `notAdjusted`: still in the price of before an
     * adjustment the session's bar already contains).
     */
    skipPositionIds?: ReadonlySet<string>;
    /**
     * "pending": only positions whose exit was due on an earlier session and
     * could not be filled. The session calls this BEFORE its agents decide, so
     * an agent never adds to, or re-labels the sale of, a position that is
     * already for sale; the close-out call then finds them marked and passes over them.
     */
    only?: "pending";
  }
): Promise<number> {
  const dnaEnabled = isDnaEngineEnabled();
  const open = await prisma.paperPosition.findMany({
    // A position opened after this session did not exist on its bar.
    where: { status: { in: ["OPEN", "PARTIAL"] }, openedAt: { lte: sessionDate } },
    include: { portfolio: { include: { agent: true } } },
  });

  let closedCount = 0;
  /** Marked for this session with nothing else to write (no trail, no exit). */
  const markedOnly: string[] = [];

  for (const pos of open) {
    // One check per position per session. Repeating it (a resumed run, the
    // manual mark-to-market route) would, with trailing on, raise the trail
    // from this bar and then test the same bar's low against the raised stop.
    if (alreadyChecked(pos, sessionDate)) continue;
    if (options?.skipPositionIds?.has(pos.id)) continue;
    if (options?.only === "pending" && !pos.pendingExitReason) continue;
    const bar = marks.get(pos.symbol);
    if (!bar) continue;
    if (pos.openedAt.getTime() >= sessionDate.getTime()) {
      markedOnly.push(pos.id);
      continue;
    }

    // Phase 4 (flag-gated): trailing-stop maintenance + MFE/MAE/high-water update.
    // Uses only the current session bar (no lookahead). Legacy path (flag off)
    // keeps the original static stop/target behavior untouched.
    //
    // Exit detection uses the PRIOR trailing stop, so a trail raised from this
    // bar's high can never stop the position out on the same bar's low.
    /** To store for the next session (trailing on). */
    const trail = dnaEnabled ? trailAfterBar(pos, pos.portfolio.agent.slug, bar) : null;

    const due = exitDueOnBar(pos, bar, dnaEnabled);
    const exitReason: PaperExitReason | null = due?.reason ?? null;
    const exitKVnd = due?.priceKvnd ?? bar.close;

    if (!exitReason) {
      if (trail) {
        // The raised trail, the excursions and the "marked" stamp in one write:
        // a position is never left with a moved trail and no stamp.
        await prisma.paperPosition.update({
          where: { id: pos.id },
          data: { ...trail, lastMarkedSession: sessionDate },
        });
      } else {
        markedOnly.push(pos.id);
      }
      continue;
    }

    const reason: PaperExitReason = exitReason;
    const exitPrice = exitKVnd;

    const block = sellFillBlock(bar, pos.quantity);
    if (block) {
      const dueSince = pos.pendingExitSince ?? sessionDate;
      // Same single write as a position that is only marked: the trail, the
      // stamp and the pending exit together.
      await prisma.paperPosition.update({
        where: { id: pos.id },
        data: {
          ...(trail ?? {}),
          lastMarkedSession: sessionDate,
          pendingExitReason: reason,
          pendingExitSince: dueSince,
        },
      });
      blocked?.push({
        agentSlug: pos.portfolio.agent.slug,
        symbol: pos.symbol,
        positionId: pos.id,
        reason,
        block,
        dueSince: dueSince.toISOString().slice(0, 10),
      });
      continue;
    }

    // One exit is one unit of work: close the position, record the order,
    // credit the cash and write the trade together or not at all.
    //
    // The cash credit is an increment. `pos.portfolio.cashVnd` was read once,
    // before the loop; writing "that balance + proceeds" meant the second exit
    // of the same portfolio in one run overwrote the first one's credit.
    //
    // The position is claimed first, only while still open AND still holding
    // the quantity read before the loop: the order, the proceeds and the trade
    // below are all computed from that quantity. Without the quantity in the
    // claim, an agent's REDUCE landing in between would leave this exit selling,
    // and being paid for, shares that were already sold. A position that changed
    // is read again and sold once more as it then stands (see below).
    const sell = (
      holding: { quantity: number; avgEntryKvnd: number; stopLossKvnd: number },
      exit: { reason: PaperExitReason; priceKvnd: number }
    ): Promise<boolean> => {
      const { reason, priceKvnd: exitPrice } = exit;
      const notional = computeNotionalVnd(exitPrice, holding.quantity);
      const fees = simulateFeeVnd(notional, PAPER_DEFAULT_FEE_BPS);
      const realized = Math.round(
        (exitPrice - holding.avgEntryKvnd) * 1000 * holding.quantity - fees
      );
      return prisma
      .$transaction(async (tx) => {
      // Portfolio row first, position row second (see PositionChanged).
      await tx.paperPortfolio.update({
        where: { id: pos.portfolioId },
        data: { cashVnd: { increment: BigInt(notional - fees) } },
      });

      const claimed = await tx.paperPosition.updateMany({
        where: { id: pos.id, status: { in: ["OPEN", "PARTIAL"] }, quantity: holding.quantity },
        data: {
          status: "CLOSED",
          closedAt: sessionDate,
          quantity: 0,
          lastMarkedSession: sessionDate,
          // With trailing on, the bar's excursions are stored with the exit, so
          // the stamp is only ever written together with the exit itself.
          ...(trail ?? {}),
        },
      });
      if (claimed.count === 0) throw new PositionChanged();

      await tx.paperOrder.create({
        data: {
          portfolioId: pos.portfolioId,
          symbol: pos.symbol,
          side: "SELL",
          quantity: holding.quantity,
          priceKvnd: exitPrice,
          status: "FILLED",
          sessionDate,
          filledAt: new Date(),
          feesVnd: BigInt(fees),
        },
      });

      await tx.paperTrade.create({
        data: {
          positionId: pos.id,
          exitReason: reason,
          quantity: holding.quantity,
          entryKvnd: holding.avgEntryKvnd,
          exitKvnd: exitPrice,
          realizedPnlVnd: BigInt(realized),
          rMultiple: computeRMultipleLong(holding.avgEntryKvnd, exitPrice, holding.stopLossKvnd),
          holdingDays: calendarDaysBetween(pos.openedAt, sessionDate),
          closedSessionDate: sessionDate,
        },
      });

      return true;
      })
      .catch(positionChangedAs(false));
    };

    // If the holding changed between the read and the sale (an agent's REDUCE or
    // ADD), it is read again and the exit is decided again on what it now is:
    // its quantity and average entry, AND its stop and target, which an ADD may
    // have moved. Selling on the levels read before the change would close a
    // position at a stop it no longer has. Leaving it for "the next pass" meant
    // the rest of the position missed this session's stop while the session
    // was still recorded as completed.
    let closed = await sell(pos, { reason, priceKvnd: exitPrice });
    if (!closed) {
      const current = await prisma.paperPosition.findFirst({
        where: { id: pos.id, status: { in: ["OPEN", "PARTIAL"] } },
        select: {
          quantity: true,
          avgEntryKvnd: true,
          stopLossKvnd: true,
          takeProfitKvnd: true,
          trailingStopKvnd: true,
          pendingExitReason: true,
          pendingExitSince: true,
          lastMarkedSession: true,
        },
      });
      // Null: someone else closed it in the meantime. Nothing is owed.
      if (current && alreadyChecked(current, sessionDate)) {
        // An add landed and checked the position itself; its new levels are not
        // for this bar.
        issues?.push(
          `${pos.portfolio.agent.slug}: ${reason} exit of ${pos.symbol} not made, the position was checked and changed while it was being sold`
        );
      } else if (current) {
        const again = exitDueOnBar(current, bar, dnaEnabled);
        const blockedNow = again ? sellFillBlock(bar, current.quantity) : null;
        if (!again) {
          // With its new levels this bar does not take the position out. It is
          // marked for the session and stays open; said out loud, because an
          // exit that was due a moment ago is not being made.
          await prisma.paperPosition.update({
            where: { id: pos.id },
            data: { lastMarkedSession: sessionDate },
          });
          issues?.push(
            `${pos.portfolio.agent.slug}: ${reason} exit of ${pos.symbol} not made, its stop and target changed while it was being sold and this session's bar does not reach the new ones`
          );
        } else if (blockedNow) {
          const dueSince = current.pendingExitSince ?? sessionDate;
          await prisma.paperPosition.update({
            where: { id: pos.id },
            data: { lastMarkedSession: sessionDate, pendingExitReason: again.reason, pendingExitSince: dueSince },
          });
          blocked?.push({
            agentSlug: pos.portfolio.agent.slug,
            symbol: pos.symbol,
            positionId: pos.id,
            reason: again.reason,
            block: blockedNow,
            dueSince: dueSince.toISOString().slice(0, 10),
          });
        } else {
          closed = await sell(current, again);
          if (!closed) {
            issues?.push(
              `${pos.portfolio.agent.slug}: ${again.reason} exit of ${pos.symbol} not written, the position changed twice while it was being sold`
            );
          }
        }
      }
    }

    if (closed) closedCount += 1;
  }

  if (markedOnly.length > 0) {
    await prisma.paperPosition.updateMany({
      where: { id: { in: markedOnly } },
      data: { lastMarkedSession: sessionDate },
    });
  }

  return closedCount;
}
