/**
 * One GET against finfo with retries. The network is a parameter, so callers
 * are tested without it.
 */
export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type FinfoGetOptions = {
  fetchImpl: FetchLike;
  /** Attempts for a network error or a 5xx/429 answer. Default 3. */
  attempts?: number;
  /** Wait before attempt n+1, in ms. Default 2000 * n. */
  retryWaitMs?: (attempt: number) => number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Throws when the retries are used up, and at once on any other 4xx. */
export async function finfoGetJson(url: string, options: FinfoGetOptions): Promise<unknown> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const retryWaitMs = options.retryWaitMs ?? ((attempt: number) => 2000 * attempt);
  const sleep = options.sleep ?? defaultSleep;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
    let status: number | null = null;
    try {
      const response = await options.fetchImpl(url, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: controller.signal,
      });
      if (response.ok) return await response.json();
      status = response.status;
    } catch (error) {
      // A network error or a timeout: worth another attempt.
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
    if (status !== null) {
      lastError = new Error(`finfo answered HTTP ${status}`);
      if (status < 500 && status !== 429) throw lastError;
    }
    if (attempt < attempts) await sleep(retryWaitMs(attempt));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
