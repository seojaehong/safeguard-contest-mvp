import { createClient } from "@supabase/supabase-js";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import type { FakeHazardData } from "./hazard-taxonomy-fakes";

type Row = Record<string, unknown>;
type ServerOptions = {
  pageSize?: number;
  omitCount?: boolean;
  /** 총수를 「*」로 준다(Content-Range: a-b/*) — SDK 는 count 를 NaN 으로 돌려준다 */
  unknownTotal?: boolean;
  continuation?: "fail" | "empty";
};

// Split a PostgREST list without splitting a nested IN or a quoted identifier.
function terms(list: string): string[] {
  const parts: string[] = [];
  let start = 0, depth = 0, quoted = false;
  for (let i = 0; i < list.length; i++) {
    const char = list[i];
    if (quoted && char === "\\") i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === "(") depth++;
    else if (!quoted && char === ")") depth--;
    else if (!quoted && !depth && char === ",") {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  if (depth || quoted) throw Error("Unclosed filter");
  return [...parts, list.slice(start)];
}

function predicate(column: string, value: string): (row: Row) => boolean {
  if (column === "or") {
    const conditions = terms(value.slice(1, -1)).map(term => {
      const dot = term.indexOf(".");
      return predicate(term.slice(0, dot), term.slice(dot + 1));
    });
    return row => conditions.some(test => test(row));
  }
  if (value.startsWith("eq.")) return row => row[column] === value.slice(3);
  if (!value.startsWith("in.(") || !value.endsWith(")")) throw Error("Unsupported filter " + value);
  const allowed = new Set(terms(value.slice(4, -1)).map(term => term.startsWith('"')
    ? term.slice(1, -1).replace(/\\(.)/gu, "$1") : term));
  return row => typeof row[column] === "string" && allowed.has(row[column]);
}

export function referenceServer(data: FakeHazardData, options: ServerOptions = {}) {
  const tables: Record<string, Row[]> = {
    safeclaw_hazard_taxonomy: data.taxonomy ?? [],
    safeclaw_hazard_library_links: (data.links ?? []).map((link, id) => ({ id, ...link })),
    safeclaw_hazard_library: data.library ?? []
  };
  const requests: URL[] = [];
  const client = createClient("https://reference.invalid", "offline-test", {
    global: { fetch: async (input, init) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      requests.push(url);
      if (Buffer.byteLength(req.url) > 6000) return Response.json({ message: "URL too long" }, { status: 414 });
      const query = url.searchParams;
      const table = url.pathname.split("/").at(-1)!;
      const filters = [...query].filter(([key]) => !["select", "order", "limit", "offset"].includes(key));
      const tests = filters.map(([key, value]) => predicate(key, value));
      const rows = tables[table].filter(row => tests.every(test => test(row)));
      const order = query.get("order")?.split(".")[0];
      if (order) rows.sort((a, b) => {
        const x = a[order] as string | number, y = b[order] as string | number;
        return x === y ? 0 : x < y ? -1 : 1;
      });
      const offset = Number(query.get("offset") ?? 0);
      const limit = Math.min(options.pageSize ?? 1000, Number(query.get("limit") ?? 1000));
      if (offset && options.continuation === "fail") return Response.json({ message: "page failed" }, { status: 400 });
      const page = offset && options.continuation === "empty" ? [] : rows.slice(offset, offset + limit);
      const headers = new Headers();
      if (!options.omitCount && req.headers.get("prefer")?.includes("count=exact")) {
        headers.set("Content-Range", (page.length ? offset + "-" + (offset + page.length - 1) : "*") + "/" + (options.unknownTotal ? "*" : rows.length));
      }
      return Response.json(page, { headers });
    } }
  });
  return { reader: supabaseHazardSuggestionReader(client), requests };
}
