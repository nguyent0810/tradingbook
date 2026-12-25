# AI Investment Lab — Production Runbook (Phase 2)

Paper-only virtual research platform. **No real broker execution.** Default mode uses **rule/mock agents only** — LLM is optional.

---

## Deploy commands

```bash
# 1. Apply migrations (Production / Preview)
npx prisma migrate deploy

# 2. Seed paper agents (first run only, idempotent)
npm run seed:paper-agents

# 3. Verify build (no LLM keys required)
PAPER_LAB_LLM_ENABLED=false npm run build

# 4. Post-deploy smoke (manual, with CRON_SECRET)
curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  "$DEPLOYMENT_URL/api/cron/paper-lab-daily"

curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  "$DEPLOYMENT_URL/api/cron/lab-analytics-daily"
```

Local first-run:

```bash
npx prisma migrate deploy   # or: npx prisma db push
npm run seed:paper-agents
npm run paper-lab:daily
npm run lab-analytics:daily
npm run paper-lab:validate
```

---

## Environment variables

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection |
| `CRON_SECRET` | **Yes on Vercel** | — | Bearer auth for `/api/cron/*` |
| `PAPER_LAB_LLM_ENABLED` | No | `false` (implicit) | Must be `true` to allow LLM calls |
| `OPENAI_API_KEY` | No | — | OpenAI provider (only if LLM enabled) |
| `OPENAI_MODEL` | No | `gpt-4o-mini` | Model id when using OpenAI |
| `ZENMUX_API_KEY` | No | — | Optional ZenMux provider (only if LLM enabled) |
| `PAPER_LAB_ALLOW_RESET` | No | unset | Set `true` to allow reset in production |
| `PAPER_LAB_RESET_TOKEN` | No | — | Value for `x-paper-lab-confirm-reset` header |

**Zero-LLM production (recommended):**

```env
PAPER_LAB_LLM_ENABLED=false
# Do NOT set OPENAI_API_KEY or ZENMUX_API_KEY
CRON_SECRET=<long-random-string>
DATABASE_URL=<postgres-url>
```

**Optional LLM later:**

```env
PAPER_LAB_LLM_ENABLED=true
OPENAI_API_KEY=sk-...
# or ZENMUX_API_KEY=...
```

---

## Cron order (Vercel)

Configured in `vercel.json`:

| Schedule (UTC, Mon–Fri) | Route | Purpose |
|-------------------------|-------|---------|
| `0 14 * * 1-5` | `/api/cron/daily-scan` | Gate 1/2 scanner |
| `15 14 * * 1-5` | `/api/cron/paper-lab-daily` | Regime → rule agents → engine → NAV/rankings |
| `45 14 * * 1-5` | `/api/cron/lab-analytics-daily` | Battles, calibration, DNA, CIO v2, replay bundles |

**Dependency:** `lab-analytics-daily` expects `paper-lab-daily` to have created decisions for the session. Both use the latest **VNINDEX** bar date as `sessionDate`.

Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically when `CRON_SECRET` is set.

---

## First-run checklist

- [ ] `DATABASE_URL` set in Vercel Production
- [ ] `CRON_SECRET` set in Vercel Production (redeploy after adding)
- [ ] `npx prisma migrate deploy` succeeded in build or release step
- [ ] `npm run seed:paper-agents` executed once against production DB
- [ ] VNINDEX + stock daily bars imported (existing bar import workflow)
- [ ] `/api/cron/daily-scan` has run at least once
- [ ] Manual trigger: `paper-lab-daily` then `lab-analytics-daily`
- [ ] `/paper-lab` shows **Rule Agents Active · LLM Disabled**
- [ ] `npm run paper-lab:validate` passes (or check ops page)

---

## Zero-LLM mode

- Daily jobs use **mock/rule agents** from `src/lib/paper-lab/agents/mock-rule-agents.ts`
- `PAPER_LAB_LLM_ENABLED` must **not** be `true` (default)
- No `fetch()` to OpenAI/ZenMux when disabled
- UI banner: **Rule Agents Active · LLM Disabled**
- Analytics job (CIO v2, calibration, DNA) is **deterministic** — no LLM

To enable LLM later: set `PAPER_LAB_LLM_ENABLED=true` + provider key, redeploy, wire agents through `createLlmStructuredAgent` in experiment router.

---

## Idempotency & safety

| Guard | Behavior |
|-------|----------|
| Agent decisions | Skipped if agent already has decisions for session |
| Order execution | Skipped if decision already has linked order |
| Rankings / performance | Upsert per `(agentId, sessionDate)` |
| Arena battles | Upsert per `(sessionDate, symbol)` |
| Analytics job | Skips if `lab-analytics-daily` already logged for session (use `force` in script to override) |
| Reset | Blocked in production unless `PAPER_LAB_ALLOW_RESET=true` or confirm header |
| Stale data | Warns if VNINDEX >3d old; fails on Vercel if >7d old |
| Empty agents | Jobs fail fast with clear error if not seeded |
| Sessions | One row per session in `paper_lab_session_runs`; see below |
| Buys / exits | Cash, order, position and trade of one fill are written in one transaction |
| Position check | A position is checked against a session's bar once (`paper_positions.last_marked_session`) |

