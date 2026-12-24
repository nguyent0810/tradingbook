/**
 * The migration that drops the second (symbol_id, date) index of
 * stock_daily_bars only works, and only stays harmless, under conditions a
 * later edit could break without any error at build time. This pins them.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const migration = read(
  "prisma/migrations/20261222170000_drop_stock_daily_bars_desc_index/migration.sql"
);
const statements = migration
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

describe("20261222170000_drop_stock_daily_bars_desc_index", () => {
  it("is one statement, so it is not sent inside a transaction block", () => {
    // Prisma sends the file as one query. Postgres wraps a multi-statement
    // query in an implicit transaction, where DROP INDEX CONCURRENTLY fails.
    expect(statements).toHaveLength(1);
  });

  it("drops that one index, without locking writers, and touches nothing else", () => {
    expect(statements[0]).toBe(
      'DROP INDEX CONCURRENTLY IF EXISTS "stock_daily_bars_symbol_id_date_idx"'
    );
  });
});

describe("StockDailyBar in schema.prisma", () => {
  const schema = read("prisma/schema.prisma");
  const start = schema.indexOf("model StockDailyBar {");
  const model = schema.slice(start, schema.indexOf("\n}\n", start));
  const attributes = model
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("@@"));

  it("keeps the unique (symbol_id, date) index and the date index, and no other", () => {
    expect(attributes).toEqual([
      "@@unique([symbolId, date])",
      "@@index([date])",
      '@@map("stock_daily_bars")',
    ]);
  });
});
