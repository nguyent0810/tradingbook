/**
 * Fetches one session of foreign trading from VNDirect finfo and decides
 * whether it may be stored. The network and the clock are parameters, so this
 * is tested without either. See foreign-finfo.ts for what the figures mean.
 */
import {
  FINFO_FOREIGN_SOURCE,
  FinfoFormatError,
  evaluateFinfoSession,
  finfoForeignUrl,
  parseFinfoForeignResponse,
  type FinfoForeignRow,
  type FinfoRefusal,
} from "@/lib/market/foreign-finfo";

export const FINFO_CAPTURE_METHOD = "vndirect_finfo_eod" as const;

/** What scripts/fetch-foreign-finfo.ts writes for the importer. */
export type FinfoForeignFile = {
  meta: {
    source: typeof FINFO_FOREIGN_SOURCE;
    captureMethod: typeof FINFO_CAPTURE_METHOD;
    sessionDate: string;
    fetchedAt: string;
    rowCount: number;
    /** HOSE stocks and ETFs with any foreign trade; the evidence the session has data. */
    activeHoseInstruments: number;
  };
  rows: FinfoForeignRow[];
};

export type FinfoFetchResult =
  | { ok: true; file: FinfoForeignFile }
  | { ok: false; refusal: FinfoRefusal; detail: string };

type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type FinfoFetchOptions = {
  sessionDate: string;
  now: Date;
  fetchImpl: FetchLike;
  /** Attempts for a network error or a 5xx/429 answer. Default 3. */
  attempts?: number;
  /** Wait before attempt n+1, in ms. Default 2000 * n. Tests pass 0. */
  retryWaitMs?: (attempt: number) => number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Throws on a network failure that outlasts the retries, on a 4xx answer, and
 * on a changed response format ({@link FinfoFormatError}, never retried).
 * Returns a refusal, without throwing, when the source simply has nothing
 * storable for the session.
 */
export async function fetchFinfoForeignSession(options: FinfoFetchOptions): Promise<FinfoFetchResult> {
  const { sessionDate, now, fetchImpl } = options;
  const attempts = Math.max(1, options.attempts ?? 3);
  const retryWaitMs = options.retryWaitMs ?? ((attempt: number) => 2000 * attempt);
  const sleep = options.sleep ?? defaultSleep;
  const url = finfoForeignUrl(sessionDate);

  // Asked before the request: there is no point fetching a day that cannot be stored.
  // (With no rows the verdict is the clock refusal if there is one, else "no_rows".)
  const early = evaluateFinfoSession([], sessionDate, now);
  if (!early.ok && (early.refusal === "session_in_progress" || early.refusal === "future_date")) {
    return early;
  }

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
    try {
      const response = await fetchImpl(url, {
        headers: { accept: "application/json", "user-agent": "tradingbook-import" },
        signal: controller.signal,
      });
      if (response.status === 429 || response.status >= 500) {
        throw new Error(`HTTP ${response.status}`);
      }
      if (!response.ok) {
        // A 4xx will not improve on retry.
        lastError = new Error(`finfo foreigns: HTTP ${response.status} for ${sessionDate}`);
        break;
      }
      const rows = parseFinfoForeignResponse(await response.json(), sessionDate);
      const verdict = evaluateFinfoSession(rows, sessionDate, now);
      if (!verdict.ok) return verdict;
      return {
        ok: true,
        file: {
          meta: {
            source: FINFO_FOREIGN_SOURCE,
            captureMethod: FINFO_CAPTURE_METHOD,
            sessionDate,
            fetchedAt: now.toISOString(),
            rowCount: rows.length,
            activeHoseInstruments: verdict.activeHoseStocks,
          },
          rows,
        },
      };
    } catch (error) {
      if (error instanceof FinfoFormatError) throw error;
      lastError = error;
      if (attempt < attempts) await sleep(retryWaitMs(attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    message.startsWith("finfo foreigns:") ? message : `finfo foreigns: request failed for ${sessionDate}: ${message}`
  );
}