---

## Sessions the daily job processes

`/api/cron/paper-lab-daily` does not process "the latest session". It processes
**every session with a VNINDEX bar that it has not finished, oldest first**, and
records each one in `paper_lab_session_runs`:

| Status | Meaning |
|--------|---------|
| `STARTED` | Claimed by a run. Still running, or the run died part-way |
| `COMPLETED` | Processed to the end. Never processed again |
| `SKIPPED` | Deliberately not processed; `reason` says why. Never retried |

So a day on which the cron did not run (or ran before the import had finished)
is caught up by the next run, in order, and running the job twice, or twice at
once, does nothing the second time.

**The rule behind it.** A session is never processed after a later one has
been. Positions, cash, snapshots, rankings and metrics hold only the current
state, so the job is correct for a session only while that state is the state at
the end of the previous session. Everything below follows from this.

**When a session is skipped** (a `warn` row "Paper lab session … skipped" is
written to the system log):

| Reason | When |
|--------|------|
| `beyond_catch_up_window` | More than 5 pending sessions: all but the newest 5 are skipped. Only unfinished sessions are counted: one the ledger already holds as COMPLETED or SKIPPED is not pending, so a session left STARTED is resumed even when five later sessions were finished after it |
| `equity_bars_missing` | The session's equity bars are short (more than 3 + 5% of the universe missing) and a later session already has a VNINDEX bar |
| `state_already_past_session` | An order, an opened or closed position, or a position check is already dated after the session |

**When a session waits** (nothing is written; the next run looks again):

- The **newest** session's equity bars are not in yet. The import may still be
  running. If the bars never arrive the session is skipped once a later session
  appears.
- The run had already used 150 s of its 300 s.
- An earlier session is being processed by another run, or failed less than
  15 minutes ago (the answer is the same: it can be resumed 15 minutes after it
  was started).

**When a session fails**, its row stays `STARTED`, the route answers 500 and an
`error` row is logged. The next run 15 minutes or more later resumes that
session before any other (`attempts` counts the tries). Resuming is safe: the
agents' decisions, the orders, the position checks and the snapshots are each
written once per session. A session that fails every time blocks the ones after
it until it is fixed or, after 5 newer sessions, skipped.

**A session with nothing to evaluate is still `COMPLETED`**: NAV snapshots,
metrics and rankings are written. Its log row reads "Paper lab daily job
completed with nothing to evaluate (…)", and `summary_json`, the log context and
the route's answer carry `empty: true` and `emptyReason`:

| `emptyReason` | Meaning |
|---------------|---------|
| `scan_has_no_candidates_and_no_open_positions` | The scan found no setup and no agent holds anything |
| `no_scan_run_on_or_before_session` | No completed scan exists up to the session, and nothing is held |
| `no_bundles_built` | There were symbols, but none had the bars a bundle needs |

**Which scan a session uses.** The completed scan of that session; if there is
none, the most recent completed scan *before* it (`universeBorrowed: true`,
`universeScanSession` names it). Never a later scan. Held symbols always come
first and each gets a bundle; the best 15 candidates get bundles on top.

### Known limits

- **A skipped session is gone.** Its stops and targets were not checked on that
  day's bar, no decision was made and no NAV snapshot exists for it. A stop that
  would have been hit that day is checked against the next processed session's
  bar instead. Skipped sessions are listed by
  `SELECT * FROM paper_lab_session_runs WHERE status = 'SKIPPED'`.
- **Gaps from before the ledger are not filled.** On its first run the job
  starts after the newest session in the old `paper-lab-daily` log. Sessions
  the old job missed (it handled only the latest session of each run) stay
  missing.
- **An agent that fails part-way does not stop the session.** The session is
  still `COMPLETED`; the summary names the agent in `agentsWithErrors` and
  counts the failures in `errorCount` (messages in `errors`, also in
  `agent_errors`). That agent may have decided on only some of its symbols and
  is not run again for the session, because the session is completed. If the
  session itself was resumed after a crash, errors from the first attempt are
  in `agent_errors` only.
- **A session resumed after a crash continues, it does not start over.** Each
  agent decides on the symbols it has no decision for yet (a decision and its
  input and output rows are one transaction), and a decision that already has
  an order is not executed again. An agent is no longer passed over just
  because it had written one decision before the crash.
- **A decision that could not be stored fails the session** instead of being
  dropped: an `error` row "Paper lab session … failed in this run; the next
  run looks at it again first: N decision(s) could not be stored …" is logged, the session stays `STARTED`
  and later sessions wait. The agents concerned execute nothing until their
  decisions are all stored. The next run resumes it. On the third such failure
  (`decisionWriteFailures`, counted apart from `attempts`) it is completed
  without those decisions: `decisionsNotWritten` in its summary and a line
  starting `GAVE UP:` in its `errors`. If that happens, read `agent_errors`
  for the cause.
- **A run that lost its session says so.** A run slow enough to be taken over
  (15 minutes) stops at its next write to the ledger and logs a `warn` row
  "Paper lab session … was taken over by another run, or is already finished".
  There is nothing to resume: look at the session's ledger row.
