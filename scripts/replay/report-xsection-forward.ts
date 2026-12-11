/**
 * Monthly forward report for the xsection cohort (XSECTION-PREREGISTRATION.md §10).
 * Descriptive between looks; futility is evaluated only at exactly 12 / 24 counted
 * months, only for CANDIDATE H-B hypotheses (pass them with --candidates).
 *
 *   npx tsx scripts/replay/report-xsection-forward.ts --dir <registry dir> [--candidates H-B1,H-B2]
 */
import "../load-env";
import { prisma } from "../../src/lib/prisma";
import { isoDay } from "../../src/lib/replay/point-in-time-guard";
import { readXDecisions, readXOutcomes } from "../../src/lib/prospective/xsection-store";
import { type XSectionHypothesis } from "../../src/lib/prospective/xsection-recorder";
import { buildXsectionReport, formatXsectionReport } from "../../src/lib/prospective/xsection-report";

function arg(n: string): string | undefined {
  const h = process.argv.find((a) => a.startsWith(`--${n}=`));
  if (h) return h.slice(n.length + 3);
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const dir = arg("dir");
  if (!dir) {
    console.error("usage: --dir <registry dir> [--candidates H-B1,H-B2]");
    process.exit(2);
  }
  const candidates = (arg("candidates") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const c of candidates) {
    if (c !== "H-B1" && c !== "H-B2") {
      console.error(`--candidates accepts only H-B1,H-B2 (got ${c})`);
      process.exit(2);
    }
  }
  const idx = await prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX" },
    orderBy: { date: "asc" },
    select: { date: true },
  });
  const report = buildXsectionReport({
    decisions: readXDecisions(dir),
    outcomes: readXOutcomes(dir),
    indexDates: idx.map((b) => isoDay(b.date)),
    candidates: candidates as XSectionHypothesis[],
  });
  process.stdout.write(formatXsectionReport(report));
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
