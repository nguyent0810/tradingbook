import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #31 safety guard: only cron routes may reach the Claude API. Walks the import
 * graph (static, dynamic and re-exports) from every page, layout, component and
 * non-cron route, and fails if any of them reaches `claude-provider.ts` or the
 * SDK itself.
 */

const SRC = path.resolve(__dirname, "../..");
const APP = path.join(SRC, "app");
const CRON = path.join(APP, "api", "cron");
const CLAUDE_PROVIDER = path.join(SRC, "lib", "commentary", "claude-provider.ts");
const SDK = "@anthropic-ai/sdk";
const EXTS = [".ts", ".tsx", ".js", ".mjs"];
const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (/\.(tsx?|m?js)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function resolveLocal(spec: string, fromFile: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  const candidates = [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => path.join(base, "index" + e))];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null;
}

/** Returns the import chain to a forbidden target, or null. */
function findForbiddenPath(entry: string): string[] | null {
  const parent = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  const chain = (file: string, last: string) => {
    const out = [last];
    for (let f: string | null = file; f; f = parent.get(f) ?? null) out.unshift(path.relative(SRC, f));
    return out;
  };
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (file === CLAUDE_PROVIDER) return chain(parent.get(file) ?? file, path.relative(SRC, file));
    if (file.includes(`${path.sep}generated${path.sep}`)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (!spec) continue;
      if (spec === SDK || spec.startsWith(`${SDK}/`)) return chain(file, spec);
      const resolved = resolveLocal(spec, file);
      if (resolved && !parent.has(resolved)) {
        parent.set(resolved, file);
        queue.push(resolved);
      }
    }
  }
  return null;
}

const publicEntries = [
  ...listFiles(APP).filter((f) => !f.startsWith(CRON + path.sep)),
  ...listFiles(path.join(SRC, "components")),
];

describe("Claude provider import guard (#31)", () => {
  it("finds the public entry points it is meant to check", () => {
    expect(publicEntries.some((f) => f.endsWith(path.join("(light)", "dashboard", "page.tsx")))).toBe(true);
    expect(publicEntries.length).toBeGreaterThan(20);
  });

  it("detects the provider when it is reachable (cron route sanity check)", () => {
    const cronRoute = path.join(CRON, "session-commentary", "route.ts");
    expect(findForbiddenPath(cronRoute)).not.toBeNull();
  });

  it("no page, layout, component or non-cron route reaches claude-provider or the SDK", () => {
    const offenders = publicEntries
      .map((f) => findForbiddenPath(f))
      .filter((p): p is string[] => p != null)
      .map((p) => p.join(" → "));
    expect(offenders).toEqual([]);
  }, 240_000);
});