- **A `STARTED` session that has decisions or orders is never skipped**, however
  far behind. If the job answers "… was begun and not finished, and … dated
  after …: a person has to look", something is recorded for a later day while
  that session is unfinished; the job will not move until that is resolved by
  hand.
- **A held symbol with no bar on the session is not checked** that session. It
  is named in `heldWithoutBar` of the session's summary, and is valued at its
  mark of the session before (`valuation: carried_forward` in the snapshot).
- **Data more than 7 days old still stops the job on Vercel** before any
  session is looked at (the "Stale data" guard above).
- **The manual "mark to market" action** (`/api/paper-lab/mark-to-market`)
  checks positions against the latest session's bar, outside the ledger. It
  answers **409** (`code: "paper_lab_sessions_pending"`) and does nothing while
  the daily job still has an earlier session to process, or has started the
  latest session and not finished it. Run the daily job first. The check is
  made once, before the marking, and holds no lock: two calls a moment apart,
  or a call landing as the daily job claims the session, can still overlap.
  Nothing in the app calls this route. On a session of the free universe it
  always answers 409: only the daily job can value one.
- **An exit whose position changed while it was being sold** (an agent's
  REDUCE or ADD in between) is read again and sold as it then stands, once. If
  it changes a second time nothing is sold, the position is not stamped as
  checked, and the session's `errors` say so (`... exit of SYMBOL not
  written`). The session is still `COMPLETED`.
- **`logWarnings` in the run's answer** lists sessions that completed but whose
  row in the `paper-lab-daily` job log could not be written. The ledger is
  right; the ops page, which reads the log, does not show that session.
- **`barWindowFixedFromSession`** (`/api/paper-lab/ops`) is the first session
  completed on context 2.1.0 or later that built at least one bundle. A session
  with nothing to evaluate is not it.
- **The lab analytics job is unchanged**: it handles only the latest session of
  each run. A session the paper job catches up a day late gets its paper
  decisions and snapshots, but no arena battles, calibration or evolution rows
  of its own.
- **Agent setup memory is not dated.** `agent_setup_memory` holds one row per
  agent and setup, rewritten by every analytics run. An agent deciding on a
  caught-up session S is shown the memory as it stands when the job runs, which
  can include trades closed after S. The calibration hint is dated and is read
  from before S. On the newest session there is no difference.
- **Bar coverage of an older session is judged against today's universe.** The
  check "are this session's equity bars in" counts the symbols that are in the
  import universe now, not the ones that were in it on that session. The window
  is 5 sessions, so the two differ only by symbols added or dropped in that
  week.
- **Tradability for a caught-up session** is computed from
  bars up to that session. Corporate-action adjustments made to old bars after
  the session are, as everywhere in the app, already in the bars.

---

## Rollback plan

1. **Disable crons:** Remove or comment paper-lab / lab-analytics entries in `vercel.json`, redeploy.
2. **Schema rollback:** Do not revert migrations in production without DBA review. Phase 2 tables are additive.
3. **UI rollback:** Redeploy previous Vercel deployment from dashboard.
4. **Data reset (non-prod only):** `POST /api/paper-lab/reset-simulation` (blocked in prod by default). It also empties `paper_lab_session_runs`; the next run then processes the newest session only.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Cron 500 "CRON_SECRET not configured" | Missing secret on Vercel | Add `CRON_SECRET`, redeploy |
| "No VNINDEX session" | No index bars | Run bar import + daily-scan |
| "No paper agents seeded" | Missing seed | `npm run seed:paper-agents` |
| Arena shows mock data | DB empty or tables missing | Migrate + seed + run daily jobs |
| Analytics skipped | Already ran for session | Expected; use force in dev script |
| Stale data error on Vercel | Bars not imported >7d | Fix bar import pipeline |
| Reset 403 in production | Safety guard | Use `PAPER_LAB_ALLOW_RESET` only if intentional |

**Ops endpoints:**

- `GET /api/paper-lab/ops` — Phase 1 ops summary
- `GET /api/lab/telemetry/summary` — Phase 2 telemetry
- `GET /paper-lab/ops` — Ops dashboard UI

---

## Vercel deployment steps

1. Merge Phase 2 branch to `main`.
2. Vercel → Project → Settings → Environment Variables:
   - `DATABASE_URL`
   - `CRON_SECRET`
   - `PAPER_LAB_LLM_ENABLED=false` (explicit recommended)
3. Deploy (build runs `prisma generate && next build`).
4. Run once against production DB (from CI or local with prod `DATABASE_URL`):
   ```bash
   npx prisma migrate deploy
   npm run seed:paper-agents
   ```
5. Trigger crons manually (see Deploy commands) or wait for schedule.
6. Verify `/paper-lab`, `/paper-lab/battles`, `/paper-lab/ops`.
7. Confirm banner: **Rule Agents Active · LLM Disabled**.

---

## Related docs

- Phase 1 ops: [`RUNBOOK.md`](./RUNBOOK.md)
- Bar import / scan: `docs/trading/vercel-cron-daily-scan.md`
