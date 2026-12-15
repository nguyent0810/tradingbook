/**
 * In-memory stand-in for the Prisma calls the risk-lock, capital-ledger, Settings and
 * closeTrade code paths make — just enough `where`/`orderBy` to exercise them end to
 * end in tests. Not a general Prisma fake.
 */

type Row = Record<string, unknown>;

let seq = 0;
const nextId = (p: string) => `${p}${++seq}`;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => row[k] === v);
}

function pick<T extends Row>(row: T, select: Row | undefined): Row {
  if (!select) return { ...row };
  const out: Row = {};
  for (const k of Object.keys(select)) out[k] = row[k];
  return out;
}

function sortBy(rows: Row[], orderBy: unknown): Row[] {
  const specs = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Record<string, "asc" | "desc">[];
  return rows.slice().sort((a, b) => {
    for (const spec of specs) {
      const [k, dir] = Object.entries(spec)[0];
      const av = a[k] instanceof Date ? (a[k] as Date).getTime() : (a[k] as number);
      const bv = b[k] instanceof Date ? (b[k] as Date).getTime() : (b[k] as number);
      if (av !== bv) return (av < bv ? -1 : 1) * (dir === "desc" ? -1 : 1);
    }
    return 0;
  });
}

function table(prefix: string, rows: Row[], defaults: () => Row = () => ({})) {
  return {
    rows,
    findMany: async (a: { where?: Row; select?: Row; orderBy?: unknown } = {}) =>
      sortBy(rows.filter((r) => matches(r, a.where)), a.orderBy).map((r) => pick(r, a.select)),
    findFirst: async (a: { where?: Row; select?: Row; orderBy?: unknown } = {}) => {
      const r = sortBy(rows.filter((x) => matches(x, a.where)), a.orderBy)[0];
      return r ? pick(r, a.select) : null;
    },
    findUnique: async (a: { where: Row; select?: Row }) => {
      const r = rows.find((x) => matches(x, a.where));
      return r ? pick(r, a.select) : null;
    },
    create: async (a: { data: Row }) => {
      const row = { id: nextId(prefix), createdAt: new Date(), ...defaults(), ...a.data };
      rows.push(row);
      return row;
    },
    update: async (a: { where: Row; data: Row }) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error("not found");
      Object.assign(r, a.data);
      return r;
    },
    upsert: async (a: { where: Row; update: Row; create: Row }) => {
      const r = rows.find((x) => matches(x, a.where));
      if (r) return Object.assign(r, a.update);
      const row = { id: nextId(prefix), createdAt: new Date(), ...a.create };
      rows.push(row);
      return row;
    },
  };
}

export function createFakeRiskDb() {
  const prisma = {
    capitalEvent: table("cap", [], () => ({ correctsEventId: null })),
    trade: table("trade", []),
    haltReview: table("review", []),
    riskLockEvent: table("lock", [], () => ({ reason: null, detail: null })),
    userTradingSettings: table("settings", []),
    /** Raw SQL is only the per-user advisory lock; recorded so tests can assert it. */
    rawCalls: [] as { sql: string; values: unknown[] }[],
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]): Promise<number> => {
      prisma.rawCalls.push({ sql: strings.join("?"), values });
      return 0;
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(prisma),
  };
  return {
    prisma,
    reset() {
      for (const t of [prisma.capitalEvent, prisma.trade, prisma.haltReview, prisma.riskLockEvent, prisma.userTradingSettings]) {
        t.rows.length = 0;
      }
      prisma.rawCalls.length = 0;
    },
  };
}

export const fakeRiskDb = createFakeRiskDb();
