# Production Bar Import Automation

**Status:** Implemented (GitHub Actions primary path)  
**Related:** [PRODUCTION_BAR_FRESHNESS_RECOVERY.md](./PRODUCTION_BAR_FRESHNESS_RECOVERY.md), [bar-freshness-diagnostic.md](../trading/bar-freshness-diagnostic.md)

---

## Why GitHub Actions (not Vercel cron for import)

| Constraint | Implication |
|------------|-------------|
| Equity fetch ~**189 symbols × 3.2s** ≈ **10–20+ min** | Exceeds Vercel **300s** `maxDuration` |
| Requires **Python / vnstock** | Not available on the Next.js serverless runtime |
| Idempotent **upserts** | Safe to re-run the workflow |

**Vercel cron** keeps **`/api/cron/daily-scan`** only (scanner on existing DB bars). Import runs on GHA; scan is triggered **after** a successful import.

---

## Schedule

| Trigger | When (UTC) | What |
|---------|------------|------|
| **GitHub Actions** `production-bar-import.yml` | **Mon–Fri 09:17 UTC / 16:17 ICT** (`17 9 * * 1-5`; was 12:30 UTC until 2026-09-29) | VNINDEX + equities → Neon → **daily scan** |
| **Vercel cron** `vercel.json` | **Mon–Fri 14:00** (`0 14 * * 1-5`) | **Backup** scan if GHA failed or was disabled |

VN cash session alignment: import runs after the prior session close; backup scan is ~1.5h later.

---

## Pipeline (GHA job)

1. Validate secrets: `DATABASE_URL`, `CRON_SECRET`, `DEPLOYMENT_URL`
2. `BAR_IMPORT_REQUIRE_PRODUCTION_DB=1` → host must match `neon.tech` (override: `PROD_DB_HOST_ALLOWLIST`)
3. Pre snapshot → `verify-bar-import-health.ts --json`
4. `fetch_vnindex.py` → `import-bars.ts` (upsert `index_daily_bars`)
5. `export-active-symbol-keys.ts` — **excludes smoke symbols** (`P0DEXIT`, etc.)
6. `print-expected-session-day.ts` → `--end-date` for equity fetch
7. `fetch_stock_bars.py` → `import-stock-bars.ts` (upsert `stock_daily_bars`)
8. Post snapshot + artifact upload
9. **`curl $DEPLOYMENT_URL/api/cron/daily-scan`** with `Authorization: Bearer $CRON_SECRET` (skipped if import steps fail or `skip_equity` + manual `trigger_scan: false`)

**Scan is not embedded in import code** — it stays the existing HTTP cron route so auth, logging, and scanner semantics stay one place.

---

## GitHub secrets (repository settings)

| Secret | Purpose |
|--------|---------|
| `DATABASE_URL` | Neon production Postgres (same as Vercel) |
| `CRON_SECRET` | Bearer token for `/api/cron/daily-scan` |
| `DEPLOYMENT_URL` | e.g. `https://tradingbook-phi.vercel.app` (no trailing path) |

**Never commit** secrets or `.env.prod.local`.

## Trigger (since 2026-12-22)

GitHub's `schedule` trigger started this workflow 6–21 hours late in December 2026, so it is no
longer the primary trigger.

| Trigger | When | Role |
|---------|------|------|
| Vercel Cron → `/api/cron/bar-import-trigger` → `workflow_dispatch` | Mon–Fri 09:17 UTC (16:17 ICT) | Primary |
| GitHub `schedule` | Mon–Fri 11:17 UTC | Fallback |
| Manual `workflow_dispatch` | any time | Repair. Input `force` skips the redundancy gate |

The route needs one Vercel Production env var:

| Vercel env | Purpose |
|------------|---------|
| `GITHUB_DISPATCH_TOKEN` | Fine-grained GitHub token, this repository only, **Actions: Read and write** |
| `GITHUB_DISPATCH_REPO` / `GITHUB_DISPATCH_REF` | Optional; default `nguyent0810/tradingbook` / `main` |

Without the token the route answers HTTP 500 and only the fallback schedule runs. The token
expires: when it does the route answers HTTP 502 with GitHub's 401, and the fallback takes over.
On the Vercel Hobby plan a cron fires at some point within its hour, not on the exact minute.

