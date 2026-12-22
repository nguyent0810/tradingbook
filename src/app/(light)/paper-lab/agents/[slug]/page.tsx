import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { BreadcrumbLabelSetter } from "@/components/breadcrumb-label-setter";
import { prisma } from "@/lib/prisma";
import { AgentProfileView } from "@/components/light/paper-lab/sub-views";
import type { AgentDnaProfile } from "@/lib/lab/types/regime";

export const metadata: Metadata = {
  title: "Hồ sơ tác tử — Đấu trường mô phỏng",
};

export default async function AgentProfilePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await connection();
  const { slug } = await params;
  const agent = await prisma.paperAgent.findUnique({
    where: { slug },
    include: {
      dnaProfiles: { orderBy: { asOfSession: "desc" }, take: 1 },
      calibration: { orderBy: { sessionDate: "desc" }, take: 1 },
      evolution: { orderBy: { sessionDate: "desc" }, take: 1 },
      setupMemory: { take: 5, orderBy: { sampleSize: "desc" } },
      promptVersions: { orderBy: { effectiveFrom: "desc" }, take: 5 },
    },
  });

  if (!agent) notFound();

  const dna = agent.dnaProfiles[0]?.profileJson as AgentDnaProfile | undefined;
  const cal = agent.calibration[0];
  const evo = agent.evolution[0];

  return (
    <>
      <BreadcrumbLabelSetter label={agent.displayName} />
      <AgentProfileView
        name={agent.displayName}
        style={agent.style}
        slug={agent.slug}
        dna={
          dna
            ? {
                avgConfidence: dna.avgConfidence,
                tradeFrequency: dna.tradeFrequency,
                specializationScore: dna.specializationScore,
                loves: dna.loves.map((l) => l.signal),
                avoids: dna.avoids.map((a) => a.signal),
              }
            : null
        }
        calibration={
          cal ? { brierScore: cal.brierScore, overconfidence: cal.overconfidence } : null
        }
        evolution={evo ? { score: evo.score, trend: String(evo.trend) } : null}
      />
    </>
  );
}
