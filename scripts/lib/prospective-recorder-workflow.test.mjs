/**
 * GitHub Actions conditions cannot be executed here, so this pins the text a
 * wrong edit would silently break: the registry lookup sits between resolving
 * the session and recording it, only the record step depends on it, and
 * recording again is a manual, off-by-default choice.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const yml = readFileSync(
  new URL("../../.github/workflows/prospective-recorder.yml", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function step(name) {
  const start = yml.indexOf(`      - name: ${name}\n`);
  if (start < 0) throw new Error(`step not found: ${name}`);
  const next = yml.indexOf("\n      - name: ", start + 1);
  return yml.slice(start, next < 0 ? undefined : next);
}
const condition = (name) => step(name).match(/^\s+if: (.+)$/m)?.[1] ?? null;

const CHECK = "Check whether the session is already recorded";
const RECORD = "Record the settled session";

describe("prospective-recorder.yml", () => {
  it("skips the record step for a recorded session unless a manual run asks to record again", () => {
    expect(condition(RECORD)).toBe(
      "steps.recorded.outputs.recorded != 'true' || (github.event_name == 'workflow_dispatch' && inputs.record_again == true)"
    );
  });

  it("looks the session up after resolving it and before recording it", () => {
    const order = [
      "Check out registry branch as a separate worktree",
      "Append outcomes for earlier decisions",
      "Resolve session by wall clock (Asia/Ho_Chi_Minh)",
      CHECK,
      RECORD,
      "Commit and push registry",
    ].map((n) => yml.indexOf(`      - name: ${n}\n`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(step(CHECK)).toContain("id: recorded");
    expect(step(CHECK)).toContain(
      'node scripts/check-recorder-session.mjs --dir "$REGISTRY_DIR" --session "$SESSION"'
    );
  });

  it("a failed lookup answers 'not recorded' instead of failing the run", () => {
    const text = step(CHECK);
    expect(condition(CHECK)).toBeNull();
    expect(text).toMatch(/else\n(?:.*\n)*?\s+echo "recorded=false" >> "\$GITHUB_OUTPUT"\n\s+exit 0\n/);
  });

  it("no other step depends on the lookup", () => {
    const names = [...yml.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);
    for (const name of names) {
      if (name === RECORD || name === CHECK) continue;
      expect(step(name), name).not.toContain("steps.recorded");
    }
  });

  it("record_again is a manual input that defaults to false", () => {
    expect(yml).toMatch(/\n      record_again:\n(?:.*\n){1,6}?\s+type: boolean\n\s+default: false\n/);
  });

  it("the recorder command itself is unchanged", () => {
    expect(step(RECORD)).toContain(
      'run: npx tsx scripts/replay/record-prospective-session.ts --session "${{ steps.wallclock.outputs.session }}" --out "$REGISTRY_DIR"'
    );
  });
});
