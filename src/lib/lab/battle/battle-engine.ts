import type { PrismaClient } from "@/generated/prisma/client";
import type { BattleOutcomeVerdict, PaperAgentAction } from "@/generated/prisma/client";
import { loadBarsFrom, sessionUniverseMode, type UniverseMode } from "@/lib/paper-lab/portfolio/session-prices";

const BENCHMARK_OUTPERFORM_THRESHOLD = 3;

function actionScore(action: PaperAgentAction): number {
  switch (action) {
    case "BUY":
    case "ADD":
      return 1;
    case "REDUCE":
    case "EXIT":
    case "SELL":
      return -0.5;
    default:
      return 0;
  }
}

export async function registerBattlesForSession(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<number> {
  const decisions = await prisma.agentDecision.findMany({
    where: { sessionDate, validationStatus: "VALID" },
    include: { agent: true },
  });

  const bySymbol = new Map<string, typeof decisions>();
  for (const d of decisions) {
    const list = bySymbol.get(d.symbol) ?? [];
    list.push(d);
    bySymbol.set(d.symbol, list);
  }

  let count = 0;
  for (const [symbol, decs] of bySymbol) {
    const battle = await prisma.arenaBattle.upsert({
      where: { sessionDate_symbol: { sessionDate, symbol } },
      create: { sessionDate, symbol, status: "OPEN" },
      update: {},
    });

    for (const d of decs) {
      if (d.agent.slug === "cio") continue;

      await prisma.agentDecision.update({
        where: { id: d.id },
        data: { battleId: battle.id },
      });

      const bd = await prisma.arenaBattleDecision.upsert({
        where: { decisionId: d.id },
        create: {
          battleId: battle.id,
          decisionId: d.id,
          agentId: d.agentId,
          action: d.action,
          confidence: d.confidence,
          reasoning: d.reasoningSummary,
        },
        update: {
          action: d.action,
          confidence: d.confidence,
          reasoning: d.reasoningSummary,
        },
      });

      await prisma.arenaBattleOutcome.upsert({
        where: { battleDecisionId: bd.id },
        create: {
          battleId: battle.id,
          battleDecisionId: bd.id,
          agentId: d.agentId,
          verdict: "PENDING",
        },
        update: {},
      });
    }
    count += 1;
  }
  return count;
}

/**
 * The symbol's return over the `sessions` sessions after `fromDate`, or null
 * while it is not known: no bar on the session itself, or fewer than that many
 * after it. A shorter window is not the return over `sessions`.
 */
async function forwardReturnPct(
  prisma: PrismaClient,
  symbol: string,
  fromDate: Date,
  sessions: number,
  mode: UniverseMode
): Promise<number | null> {
  const bars = await loadBarsFrom(prisma, symbol, fromDate, sessions, mode);
  if (bars.length < sessions + 1) return null;
  const start = bars[0]!.close;
  const end = bars[bars.length - 1]!.close;
  if (!(start > 0)) return null;
  return ((end / start) - 1) * 100;
}

const NO_FORWARD_RETURN = "The return over the next 5 sessions is not known yet";

/**
 * Gives the session's battles their outcomes.
 *
 * A verdict that rests on what the price did afterwards is PENDING while that
 * is not known, and its battle stays OPEN. It used to be computed with a return
 * of 0 instead, and stored as a result ("flat", "rising tape").
 */
export async function resolveBattleOutcomes(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<number> {
  const battles = await prisma.arenaBattle.findMany({
    where: { sessionDate },
    include: {
      battleDecisions: { include: { outcome: true, decision: { include: { order: true } } } },
    },
  });

  let resolved = 0;
  const mode: UniverseMode = battles.length > 0 ? await sessionUniverseMode(prisma, sessionDate) : "scan";

  for (const battle of battles) {
    const fwd5 = await forwardReturnPct(prisma, battle.symbol, sessionDate, 5, mode);
    let pending = 0;

    for (const bd of battle.battleDecisions) {
      let verdict: BattleOutcomeVerdict = "NEUTRAL";
      let rMultiple: number | null = null;
      let explanation = "";

      const decision = bd.decision;
      const order = decision.order;

      if (["BUY", "ADD"].includes(bd.action) && order?.status === "FILLED") {
        const position = await prisma.paperPosition.findFirst({
          where: {
            portfolio: { agentId: bd.agentId },
            symbol: battle.symbol,
          },
          include: { trades: true },
        });

        const closedTrade = position?.trades.find(
          (t) => t.closedSessionDate >= sessionDate
        );

        if (closedTrade) {
          rMultiple = closedTrade.rMultiple;
          verdict = (closedTrade.rMultiple ?? 0) > 0 ? "CORRECT_BUY" : "WRONG_BUY";
          explanation = `Trade closed with R=${(closedTrade.rMultiple ?? 0).toFixed(2)}`;
        } else if (position && ["OPEN", "PARTIAL"].includes(position.status)) {
          verdict = "OPEN";
          explanation = "Position still open";
        } else if (fwd5 == null) {
          verdict = "PENDING";
        } else {
          verdict = fwd5 > 0 ? "WRONG_BUY" : "CORRECT_BUY";
          explanation = `No fill; symbol ${fwd5 >= 0 ? "rose" : "fell"} ${fwd5.toFixed(1)}% over 5d`;
        }
      } else if (fwd5 == null && ["HOLD", "REDUCE", "EXIT", "SELL"].includes(bd.action)) {
        verdict = "PENDING";
      } else if (fwd5 != null && ["HOLD"].includes(bd.action)) {
        if (fwd5 > BENCHMARK_OUTPERFORM_THRESHOLD) {
          verdict = "WRONG_AVOID";
          explanation = `Held cash while symbol +${fwd5.toFixed(1)}% vs 5d`;
        } else if (fwd5 < -BENCHMARK_OUTPERFORM_THRESHOLD) {
          verdict = "CORRECT_AVOID";
          explanation = `Avoided ${fwd5.toFixed(1)}% 5d decline`;
        } else {
          verdict = "NEUTRAL";
          explanation = "Hold aligned with flat performance";
        }
      } else if (fwd5 != null && ["REDUCE", "EXIT", "SELL"].includes(bd.action)) {
        verdict = fwd5 < 0 ? "CORRECT_RISK" : "NEUTRAL";
        explanation =
          fwd5 < 0
            ? `Risk action before ${fwd5.toFixed(1)}% decline`
            : "Defensive action in rising tape";
      }

      const known = verdict !== "PENDING";
      if (!known) {
        pending += 1;
        explanation = NO_FORWARD_RETURN;
      }

      if (bd.outcome) {
        await prisma.arenaBattleOutcome.update({
          where: { id: bd.outcome.id },
          data: {
            verdict,
            rMultiple,
            forwardReturn5dPct: fwd5,
            explanation,
            resolvedAt: known ? new Date() : null,
          },
        });
        if (known) resolved += 1;
      }
    }

    await prisma.arenaBattle.update({
      where: { id: battle.id },
      data: {
        status: pending > 0 ? "OPEN" : "RESOLVED",
        benchmarkReturn5dPct: fwd5,
        resolvedAt: pending > 0 ? null : new Date(),
      },
    });
  }

  return resolved;
}

export function battleOutcomeToDisplay(verdict: BattleOutcomeVerdict): string {
  const map: Record<BattleOutcomeVerdict, string> = {
    PENDING: "PENDING",
    CORRECT_BUY: "WIN",
    WRONG_BUY: "LOSS",
    CORRECT_AVOID: "WIN",
    WRONG_AVOID: "LOSS",
    CORRECT_RISK: "WIN",
    OPEN: "OPEN",
    NEUTRAL: "N/A",
  };
  return map[verdict] ?? verdict;
}