Manual check: `curl -sS -H "Authorization: Bearer $CRON_SECRET" "$DEPLOYMENT_URL/api/cron/bar-import-trigger"`

## Redundancy gate and session assertion (since 2026-12-22)

Both are decided from the **database**, not from the history of runs
(`src/lib/market/session-import-state.ts`, run by `scripts/check-session-import-state.ts`,
read-only). **S** is the settled session: the latest trading day whose 15:30 ICT has passed.

- **Gate, before importing — every run** (fallback, Vercel dispatch, manual): the run cancels
  itself when a VNINDEX bar dated exactly S is stored, the universe's bars for S are within the
  fetch tolerance, **and a COMPLETED daily scan exists for S**. Bars without a scan mean an
  earlier run died after importing; the next run then repeats the (idempotent) import so the
  session is scanned and a run ends "success". A run that would not scan (`trigger_scan: false`
  or `skip_equity: true`) is judged on bars alone. If the check cannot read the database, the
  run proceeds. Manual input `force: true` skips the gate.
- **Assertion, after importing:** the run may end "success" only if VNINDEX holds S (and, unless
  `skip_equity`, equity coverage of S is within tolerance). If the index fetch worked and the
  feed has no bar for S — an exchange holiday, or the bar is not published yet — the run is
  **cancelled** with a notice, and the fallback retries. Anything else is a red failure.

Consequences worth knowing:

- **`skip_equity` runs do not trigger the daily scan** (since 2026-12-22), but they still end
  "success" when VNINDEX holds S, and the Prospective recorder starts after any success. The
  recorder now skips a session it has already recorded (see "The recorder records a session
  once" below), but a `skip_equity` run that is the *first* success of the day still starts it
  on index bars alone. Do not use `skip_equity` on a day whose session has not been recorded
  yet unless that is intended.
- **A stored VNINDEX bar dated after S** (an unsettled day stored before the importers refused
  such bars, or a wrongly dated one) is broken data that needs a person. It never counts as S,
  and the post-import assertion **fails the run** whenever it is present — even if the bar of S
  is there — because the daily scan takes its session from the *latest* VNINDEX bar and would
  evaluate that later day instead of S. The failure message names the bar's date. To repair:
  confirm the date is not a real settled session (compare with the exchange and with
  `scripts/check-session-import-state.ts --mode=gate`, which prints S), delete or correct that
  `index_daily_bars` row for VNINDEX in the production database (a manual, deliberate write),
  check `stock_daily_bars` for rows of the same date, then re-run the workflow. While the bar
  stays, a session that is already imported **and** scanned is still treated as done (runs cancel
  as redundant), so the problem surfaces on the next session's run.
- The gate cannot see the Prospective recorder (its registry lives on a git branch). If a run
  completed the scan and then failed in its last steps, later runs are redundant and the
  recorder does not start for that session: run the recorder workflow by hand.
- Up to 3 symbols whose source returns no bars at all pass the fetch threshold. This is
  accepted: it cannot be told apart from a delisted symbol, and 3 symbols are within the
  coverage tolerance.
- Known limits of the "scan completed" evidence: (1) a smoke scan row marked COMPLETED with
  S as its session would make the scan answer "already completed" while the gate still reads
  "not scanned" — the smoke writers do not set a session date today, so this cannot happen yet;
  (2) the check reads the 10 most recent COMPLETED rows for S and filters smoke rows afterwards.
- `scripts/lib/production-bar-import-workflow.test.mjs` matches the workflow's `if:` text; it
  does not execute GitHub Actions' condition evaluation.
- A holiday outside the calendar file is only recognised at the assertion, after the equity
  fetch. A fetch error earlier in such a run still ends it red, not cancelled.
- `scripts/run-cohort-equity-backfill.sh` keeps its own, older failure threshold (a flat
  percentage per run); the rule above applies to the daily import only.

- An exchange holiday shows as up to two cancelled runs that day. That is expected. There is no
  exchange calendar in the app: add confirmed closures to `data/trading-holidays.json` to make
  S skip them.
- "15:30 ICT" is an **assumption** about when the feeds have settled the day's bar (the closing
  auction ends 14:45, negotiated trades 15:00). It is not documented by either feed. It must
  stay before the earliest trigger (16:00 ICT).
