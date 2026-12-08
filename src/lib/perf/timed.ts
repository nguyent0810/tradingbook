/**
 * Logs how long one server-side step took, as `[perf] <label> <n>ms`, and returns
 * the step's result unchanged (a throw is logged with its duration and rethrown).
 *
 * Filter Vercel logs on `[perf]` to see where a slow screen spends its time.
 * `performance.now()` is a monotonic timer, not the wall clock, so it is safe
 * inside `"use cache"` scopes and prerendered code.
 */
export async function timed<T>(label: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    const result = await run();
    console.log(`[perf] ${label} ${Math.round(performance.now() - start)}ms`);
    return result;
  } catch (e) {
    console.log(`[perf] ${label} ${Math.round(performance.now() - start)}ms (threw)`);
    throw e;
  }
}

/** Synchronous counterpart of {@link timed}, for CPU-only steps. */
export function timedSync<T>(label: string, run: () => T): T {
  const start = performance.now();
  try {
    return run();
  } finally {
    console.log(`[perf] ${label} ${Math.round(performance.now() - start)}ms`);
  }
}
