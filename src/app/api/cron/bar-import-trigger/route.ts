import { NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/cron/authorize-cron-request";
import { dispatchBarImport, readBarImportDispatchConfig } from "@/lib/cron/dispatch-bar-import";

export const maxDuration = 30;

/**
 * GET — Vercel Cron starts the "Production bar import" GitHub Actions workflow
 * on time (see `src/lib/cron/dispatch-bar-import.ts` for why). It only asks
 * GitHub to start the run; the import, the daily scan and the prospective
 * recorder still happen in GitHub Actions. Same `CRON_SECRET` Bearer guard as
 * every other cron.
 */
export async function GET(request: Request) {
  const isVercel = Boolean(process.env.VERCEL);
  const auth = authorizeCronRequest(request, process.env.CRON_SECRET, isVercel);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const cfg = readBarImportDispatchConfig(process.env);
  if (!cfg.ok) {
    return NextResponse.json({ ok: false, error: cfg.error }, { status: 500 });
  }

  const result = await dispatchBarImport(
    cfg.config,
    (url, init) => fetch(url, { ...init, cache: "no-store" }),
    AbortSignal.timeout(20_000)
  );
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 502 });
  }
  return NextResponse.json({ ok: true, dispatched: true, repo: cfg.config.repo, ref: cfg.config.ref });
}