- **The recorder records a session once.** The Prospective recorder starts after every
  successful import. Its own duplicate guard is per symbol and session, so a second run for a
  session already recorded would **append any symbol that newly qualifies** (bars that arrived
  late or were corrected). The import gate prevents a second success for ordinary runs; a
  manual import with `force: true` does not. So the recorder workflow looks the session up in
  the registry first (`scripts/check-recorder-session.mjs`, read-only, reads only the
  `session` field of `decisions.ndjson` on the `prospective-registry` branch): if rows for
  the session exist, the step "Record the settled session" is skipped with a notice. Outcomes
  and the xsection steps still run.
  - To record again on purpose, start "Prospective recorder" by hand with
    `record_again: true` (default `false`). This can append symbols to a session that was
    already recorded; the recorder's own late-run and classifier guards still apply.
  - **Limit: a session on which no symbol qualified leaves no row**, so it cannot be told apart
    from a session that was never recorded. For such a session the record step runs again on
    every later successful import, and a symbol that qualifies on corrected bars is appended.
    `force: true` on the import therefore stays a repair tool for a failed session, not a way
    to refresh a successful one.
  - If the lookup itself fails, the workflow records as if the session were not there (with a
    warning). A broken check must not cost a session, because a missed session can never be
    recorded later.
  - The xsection month-end record has its own rules and is not covered by this lookup.

## Guards in the import (since 2026-12-22)

- **Unsettled bar** (`src/lib/market/unsettled-bar-guard.ts`): both importers skip a bar dated the
  VN "today" before 15:30 ICT, and any future-dated bar. A run delayed into the next session
  therefore cannot store a half-day bar.
- **Missing symbols** (`src/lib/market/fetch-failure-threshold.ts`, run by
  `scripts/check-fetch-failures.ts` on the sum of all shards, before anything is imported):
  symbols the feeds answer with **no data** are tolerated up to `FETCH_EMPTY_MAX_SYMBOLS`
  (default 3); symbols whose request **still errors after the retries** are tolerated up to 5% of
  the symbols that run had to fetch, with no minimum (3 errors out of 3 targets fail). Before,
  `failed / targets > 5%` meant one dead symbol as the only stale target (BCR on 8, 12 and
  16 Dec 2026) failed the whole run.
- **Retry** (`fetch_stock_bars.py --retry-errored-passes 2 --retry-wait 45`): symbols whose request
  raised are fetched again, twice, 45 s apart. Symbols the feeds answer with no data are not retried.

---

## Guardrails

| Guard | Implementation |
|-------|----------------|
| Production DB | `scripts/assert-production-database.ts` + `validateProductionDatabaseUrl()` |
| No smoke symbols in fetch list | `export-active-symbol-keys.ts` + `production-smoke-markers.ts` |
| Idempotent writes | Existing upsert in `import-bars.ts` / `import-stock-bars.ts` |
| Bounded runtime | GHA `timeout-minutes: 45`; vnstock `--sleep 3.2` |
| Failure logging | Step logs + `pre-import-health.json` / `post-import-health.json` artifacts |
| Exit codes | Non-zero on assert/import/curl failure; **no scan** if import fails |
| Ephemeral JSON | Runner temp only — not committed under `data/` |

---

## Monitoring evidence

After each run, artifacts include JSON with:

| Field | Source |
|-------|--------|
| `latestVnindexBarDay` | `index_daily_bars` |
| `latestEquityBarDay` | `stock_daily_bars` max |
| `expectedLatestSessionDay` | VNINDEX session helper |
| `activeSymbolsCount` | `StockSymbol.active` |
| `latestNonSmokeScan.id` | Latest non-smoke `DailyScanRun` |
| `delayedBackdrop` | Scan notes `benchmarkBackdrop` |
| `candidateCountSurfaced` | Latest scan row |

**CLI (any env):**

```bash
npx tsx scripts/verify-bar-import-health.ts --json
```

---

## Manual recovery (same as May 2026 recovery)

Load production `DATABASE_URL` into the shell (see [production-data-alignment-runbook.md](../trading/production-data-alignment-runbook.md)), then:

