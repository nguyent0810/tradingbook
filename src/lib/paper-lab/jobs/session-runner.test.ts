import { describe, expect, it } from "vitest";
import { failedSessionMessage } from "@/lib/paper-lab/jobs/run-paper-lab-daily-job";
import {
  CATCH_UP_WINDOW_SESSIONS,
  STARTED_STALE_MS,
  SessionLostError,
  beyondCatchUpWindow,
  resolveExistingClaim,
  runPendingSessions,
  type ClaimResult,
  type SessionDeps,
  type SkipResult,
} from "@/lib/paper-lab/jobs/session-runner";

type Summary = { session: string; resumed: boolean };

/** Deps that record what happened, in order, in `log`. */
function harness(options: {
  pending: string[];
  coverage?: Record<string, boolean>;
  ahead?: Record<string, string>;
  claims?: Record<string, ClaimResult>;
  /** What skipping a session answers; default "skipped". */
  skips?: Record<string, SkipResult>;
  failOn?: string;
  /** Sessions a dead run left with decisions or orders. */
  begun?: string[];
  /** ms the clock advances each time a session is processed */
  processCostMs?: number;
}) {
  const log: string[] = [];
  let now = 0;
  const deps: SessionDeps<Summary> = {
    clock: () => now,
    pendingSessions: async () => options.pending,
    coverage: async (s) => ({ ok: options.coverage?.[s] ?? true, detail: `coverage ${s}` }),
    stateAhead: async (s) => options.ahead?.[s] ?? null,
    begun: async (s) => options.begun?.includes(s) ?? false,
    claim: async (s) => {
      const result = options.claims?.[s] ?? "claimed";
      log.push(`claim ${s} -> ${result}`);
      return result;
    },
    process: async (s, ctx) => {
      log.push(`process ${s}`);
      now += options.processCostMs ?? 1000;
      if (options.failOn === s) throw new Error(`boom in ${s}`);
      return { session: s, resumed: ctx.resumed };
    },
    complete: async (s) => {
      log.push(`complete ${s}`);
    },
    skip: async (s, reason) => {
      const result = options.skips?.[s] ?? "skipped";
      log.push(result === "skipped" ? `skip ${s} ${reason}` : `skip ${s} -> ${result}`);
      return result;
    },
  };
  return { deps, log };
}

const outcomes = (list: { session: string; outcome: string }[]) =>
  list.map((o) => `${o.session}:${o.outcome}`);

describe("a session a dead run left with decisions or orders", () => {
  // Seven pending: with a window of 5, the two oldest are too far behind.
  const pending = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];

  it("is resumed and completed however far behind it is, while the untouched one next to it is skipped", async () => {
    const { deps, log } = harness({ pending, begun: ["2026-12-14"], claims: { "2026-12-14": "resumed" } });

    const result = await runPendingSessions(deps);

    expect(log.slice(0, 4)).toEqual([
      "claim 2026-12-14 -> resumed",
      "process 2026-12-14",
      "complete 2026-12-14",
      "skip 2026-12-15 beyond_catch_up_window",
    ]);
    expect(result[0]).toMatchObject({ session: "2026-12-14", outcome: "completed", resumed: true });
    expect(log.filter((l) => l.startsWith("skip 2026-12-14"))).toEqual([]);
  });

  it("without decisions or orders the same session is skipped, as before", async () => {
    const { deps, log } = harness({ pending });
    await runPendingSessions(deps);
    expect(log[0]).toBe("skip 2026-12-14 beyond_catch_up_window");
  });

  it("is not skipped for missing bars either: it is processed", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      begun: ["2026-12-21"],
      coverage: { "2026-12-21": false },
      claims: { "2026-12-21": "resumed" },
    });
    await runPendingSessions(deps);
    expect(log.slice(0, 3)).toEqual(["claim 2026-12-21 -> resumed", "process 2026-12-21", "complete 2026-12-21"]);
  });

  it("when its close-out fails it stays for the next run, and nothing after it is touched", async () => {
    const { deps, log } = harness({ pending, begun: ["2026-12-14"], claims: { "2026-12-14": "resumed" }, failOn: "2026-12-14" });
    const result = await runPendingSessions(deps);
    expect(log).toEqual(["claim 2026-12-14 -> resumed", "process 2026-12-14"]);
    expect(outcomes(result)).toEqual([
      "2026-12-14:failed",
      ...pending.slice(1).map((p) => `${p}:deferred`),
    ]);
  });

  it("with a later day already recorded it is neither skipped nor processed: the run stops and says so", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      begun: ["2026-12-21"],
      ahead: { "2026-12-21": "3 paper order(s) dated after 2026-12-21" },
    });
    const result = await runPendingSessions(deps);
    expect(log).toEqual([]);
    expect(outcomes(result)).toEqual(["2026-12-21:failed", "2026-12-22:deferred"]);
    expect((result[0] as { error: string }).error).toContain("a person has to look");
  });
});

