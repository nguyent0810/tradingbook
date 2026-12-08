import { describe, expect, it } from "vitest";
import { buildVerdictUxCopy, computeGateFunnelSnapshot } from "./gate-funnel-copy";
import { computeDailyTradingDecision } from "@/lib/scanner/trading-decision";
import { BANNED_IMPERATIVE_PATTERNS } from "@/lib/trades/trade-suggestion-copy";
import type { Gate1Level } from "@/lib/scanner/gate2/types";

/**
 * ADR 0003: the app describes, it never instructs. The trade-suggestion copy was
 * already held to BANNED_IMPERATIVE_PATTERNS; the session verdict — the first
 * thing on the dashboard — was not, and said "Chỉ được phép vào lệnh nhỏ".
 */
function bannedHits(text: string): string[] {
  return BANNED_IMPERATIVE_PATTERNS.filter((re) => re.test(text)).map(String);
}

const GATE1: Gate1Level[] = ["PASS", "WARNING", "FAIL"];
const COUNTS = [
  { a: 0, b: 0 },
  { a: 1, b: 0 },
  { a: 0, b: 2 },
  { a: 2, b: 3 },
];

describe("session verdict copy — descriptive, never imperative (ADR 0003)", () => {
  for (const gate1Level of GATE1) {
    for (const { a, b } of COUNTS) {
      it(`decision explanation, Gate 1 ${gate1Level}, A=${a} B=${b}`, () => {
        const d = computeDailyTradingDecision({ gate1Level, candidateCountA: a, candidateCountB: b });
        expect(bannedHits(d.explanation)).toEqual([]);
      });
    }
  }

  for (const uxLevel of ["NO_TRADE", "PROBE", "TRADE"] as const) {
    for (const gate1 of GATE1) {
      it(`verdict headline and subtitle, ${uxLevel} / Gate 1 ${gate1}`, () => {
        const copy = buildVerdictUxCopy({
          uxLevel,
          persistedLevel: uxLevel === "TRADE" ? "NORMAL" : uxLevel,
          gate1,
          funnel: computeGateFunnelSnapshot(
            { candidateCountA: 2, candidateCountB: 3, candidateCountSurfaced: 4 },
            gate1
          ),
        });
        for (const text of [copy.headline, copy.subtitle, copy.persistedLevelNote]) {
          expect(bannedHits(text)).toEqual([]);
        }
      });
    }
  }
});
