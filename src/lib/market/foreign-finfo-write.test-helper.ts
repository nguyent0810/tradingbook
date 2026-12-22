/**
 * An in-memory foreign_trade_daily with real transaction semantics: what a
 * transaction writes is visible only if its callback resolves.
 */
import type { PrismaClient } from "@/generated/prisma/client";

export type StoredForeignRow = {
  id: string;
  symbolId: string;
  sessionDate: Date;
  captureMethod: string;
  source: string;
  buyVolume: number;
  [key: string]: unknown;
};

export function makeFakeForeignDb(
  seed: StoredForeignRow[] = [],
  options: {
    failOnWrite?: number;
    /** Runs on the stored rows right after they were read: another writer getting in between. */
    afterRead?: (rows: StoredForeignRow[]) => void;
  } = {}
) {
  const state = { rows: seed.map((r) => ({ ...r })), writesOutsideTransaction: 0, transactions: 0 };
  let nextId = 1;

  function table(rows: StoredForeignRow[], counter: { writes: number }) {
    const beforeWrite = () => {
      counter.writes += 1;
      if (options.failOnWrite === counter.writes) throw new Error("connection lost");
    };
    return {
      async findMany(args: { where: { sessionDate: Date } }) {
        const t = args.where.sessionDate.getTime();
        const found = rows.filter((r) => r.sessionDate.getTime() === t).map((r) => ({ ...r }));
        options.afterRead?.(rows);
        return found;
      },
      async createMany(args: { data: Omit<StoredForeignRow, "id">[] }) {
        beforeWrite();
        for (const d of args.data) rows.push({ ...(d as StoredForeignRow), id: `new-${nextId++}` });
        return { count: args.data.length };
      },
      async updateMany(args: { where: { id: string; captureMethod?: string }; data: Partial<StoredForeignRow> }) {
        beforeWrite();
        const { id, captureMethod } = args.where;
        const hit = rows.filter((r) => r.id === id && (captureMethod === undefined || r.captureMethod === captureMethod));
        for (const row of hit) Object.assign(row, args.data);
        return { count: hit.length };
      },
    };
  }

  const prisma = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      state.transactions += 1;
      const draft = state.rows.map((r) => ({ ...r }));
      const result = await fn({ foreignTradeDaily: table(draft, { writes: 0 }) });
      state.rows = draft;
      return result;
    },
  };
  return { prisma: prisma as unknown as Pick<PrismaClient, "$transaction">, state };
}
