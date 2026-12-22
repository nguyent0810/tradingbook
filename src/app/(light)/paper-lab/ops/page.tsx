import type { Metadata } from "next";
import { connection } from "next/server";
import { getTelemetrySummary } from "@/lib/lab/observability/telemetry";
import { prisma } from "@/lib/prisma";
import { fmtSessionStamp } from "@/lib/format/vn";
import { OpsView } from "@/components/light/paper-lab/sub-views";

export const metadata: Metadata = {
  title: "Vận hành — Đấu trường mô phỏng",
};

export default async function LabOpsPage() {
  await connection();
  const summary = await getTelemetrySummary(prisma);

  return (
    <OpsView
      eventsLast24h={summary.eventsLast24h}
      lastPaperLabRun={summary.lastPaperLabRun ? fmtSessionStamp(summary.lastPaperLabRun) : null}
      lastAnalyticsRun={summary.lastAnalyticsRun ? fmtSessionStamp(summary.lastAnalyticsRun) : null}
      jobs={summary.jobs}
    />
  );
}
