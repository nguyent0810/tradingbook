/**
 * Starts the "Production bar import" GitHub Actions workflow through the REST
 * `workflow_dispatch` endpoint.
 *
 * Why: GitHub's own `schedule` trigger started that workflow 6–21 hours late in
 * December 2026 (some runs landed in the middle of the next session), and the
 * prospective recorder that follows it cannot record a session after the next
 * open. Vercel Cron fires on time, so it dispatches the workflow and the GitHub
 * schedule stays only as a fallback. Every run first asks the database whether
 * the settled session is already imported and cancels itself if so, so a
 * duplicate dispatch is harmless. This route never sends the `force` input.
 *
 * Pure apart from the injected `fetch`: no env, no clock.
 */

export const BAR_IMPORT_WORKFLOW_FILE = "production-bar-import.yml";
export const BAR_IMPORT_DEFAULT_REPO = "nguyent0810/tradingbook";
export const BAR_IMPORT_DEFAULT_REF = "main";

export type BarImportDispatchConfig = {
  /** GitHub token with Actions read/write on the repository. */
  token: string;
  /** `owner/name`. */
  repo: string;
  /** Branch the workflow file is read from. */
  ref: string;
};

export type BarImportDispatchResult =
  | { ok: true; status: number }
  | { ok: false; status: number | null; error: string };

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }
) => Promise<{ status: number; text: () => Promise<string> }>;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Reads the dispatch config from env. Returns an error string (never the token)
 * when the token is missing or the repo slug is malformed.
 */
export function readBarImportDispatchConfig(
  env: Record<string, string | undefined>
): { ok: true; config: BarImportDispatchConfig } | { ok: false; error: string } {
  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) {
    return {
      ok: false,
      error:
        "GITHUB_DISPATCH_TOKEN is not configured — add a GitHub token with Actions read/write on the repository to Vercel Production env and redeploy.",
    };
  }
  const repo = env.GITHUB_DISPATCH_REPO?.trim() || BAR_IMPORT_DEFAULT_REPO;
  if (!REPO_PATTERN.test(repo)) {
    return { ok: false, error: "GITHUB_DISPATCH_REPO must look like owner/name." };
  }
  const ref = env.GITHUB_DISPATCH_REF?.trim() || BAR_IMPORT_DEFAULT_REF;
  return { ok: true, config: { token, repo, ref } };
}

/**
 * POSTs the dispatch. GitHub answers 204 with an empty body on success. The
 * error text carries GitHub's status and (truncated) message, never the token.
 */
export async function dispatchBarImport(
  config: BarImportDispatchConfig,
  fetchImpl: FetchLike,
  signal?: AbortSignal
): Promise<BarImportDispatchResult> {
  const url = `https://api.github.com/repos/${config.repo}/actions/workflows/${BAR_IMPORT_WORKFLOW_FILE}/dispatches`;
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${config.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "bar-import-trigger",
      },
      body: JSON.stringify({ ref: config.ref }),
      signal,
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    return { ok: false, status: null, error: `GitHub request failed (${name}).` };
  }
  if (res.status >= 200 && res.status < 300) {
    return { ok: true, status: res.status };
  }
  let detail = "";
  try {
    detail = (await res.text()).slice(0, 300);
  } catch {
    detail = "";
  }
  return {
    ok: false,
    status: res.status,
    error: `GitHub answered HTTP ${res.status}${detail ? `: ${detail}` : ""}`,
  };
}
