/**
 * The "newest close per symbol" queries are raw SQL and no test here has a
 * database, so this pins their shape: one probe per symbol into the unique
 * (symbol_id, date) index. The shapes they replaced read every bar of every
 * symbol and only stayed fast with a second index in (symbol_id, date DESC)
 * order, which is no longer there.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** The SQL of every raw query in the file that reads stock_daily_bars. */
function barQueries(source) {
  return [...source.matchAll(/`([^`]*stock_daily_bars[^`]*)`/g)].map((m) => m[1]);
}

const files = {
  "src/lib/dashboard/latest-close-by-symbol.ts": 2,
  "src/lib/trades/unrealized-from-close.ts": 3,
};

describe("newest-close queries on stock_daily_bars", () => {
  for (const [path, count] of Object.entries(files)) {
    const queries = barQueries(read(path));

    it(`${path} has the ${count} queries this test knows`, () => {
      expect(queries).toHaveLength(count);
    });

    it(`${path}: no query sorts a symbol's whole history`, () => {
      for (const sql of queries) {
        expect(sql).not.toMatch(/DISTINCT\s+ON/i);
        expect(sql).not.toMatch(/PARTITION\s+BY\s+symbol_id/i);
      }
    });
  }

  it("each per-symbol lookup is a LATERAL probe with a LIMIT", () => {
    const perSymbol = Object.keys(files)
      .flatMap((path) => barQueries(read(path)))
      .filter((sql) => /unnest\(/i.test(sql));
    expect(perSymbol).toHaveLength(4);
    for (const sql of perSymbol) {
      expect(sql).toMatch(/CROSS JOIN LATERAL/i);
      expect(sql).toMatch(/WHERE symbol_id = s\.symbol_id/);
      expect(sql).toMatch(/ORDER BY date DESC LIMIT [12]\b/);
    }
  });
});
