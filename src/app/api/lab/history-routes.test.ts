/** The two history routes give the NEWEST rows of the range, oldest first. */
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Query = { where: { sessionDate?: { gte?: Date; lte?: Date } }; orderBy: { sessionDate: "asc" | "desc" }; take: number };
const queries = vi.hoisted(() => [] as unknown[]);

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000);
const iso = (i: number) => day(i).toISOString().slice(0, 10);

vi.mock("@/lib/session", () => ({ getSession: async () => ({ user: "u" }) }));
vi.mock("@/lib/prisma", () => {
  const findMany = async (q: Query) => {
    queries.push(q);
    return Array.from({ length: 400 }, (_, i) => ({ sessionDate: day(i), agent: { slug: "a" }, navVnd: BigInt(i) }))
      .filter((r) => (!q.where.sessionDate?.gte || r.sessionDate >= q.where.sessionDate.gte) && (!q.where.sessionDate?.lte || r.sessionDate <= q.where.sessionDate.lte))
      .sort((a, b) => (q.orderBy.sessionDate === "asc" ? 1 : -1) * (a.sessionDate.getTime() - b.sessionDate.getTime()))
      .slice(0, q.take);
  };
  return { prisma: { agentPerformanceDaily: { findMany }, marketRegimeSnapshot: { findMany } } };
});

import { GET as regimes } from "./regime/history/route";
import { GET as performance } from "../paper-lab/performance/route";

beforeEach(() => void queries.splice(0));

const days = async (name: "regimes" | "performance", query = "") => {
  const url = `http://localhost/x${query}`;
  const body = await (name === "regimes" ? await regimes(new Request(url)) : await performance(new NextRequest(url))).json();
  return ((body.history ?? body.series) as { sessionDate: string }[]).map((r) => r.sessionDate);
};

it.each(["regimes", "performance"] as const)("%s", async (name) => {
  const all = await days(name);
  expect([all.length, all[0], all.at(-1)]).toEqual([365, iso(35), iso(399)]);
  // Both ends of the range count.
  expect(await days(name, `?from=${iso(10)}&to=${iso(12)}`)).toEqual([iso(10), iso(11), iso(12)]);
});
