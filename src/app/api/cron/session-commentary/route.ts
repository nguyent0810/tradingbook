import { NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/cron/authorize-cron-request";
import { prisma } from "@/lib/prisma";
import { runSessionCommentaryFromEnv } from "@/lib/commentary/run-session-commentary";

export const maxDuration = 120;

/**
 * GET — manual trigger for Nhận định phiên (#31). Not scheduled in `vercel.json`:
 * the scheduled path is the final step of `/api/cron/daily-scan`. Same
 * `CRON_SECRET` Bearer guard as every other cron. Dedupe and the daily AI budget
 * apply, so calling it repeatedly cannot run up API cost.
 */
export async function GET(request: Request) {
  const isVercel = Boolean(process.env.VERCEL);
  const auth = authorizeCronRequest(request, process.env.CRON_SECRET, isVercel);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const started = Date.now();
  const result = await runSessionCommentaryFromEnv(prisma, {
    deadlineMs: started + maxDuration * 1000 - 10_000,
  });
  if (result.status === "error") {
    return NextResponse.json({ ok: false, ...result }, { status: 500 });
  }
  return NextResponse.json({ ok: true, ...result });
}