```bash
export BAR_IMPORT_REQUIRE_PRODUCTION_DB=1   # optional local guard

python scripts/fetch_vnindex.py
npx tsx scripts/import-bars.ts

npx tsx scripts/export-active-symbol-keys.ts
END=$(npx tsx scripts/print-expected-session-day.ts)
python scripts/fetch_stock_bars.py --symbols-file data/active-symbol-keys.json --sleep 3.2 --end-date "$END" --calendar-days 200
npx tsx scripts/import-stock-bars.ts

npx tsx scripts/verify-bar-import-health.ts --json

curl -sS -H "Authorization: Bearer $CRON_SECRET" "$DEPLOYMENT_URL/api/cron/daily-scan"
```

Or run the workflow manually: **Actions → Production bar import → Run workflow**.

---

## Rollback / disable

| Action | Effect |
|--------|--------|
| Disable workflow in GitHub **Actions** tab | Stops scheduled import + scan trigger |
| Remove `DATABASE_URL` secret | Workflow fails fast at validate step |
| Re-enable old behavior | Re-add `.github/workflows/vnindex-daily-import.yml` from git history (VNINDEX-only) |
| Vercel backup scan only | Disable GHA; keep `vercel.json` cron (bars will drift without import) |

Bar data already imported is **not** rolled back by disabling automation.

---

## Finalization (2026-05-25)

| Step | Status |
|------|--------|
| Push `173456b` + fix `1aa632a` to `main` | Done |
| GitHub secrets `DATABASE_URL`, `CRON_SECRET`, `DEPLOYMENT_URL` | Configured on `nguyent0810/tradingbook` |
| First successful manual run | [**Run #26386350438**](https://github.com/nguyent0810/tradingbook/actions/runs/26386350438) · **~21 min** · `success` |
| Local health | `npm run ops:verify-bar-import` — exit **0** (no `Select-Object` pipe) |

**Workflow fix (`1aa632a`):** `runner.temp` cannot be used in job-level `env`; ephemeral paths are set in step **Set ephemeral JSON paths** via `GITHUB_ENV`.

**Failed run (config):** [Run #26386321472](https://github.com/nguyent0810/tradingbook/actions/runs/26386321472) — missing `DATABASE_URL` / `CRON_SECRET` before secrets were added.

### Validated evidence (run #26386350438)

| Metric | Value |
|--------|-------|
| Workflow URL | https://github.com/nguyent0810/tradingbook/actions/runs/26386350438 |
| VNINDEX latest day | `2026-05-25` (close **1886.27** after re-fetch) |
| Equity max day | `2026-05-25` |
| Active symbols exported | **189** (smoke tickers excluded) |
| Scan triggered | **yes** — `scanRunId` **`cmpku2jyq000004l42cv873wq`** |
| `delayedBackdrop` | **false** |
| `benchmarkBackdrop` | `vnindexSessionDate` / `equityBarsMaxDate` = **2026-05-25** |
| Surfaced candidates | **0** (tradability/gate2 — not import failure) |
| Tradability passed | **37 / 189** |
| Artifacts | `bar-import-health-26386350438`, `scan-response-26386350438` |

**Note:** Do not pipe `ops:verify-bar-import` through `Select-Object -First N` on Windows — it can truncate stdout and return exit code `4294967295` while the script succeeded.

---

## Verification checklist

1. GHA run **green** with artifacts `bar-import-health-*` and `scan-response-*`
2. `post-import-health.json`: `latestVnindexBarDay` / `latestEquityBarDay` near current session
3. `delayedBackdrop: false` on latest non-smoke scan (after scan step)
4. `GET /api/db-health` → `{"ok":true}`
5. Dashboard alignment banner: no stale May 5–6 message (may still show mild scan-vs-EOD day mismatch)

---

## Local / read-only checks

```bash
npm run lint
npm test
npm run build

# Against DB pointed to by .env (read-only):
npm run ops:verify-bar-import
```

---

## npm scripts

| Script | Command |
|--------|---------|
| `ops:assert-prod-db` | Production host guard |
| `ops:export-active-symbols` | Write `data/active-symbol-keys.json` |
| `ops:expected-session-day` | Print `YYYY-MM-DD` for `--end-date` |
| `ops:verify-bar-import` | Monitoring JSON |

---

## Follow-up (not in this slice)

- Alerting on GHA failure (Slack/email)
- Auto-fail workflow if `latestSessionCoveragePct` &lt; threshold
- Wire freshness DTO into Dashboard FE rebuild
