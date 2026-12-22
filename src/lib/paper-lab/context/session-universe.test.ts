import { describe, expect, it } from "vitest";
import {
  PAPER_LAB_CANDIDATE_BUNDLES,
  PAPER_LAB_MAX_CANDIDATES,
  composeUniverse,
} from "@/lib/paper-lab/context/session-universe";

const names = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(2, "0")}`);

describe("composeUniverse", () => {
  it("puts held symbols first and gives every one of them a bundle", () => {
    const u = composeUniverse({ held: ["VND", "CSM"], candidates: names("C", 30) });

    expect(u.symbols.slice(0, 2)).toEqual(["CSM", "VND"]);
    expect(u.bundleSymbols.slice(0, 2)).toEqual(["CSM", "VND"]);
    // With 30 candidates ahead of them, held symbols used to fall outside the
    // first 15 and got no bundle.
    expect(u.bundleSymbols).toHaveLength(2 + PAPER_LAB_CANDIDATE_BUNDLES);
    expect(u.bundleSymbols.slice(2)).toEqual(names("C", 15));
  });

  it("never drops a held symbol, however many there are", () => {
    const held = names("H", 45);
    const u = composeUniverse({ held, candidates: names("C", 30) });

    expect(u.heldSymbols).toEqual(held);
    expect(u.symbols.slice(0, 45)).toEqual(held);
    expect(u.bundleSymbols.slice(0, 45)).toEqual(held);
    expect(u.symbols).toHaveLength(45 + PAPER_LAB_MAX_CANDIDATES);
  });

  it("keeps the candidates in rank order and caps them", () => {
    const u = composeUniverse({ held: [], candidates: names("C", 50) });
    expect(u.candidateSymbols).toEqual(names("C", PAPER_LAB_MAX_CANDIDATES));
    expect(u.bundleSymbols).toEqual(names("C", PAPER_LAB_CANDIDATE_BUNDLES));
  });

  it("lists a symbol that is both held and a candidate once, as held", () => {
    const u = composeUniverse({ held: ["FPT"], candidates: ["HPG", "fpt ", "HPG", "VNM"] });
    expect(u.symbols).toEqual(["FPT", "HPG", "VNM"]);
    expect(u.candidateSymbols).toEqual(["HPG", "VNM"]);
  });

  it("is empty when nothing is held and the scan found nothing", () => {
    expect(composeUniverse({ held: [], candidates: [] })).toEqual({
      symbols: [],
      heldSymbols: [],
      candidateSymbols: [],
      bundleSymbols: [],
    });
  });
});
