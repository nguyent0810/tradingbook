import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { fmtSessionDate } from "@/lib/format/vn";
import { TimelineView } from "@/components/light/paper-lab/sub-views";

export const metadata: Metadata = {
  title: "Diễn biến phiên — Đấu trường mô phỏng",
};

export default async function TimelineSessionPage({
  params,
}: {
  params: Promise<{ sessionDate: string }>;
}) {
  await connection();
  const { sessionDate: raw } = await params;
  const sessionDate = new Date(raw);
  const bundle = await prisma.sessionReplayBundle.findUnique({
    where: { sessionDate },
  });

  if (!bundle) notFound();

  const data = bundle.bundleJson as {
    regime?: { gate1Level?: string; dimensions?: Record<string, string> };
    decisions?: Array<{ agentSlug: string; symbol: string; action: string; confidence: number }>;
    battles?: Array<{ symbol: string; status: string }>;
    rankings?: Array<{ agentSlug: string; rank: number; score: number }>;
  };

  const regime = data.regime
    ? [data.regime.gate1Level, ...Object.values(data.regime.dimensions ?? {})].filter(Boolean).join(" · ")
    : "";
  const decisions = data.decisions ?? [];

  return (
    <TimelineView
      sessionLabel={fmtSessionDate(sessionDate)}
      regime={regime || null}
      decisions={decisions.slice(0, 40).map((d) => ({
        agent: d.agentSlug,
        symbol: d.symbol,
        action: d.action,
        confidence: d.confidence,
      }))}
      decisionTotal={decisions.length}
      rankings={(data.rankings ?? []).map((r) => ({ agent: r.agentSlug, rank: r.rank, score: r.score }))}
    />
  );
}
