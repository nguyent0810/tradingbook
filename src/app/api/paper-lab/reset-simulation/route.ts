import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { isDestructiveResetAllowed } from "@/lib/paper-lab/job-guards";
import { resetSimulation } from "@/lib/paper-lab/jobs/reset-simulation";

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!isDestructiveResetAllowed(request)) {
    return NextResponse.json(
      {
        error:
          "Reset blocked in production. Set PAPER_LAB_ALLOW_RESET=true or send x-paper-lab-confirm-reset header matching PAPER_LAB_RESET_TOKEN.",
      },
      { status: 403 }
    );
  }

  const { portfoliosReset } = await resetSimulation(prisma);
  return NextResponse.json({ reset: portfoliosReset });
}