describe("the claim's proof travels with the session", () => {
  it("process and complete are given the attempts the claim returned", async () => {
    const seen: string[] = [];
    const { deps } = harness({ pending: ["2026-12-22"] });
    deps.claim = async () => ({ result: "resumed", attempts: 4 });
    deps.process = async (s, ctx) => {
      seen.push(`process ${s} resumed=${ctx.resumed} attempts=${ctx.claimAttempts}`);
      return { session: s, resumed: ctx.resumed };
    };
    deps.complete = async (s, _summary, ctx) => {
      seen.push(`complete ${s} attempts=${ctx.claimAttempts}`);
    };
    const result = await runPendingSessions(deps);
    expect(seen).toEqual(["process 2026-12-22 resumed=true attempts=4", "complete 2026-12-22 attempts=4"]);
    expect(outcomes(result)).toEqual(["2026-12-22:completed"]);
  });

  it("a session that could not be completed because it was taken over is failed, and nothing after it runs", async () => {
    const { deps, log } = harness({ pending: ["2026-12-21", "2026-12-22"] });
    deps.claim = async () => ({ result: "claimed", attempts: 1 });
    deps.complete = async (s) => {
      throw new SessionLostError(`session ${s} is no longer this run's`);
    };
    const result = await runPendingSessions(deps);
    expect(log).toEqual(["process 2026-12-21"]);
    expect(outcomes(result)).toEqual(["2026-12-21:failed", "2026-12-22:deferred"]);
    // Not told as a failure that waits to be resumed: the other run has it.
    expect(result[0]).toMatchObject({ lost: true });
    expect(result[1]).toMatchObject({ detail: expect.stringContaining("taken over by another run") });
    const lost = failedSessionMessage(result[0] as never);
    expect(lost).toContain("was taken over by another run");
    expect(lost).not.toContain("the next run");
    expect(failedSessionMessage({ session: "2026-12-21", error: "boom" })).toBe(
      "Paper lab session 2026-12-21 failed in this run; the next run goes on with it if it is not finished by then: boom"
    );
  });

  it("a bare result is a claim without proof", async () => {
    const seen: (number | null)[] = [];
    const { deps } = harness({ pending: ["2026-12-22"] });
    deps.complete = async (_s, _summary, ctx) => {
      seen.push(ctx.claimAttempts);
    };
    await runPendingSessions(deps);
    expect(seen).toEqual([null]);
  });
});

