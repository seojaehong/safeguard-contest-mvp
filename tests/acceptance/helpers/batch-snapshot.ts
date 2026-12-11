import { createClient } from "@supabase/supabase-js";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

export const fixtures = "tests/acceptance/fixtures/first-time-batch-lookup";
type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
let snapshot: Tables | undefined;

export type Select = { table: string; condition: string; offset: number; limit: number; matches: number };

function valuesIn(filter: string) {
  return [...new Set(filter.slice(4, -1).split(",").map(v => v.replace(/^"|"$/g, "")))].sort();
}

function condition(column: string, value: string): [string, (row: Row) => boolean] {
  if (column === "or") {
    // PostgREST groups IN values inside parentheses, e.g. (ref.in.(a,b),ref2.eq.c).
    const terms = value.slice(1, -1).split(/,(?![^()]*\))/u).map(term => {
      const match = /^(\w+)\.(.+)$/u.exec(term);
      if (!match) throw Error(`Unsupported OR filter: ${term}`);
      return condition(match[1], match[2]);
    });
    return [JSON.stringify(["or", terms.map(([key]) => key).sort()]), row => terms.some(([, test]) => test(row))];
  }
  const contains = /^ilike\.\*(.+)\*$/u.exec(value);
  if (contains) {
    const word = contains[1].toLowerCase();
    return [JSON.stringify([column, "contains", word]), row => String(row[column] ?? "").toLowerCase().includes(word)];
  }
  if (value === "is.null") return [JSON.stringify([column, null]), row => row[column] === null];
  if (!value.startsWith("eq.") && !/^in\.\(.*\)$/.test(value)) throw Error(`Unsupported filter: ${column}=${value}`);
  const values = value.startsWith("eq.") ? [value.slice(3)] : valuesIn(value);
  const set = new Set(values);
  return [JSON.stringify([column, values]), row => row[column] != null && set.has(String(row[column]))];
}

// Use the real query builder. Count each dispatched GET, including empty pages.
export function snapshotClient(failAt?: number) {
  const tables = snapshot ??= JSON.parse(gunzipSync(readFileSync(`${fixtures}/reference-tables.json.gz`)).toString("utf8")) as Tables;
  const requests: Select[] = [];
  const matchingRows = new Map<string, Set<Row>>();
  let failures = 0;
  const client = createClient<WorkspaceDatabase>("https://snapshot.invalid", "offline-test", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const table = url.pathname.split("/").at(-1)!;
      if (request.method !== "GET" || url.origin !== "https://snapshot.invalid" || !Object.hasOwn(tables, table)) {
        throw Error(`Unexpected snapshot request: ${request.method} ${url}`);
      }
      const query = url.searchParams;
      const filters = [...query].filter(([k]) => !["select", "order", "limit", "offset"].includes(k))
        .map(([k, v]) => condition(k, v));
      const rows = tables[table].filter(row => filters.every(([, predicate]) => predicate(row)));
      const distinct = matchingRows.get(table) ?? new Set<Row>();
      for (const row of rows) distinct.add(row);
      matchingRows.set(table, distinct);
      const offset = Number(query.get("offset") ?? 0);
      const limit = Math.min(Number(query.get("limit") ?? 1000), 1000);
      requests.push({ table, condition: JSON.stringify(filters.map(([key]) => key).sort()), offset, limit, matches: rows.length });
      if (requests.length === failAt) {
        failures++;
        return Response.json({ message: "injected SELECT failure" }, { status: 400 });
      }
      const order = query.get("order")?.split(",") ?? [];
      if (order.length) rows.sort((a, b) => {
        for (const rule of order) {
          const [key, dir] = rule.split(".");
          const x = a[key] as string | number, y = b[key] as string | number;
          if (x !== y) return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
        }
        return 0;
      });
      const columns = query.get("select");
      const page = rows.slice(offset, offset + limit);
      return Response.json(!columns || columns === "*" ? page :
        page.map(row => Object.fromEntries(columns.split(",").map(key => [key, row[key]]))));
    } },
  });
  return { client, requests, matchingRows, get failures() { return failures; } };
}

export function counts({ requests, matchingRows }: ReturnType<typeof snapshotClient>) {
  const seen = new Set<string>(), pages = new Map<string, Set<number>>();
  const extraByTable = new Map<string, number>();
  const duplicates: string[] = [];
  let extra = 0;
  for (const { table, condition, offset, limit, matches } of requests) {
    const group = JSON.stringify([table, condition]);
    const key = JSON.stringify([group, offset]);
    if (seen.has(key)) duplicates.push(table);
    seen.add(key);
    const offsets = pages.get(group) ?? new Set<number>();
    offsets.add(offset);
    pages.set(group, offsets);
    // Only real continuation pages of a >1000-row result qualify for the allowance.
    if (offset > 0 && offset % 1000 === 0 && offset < matches && limit > 0) {
      extra++;
      extraByTable.set(table, (extraByTable.get(table) ?? 0) + 1);
    }
  }
  const invalidPages = requests.filter(({ table, condition, offset, matches }) => offset > 0 &&
    (offset % 1000 !== 0 || offset >= matches || !pages.get(JSON.stringify([table, condition]))?.has(offset - 1000)));
  const overBudget = [...extraByTable].filter(([table, n]) => n > Math.ceil(matchingRows.get(table)!.size / 1000) - 1);
  return { total: requests.length, base: requests.length - extra, extra, duplicates, invalidPages, overBudget };
}
