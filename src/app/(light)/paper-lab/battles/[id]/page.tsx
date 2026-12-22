import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { BreadcrumbLabelSetter } from "@/components/breadcrumb-label-setter";
import { prisma } from "@/lib/prisma";
import { fmtSessionDate } from "@/lib/format/vn";
import { BattleDetailView } from "@/components/light/paper-lab/sub-views";
import { battleOutcomeToDisplay } from "@/lib/lab/battle/battle-engine";
import { buildDecisionExplanation } from "@/lib/paper-lab/ui/arena-copy";
import type { AgentDecisionOutput } from "@/lib/paper-lab/types/agent-decision.schema";
import type { AgentAction } from "@/lib/paper-lab/types/agent-decision.schema";

export const metadata: Metadata = {
  title: "Trận đấu — Đấu trường mô phỏng",
};

export default async function BattleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const battle = await prisma.arenaBattle.findUnique({
    where: { id },
    include: {
      battleDecisions: {
        include: { outcome: true, agent: true, decision: { include: { output: true } } },
      },
    },
  });

  if (!battle) notFound();

  const battleLabel = `${battle.sessionDate.toISOString().slice(0, 10)} — ${battle.symbol}`;

  const rows = battle.battleDecisions.map((d) => {
    const payload = d.decision.output?.payload as Partial<AgentDecisionOutput> | undefined;
    const explanation = buildDecisionExplanation({
      agentId: d.agent.slug,
      action: d.action as AgentAction,
      symbol: battle.symbol,
      reasoningSummary: d.reasoning ?? d.decision.reasoningSummary,
      payload: payload ?? null,
    });
    return {
      id: d.id,
      agent: d.agent.displayName,
      action: d.action,
      confidence: d.confidence,
      result: d.outcome ? battleOutcomeToDisplay(d.outcome.verdict) : "PENDING",
      explanation: d.outcome?.explanation ?? explanation.summary,
    };
  });

  return (
    <>
      <BreadcrumbLabelSetter label={battleLabel} />
      <BattleDetailView
        symbol={battle.symbol}
        sessionLabel={fmtSessionDate(battle.sessionDate)}
        rows={rows}
      />
    </>
  );
}