describe("runPendingSessions", () => {
  it("finishes yesterday's session completely before starting today's", async () => {
    const { deps, log } = harness({ pending: ["2026-12-21", "2026-12-22"] });

    const result = await runPendingSessions(deps);

    expect(log).toEqual([
      "claim 2026-12-21 -> claimed",
      "process 2026-12-21",
      "complete 2026-12-21",
      "claim 2026-12-22 -> claimed",
      "process 2026-12-22",
      "complete 2026-12-22",
    ]);
    expect(outcomes(result)).toEqual(["2026-12-21:completed", "2026-12-22:completed"]);
  });

  it("does nothing when no session is pending", async () => {
    const { deps, log } = harness({ pending: [] });
    expect(await runPendingSessions(deps)).toEqual([]);
    expect(log).toEqual([]);
  });

  it("stops at a session that fails and leaves the later ones for after it is resumed", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22", "2026-12-23"],
      failOn: "2026-12-21",
    });

    const result = await runPendingSessions(deps);

    expect(log).toEqual(["claim 2026-12-21 -> claimed", "process 2026-12-21"]);
    expect(result).toMatchObject([
      { session: "2026-12-21", outcome: "failed", error: "boom in 2026-12-21" },
      { session: "2026-12-22", outcome: "deferred", reason: "earlier_session_unfinished" },
      { session: "2026-12-23", outcome: "deferred", reason: "earlier_session_unfinished" },
    ]);
  });

  it("resumes a session an earlier run left unfinished, before any other", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      claims: { "2026-12-21": "resumed" },
    });

    const result = await runPendingSessions(deps);

    expect(log.slice(0, 3)).toEqual([
      "claim 2026-12-21 -> resumed",
      "process 2026-12-21",
      "complete 2026-12-21",
    ]);
    expect(result[0]).toMatchObject({ outcome: "completed", resumed: true });
    expect(result[1]).toMatchObject({ outcome: "completed", resumed: false });
  });

  it("leaves everything alone while another run holds the oldest pending session", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      claims: { "2026-12-21": "busy" },
    });

    const result = await runPendingSessions(deps);

    expect(log).toEqual(["claim 2026-12-21 -> busy"]);
    expect(outcomes(result)).toEqual(["2026-12-21:busy", "2026-12-22:deferred"]);
    // The run may also have failed a moment ago: the row cannot tell, so the message says both.
    expect(result[0]).toMatchObject({ detail: expect.stringMatching(/less than 15 minutes ago.*still working on it, or that run failed.*resumed 15 minutes after/) });
    expect(JSON.stringify(result)).not.toMatch(/another run is processing|processed by another run/);
  });

  it("moves past a session that finished between listing and claiming", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      claims: { "2026-12-21": "done" },
    });

    const result = await runPendingSessions(deps);

    expect(log).toContain("process 2026-12-22");
    expect(log).not.toContain("process 2026-12-21");
    expect(outcomes(result)).toEqual(["2026-12-22:completed"]);
  });

  it("waits, writing nothing, when the newest session's equity bars are not in yet", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      coverage: { "2026-12-22": false },
    });

    const result = await runPendingSessions(deps);

    expect(log).toEqual([
      "claim 2026-12-21 -> claimed",
      "process 2026-12-21",
      "complete 2026-12-21",
    ]);
    expect(result[1]).toMatchObject({
      session: "2026-12-22",
      outcome: "deferred",
      reason: "equity_bars_incomplete",
    });
  });

  it("skips an older session whose equity bars never arrived and carries on", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      coverage: { "2026-12-21": false },
    });

    const result = await runPendingSessions(deps);

    expect(log).toEqual([
      "skip 2026-12-21 equity_bars_missing",
      "claim 2026-12-22 -> claimed",
      "process 2026-12-22",
      "complete 2026-12-22",
    ]);
    expect(outcomes(result)).toEqual(["2026-12-21:skipped", "2026-12-22:completed"]);
  });

  it("skips a session when something is already recorded for a later day", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      ahead: { "2026-12-21": "1 paper order dated 2026-12-22" },
    });

    const result = await runPendingSessions(deps);

    expect(log[0]).toBe("skip 2026-12-21 state_already_past_session");
    expect(log).not.toContain("process 2026-12-21");
    expect(result[0]).toMatchObject({
      outcome: "skipped",
      reason: "state_already_past_session",
      detail: "1 paper order dated 2026-12-22",
    });
  });

  it("skips sessions further back than the catch-up window and processes the rest in order", async () => {
    const pending = ["12-14", "12-15", "12-16", "12-17", "12-18", "12-21", "12-22"].map(
      (d) => `2026-${d}`
    );
    const { deps, log } = harness({ pending });

    const result = await runPendingSessions(deps);

    expect(log.slice(0, 2)).toEqual([
      "skip 2026-12-14 beyond_catch_up_window",
      "skip 2026-12-15 beyond_catch_up_window",
    ]);
    expect(log.filter((l) => l.startsWith("process"))).toEqual(
      pending.slice(2).map((s) => `process ${s}`)
    );
    expect(result.filter((r) => r.outcome === "completed")).toHaveLength(CATCH_UP_WINDOW_SESSIONS);
  });

  it("does not skip a session another run is inside, and touches nothing after it", async () => {
    // Run A is processing 12-21. Run B finds 12-21's bars short (or anything
    // else that would skip it): it must not close A's session and go on to 12-22.
    for (const scenario of [
      { coverage: { "2026-12-21": false } },
      { ahead: { "2026-12-21": "1 paper order dated 2026-12-22" } },
    ]) {
      const { deps, log } = harness({
        pending: ["2026-12-21", "2026-12-22"],
        skips: { "2026-12-21": "busy" },
        ...scenario,
      });

      const result = await runPendingSessions(deps);

      expect(log).toEqual(["skip 2026-12-21 -> busy"]);
      expect(outcomes(result)).toEqual(["2026-12-21:busy", "2026-12-22:deferred"]);
    }
  });

  it("stops at a session beyond the window that another run still holds", async () => {
    const pending = ["12-14", "12-15", "12-16", "12-17", "12-18", "12-21", "12-22"].map(
      (d) => `2026-${d}`
    );
    const { deps, log } = harness({ pending, skips: { "2026-12-15": "busy" } });

    const result = await runPendingSessions(deps);

    expect(log).toEqual(["skip 2026-12-14 beyond_catch_up_window", "skip 2026-12-15 -> busy"]);
    expect(result.filter((r) => r.outcome === "completed")).toHaveLength(0);
  });

  it("moves on quietly when the session to skip was already finished", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-21", "2026-12-22"],
      coverage: { "2026-12-21": false },
      skips: { "2026-12-21": "done" },
    });

    const result = await runPendingSessions(deps);

    expect(log).toContain("process 2026-12-22");
    expect(outcomes(result)).toEqual(["2026-12-22:completed"]);
  });

  it("starts no new session once the time budget is spent", async () => {
    const { deps, log } = harness({
      pending: ["2026-12-18", "2026-12-21", "2026-12-22"],
      processCostMs: 100_000,
    });

    const result = await runPendingSessions({ ...deps, timeBudgetMs: 150_000 });

    expect(log.filter((l) => l.startsWith("process"))).toEqual([
      "process 2026-12-18",
      "process 2026-12-21",
    ]);
    expect(result[2]).toMatchObject({
      session: "2026-12-22",
      outcome: "deferred",
      reason: "time_budget",
    });
  });
});

describe("beyondCatchUpWindow", () => {
  it("keeps exactly the newest sessions of the window", () => {
    const pending = Array.from({ length: 8 }, (_, i) => `s${i}`);
    const flags = pending.map((_, i) => beyondCatchUpWindow(pending, i));
    expect(flags).toEqual([true, true, true, false, false, false, false, false]);
  });
});

describe("resolveExistingClaim", () => {
  const startedAt = new Date("2026-12-22T14:15:00.000Z");
  const at = (ms: number) => new Date(startedAt.getTime() + ms);

  it("treats a finished session as done, whatever its age", () => {
    expect(resolveExistingClaim({ status: "COMPLETED", startedAt }, at(0))).toBe("done");
    expect(resolveExistingClaim({ status: "SKIPPED", startedAt }, at(10 * STARTED_STALE_MS))).toBe("done");
  });

  it("leaves a recently started session to the run that holds it", () => {
    expect(resolveExistingClaim({ status: "STARTED", startedAt }, at(STARTED_STALE_MS - 1))).toBe("busy");
  });

  it("takes over a session that has been STARTED for too long to be alive", () => {
    expect(resolveExistingClaim({ status: "STARTED", startedAt }, at(STARTED_STALE_MS))).toBe("take_over");
  });
});
