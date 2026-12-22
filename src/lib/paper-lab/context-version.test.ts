import { describe, expect, it } from "vitest";
import {
  PAPER_BAR_WINDOW_FIXED_VERSION,
  PAPER_CONTEXT_SCHEMA_VERSION,
  contextVersionAtLeast,
} from "@/lib/paper-lab/constants";

describe("contextVersionAtLeast", () => {
  it("compares versions by number, not as text", () => {
    expect(contextVersionAtLeast("2.1.0", "2.1.0")).toBe(true);
    expect(contextVersionAtLeast("2.10.0", "2.9.0")).toBe(true);
    expect(contextVersionAtLeast("3.0.0", "2.1.0")).toBe(true);
    expect(contextVersionAtLeast("2.0.0", "2.1.0")).toBe(false);
    expect(contextVersionAtLeast("2.0.9", "2.1.0")).toBe(false);
  });

  it("is false for a missing or malformed version", () => {
    expect(contextVersionAtLeast(null, "2.1.0")).toBe(false);
    expect(contextVersionAtLeast("2.1", "2.1.0")).toBe(false);
    expect(contextVersionAtLeast("latest", "2.1.0")).toBe(false);
  });

  it("the current context is on or after the bar-window fix", () => {
    expect(contextVersionAtLeast(PAPER_CONTEXT_SCHEMA_VERSION, PAPER_BAR_WINDOW_FIXED_VERSION)).toBe(true);
    expect(contextVersionAtLeast("2.0.0", PAPER_BAR_WINDOW_FIXED_VERSION)).toBe(false);
  });
});
