/**
 * What the free universe would show each agent on one session, and what each
 * would decide. READS ONLY: no decision, order, position or log row is written,
 * and the session ledger is not touched.
 *
 *   npx tsx scripts/paper-lab-free-universe-preview.ts --session-date 2026-12-21
 *
 * Use it after market_daily_bars is loaded and before PAPER_LAB_FREE_UNIVERSE is
 * turned on, to see real candidates, orders and timings against the database.
 *
 * It differs from the job in three ways: no rotation pass, every decision is
 * looked at on its own (the job stops buying at the day's limit of new
 * positions), and the regime it reads is the stored one (the job classifies
 * the session first; with no stored snapshot the trend regime is absent here).
 * On a session the job has already finished, the positions and cash are not
 * those the agents decided on. They are the ones on record NOW, whichever
 * session is previewed: after the newest finished session, and with whatever a
 * session begun after it has traded so far. The closed trades include those of
 * the session itself. `sessionAlreadyProcessed` in the output
 * says so.
 * The Gate 1 and trend switches of the environment apply as they would in the job.
 *
 * Exit codes: 0 printed, 1 error, 3 the session's bars are not in market_daily_bars.
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import { parseSessionDateUtc } from "../src/lib/market/session-date";
import { PAPER_INITIAL_CAPITAL_VND } from "../src/lib/paper-lab/constants";
import { evaluateManager } from "../src/lib/paper-lab/dna/evaluate-manager";
import { getManagerDna } from "../src/lib/paper-lab/dna/manager-configs";
import { buildManagerStateSnapshot } from "../src/lib/paper-lab/dna/manager-state";
import { paperLabMarketGates } from "../src/lib/paper-lab/dna/market-gates";
import { loadMarketMemory } from "../src/lib/paper-lab/dna/market-memory-store";
import { applyBoardLotToBuyDecision } from "../src/lib/paper-lab/engine/board-lot";
import { buyFillBlock } from "../src/lib/paper-lab/engine/fill-constraints";
import {
  buildAgentSessionView,
  loadFreeUniverseSession,
  marketBarCoverage,
  scannerViewFor,
} from "../src/lib/paper-lab/free-universe/free-universe-session";
import { arg } from "./lib/market-bars-io";

async function main(): Promise<number> {
  const session = arg("session-date");
  if (!session) {
    console.error("usage: paper-lab-free-universe-preview.ts --session-date YYYY-MM-DD");
    return 1;
  }
  const sessionDate = parseSessionDateUtc(session);
  console.error(`[free-universe-preview] database: ${describeDatabaseUrl()} (read only: nothing is written)`);

  const coverage = await marketBarCoverage(prisma, sessionDate);
  if (!coverage.ok) {
    console.error(`Not previewed: ${coverage.detail}`);
    return 3;
  }

  const t0 = Date.now();
  const loaded = await loadFreeUniverseSession(prisma, sessionDate);
  const loadMs = Date.now() - t0;
  const memory = (await loadMarketMemory(prisma, sessionDate)) ?? undefined;

  const processed =
    (await prisma.paperLabSessionRun.findUnique({ where: { sessionDate }, select: { status: true } }))?.status === "COMPLETED";
  const newest = async (status: "COMPLETED" | "STARTED") =>
    (
      await prisma.paperLabSessionRun.findFirst({ where: { status }, orderBy: { sessionDate: "desc" }, select: { sessionDate: true } })
    )?.sessionDate.toISOString().slice(0, 10);
  const newestFinished = await newest("COMPLETED");
  const unfinished = await newest("STARTED");

  const agents = await prisma.paperAgent.findMany({
    where: { active: true, slug: { not: "cio" } },
    include: { portfolio: true },
    orderBy: { slug: "asc" },
  });

  const out = [];
  for (const agent of agents) {
    const dna = getManagerDna(agent.slug);
    if (!agent.portfolio || !dna) continue;
    const view = await buildAgentSessionView(prisma, loaded, {
      id: agent.id,
      slug: agent.slug,
      portfolioId: agent.portfolio.id,
    });
    const state = await buildManagerStateSnapshot(
      prisma,
      agent.id,
      sessionDate,
      view.bundles[0]?.portfolioState.navVnd ?? PAPER_INITIAL_CAPITAL_VND
    );
    out.push({
      agent: agent.slug,
      qualifying: view.qualifying,
      fillable: view.fillable,
      heldWithoutBar: view.heldWithoutScreen,
      symbols: view.bundles.map((bundle) => {
        const decision = evaluateManager({ bundle, dna, state, sessionDate: session, memory });
        const rank = view.ranked.get(bundle.symbol);
        const scanner = scannerViewFor(loaded, bundle.symbol, rank);
        const quantity = decision.action === "BUY" || decision.action === "ADD"
          ? (applyBoardLotToBuyDecision(decision).decision.quantity ?? 0)
          : null;
        const bar = loaded.bars.get(bundle.symbol);
        return {
          symbol: bundle.symbol,
          floor: scanner?.floor,
          held: bundle.existingPosition != null,
          rank: rank?.rank ?? null,
          rankKeys: rank?.keys ?? [],
          action: decision.action,
          reasonCodes: decision.reason_codes,
          quantity,
          entry: decision.entry_price,
          stop: decision.stop_loss,
          takeProfit: decision.take_profit,
          fillBlock: quantity != null && bar ? buyFillBlock(bar, quantity) : null,
          inScannerUniverse: scanner?.inScannerUniverse,
          tradabilityPassed: scanner?.tradabilityPassed,
          gate2Quality: scanner?.gate2Quality,
          avgValueVnd20: scanner?.avgValueVnd20,
        };
      }),
    });
  }

  console.log(
    JSON.stringify(
      {
        session,
        wroteNothing: true,
        ...(processed
          ? {
              sessionAlreadyProcessed:
                `the job has finished this session: positions and cash are those on record now (newest finished session: ${newestFinished}` +
                (unfinished ? `; ${unfinished} is begun and not finished, and may have traded already` : "") +
                "), and closed trades include this session's own; the agents decided on neither",
            }
          : {}),
        loadAndScreenMs: loadMs,
        heapMb: Math.round(process.memoryUsage().heapUsed / 1e6),
        screenedStocks: loaded.screens.size,
        market: {
          gate1Level: loaded.market.gate1Level,
          gate1OnRecord: loaded.market.gate1OnRecord,
          trendRegime: loaded.market.regime?.dimensions.trendRegime ?? null,
        },
        marketGates: paperLabMarketGates(),
        agents: out,
      },
      null,
      2
    )
  );
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
