import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { supabaseLedgerStore, type AssessmentRow } from "@/lib/risk-v0/ledger-store";

const scope = { organizationId: "org", siteId: "site" };

function setup(count: number, failSecond = false) {
  const calls: URL[] = [];
  const rows = Array.from({ length: count }, (_, i) => ({ id: String(i), cycle_id: "c", display_order: i }));
  let saved: { id?: string }[] = rows;
  const client = createClient("http://localhost", "synthetic", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      calls.push(url);
      const offset = Number(url.searchParams.get("offset"));
      if (failSecond && offset) return Response.json({ code: "DOWN", message: "offline" }, { status: 400 });
      if (init?.method === "PATCH") return Response.json([]);
      const ids = url.searchParams.get("id")?.slice(4, -1).split(",");
      const data = init?.method === "POST"
        ? (saved = (JSON.parse(String(init.body)) as { id?: string }[]).map((r, i) => ({ ...r, id: r.id ?? String(i) })))
        : ids ? saved.filter(r => ids.includes(r.id!)) : rows;
      return Response.json(data.slice(offset, offset + Math.min(1000, Number(url.searchParams.get("limit") ?? 1000))));
    } }
  });
  return { calls, rows, store: supabaseLedgerStore(client) };
}

it.each([999, 1000, 1001])("08 reads %i assessments with the same sort on every page", async count => {
  const { store, calls, rows } = setup(count);
  const data = await store.listAssessments(scope, "c");
  expect(data).toHaveLength(count);
  expect(data.map(r => r.id)).toEqual(rows.map(r => r.id));
  for (const url of calls) {
    expect(url.searchParams.get("order")).toBe("display_order.asc.nullslast,created_at.asc,id.asc");
    expect(url.searchParams.get("site_id")).toBe("eq.site");
    expect(url.searchParams.get("organization_id")).toBe("eq.org");
    expect(url.searchParams.get("cycle_id")).toBe("eq.c");
  }
});

it("08 propagates errors on page two", async () => {
  await expect(setup(1001, true).store.listActions(scope, "c")).rejects.toMatchObject({ code: "DOWN" });
});

it("08 reads all long lists and limits hazard lookup URLs", async () => {
  const { store, rows, calls } = setup(1001);
  for (const list of [store.listCycles, store.listActions, store.listActionEvents, store.listBindings,
    store.listScales, store.listSharing, store.listParticipation, store.listDecisions, store.listSourceFiles, store.listOrgScales]) {
    expect(await list(scope, "c")).toHaveLength(rows.length);
  }
  expect(await store.organizationsOwnedBy("u")).toHaveLength(rows.length);
  expect(await store.sitesOf(["org"])).toHaveLength(rows.length);
  expect(await store.listRecordArtifacts(scope, "c")).toHaveLength(3 * rows.length);
  expect((await store.knownHazardIds(scope, rows.map(r => r.id))).size).toBe(rows.length);
  expect(calls.filter(url => url.pathname.endsWith("/ra_hazards")).length).toBeGreaterThan(1);
});

it("08 returns every inserted assessment and issued ID beyond the cap", async () => {
  const { store, rows } = setup(1001);
  const inserted = await store.insertAssessments(scope, rows.map(({ cycle_id, display_order }) => ({ cycle_id, display_order } as AssessmentRow)));
  expect(inserted).toHaveLength(1001);
  expect(inserted.at(-1)?.display_order).toBe(1000);
  expect(new Set(await store.issueHazards(scope, "c", 1001)).size).toBe(1001);
});

it("05 filters the real PATCH by version and rejects zero rows", async () => {
  const { store, calls } = setup(0);
  await expect(store.updateAssessment(scope, "a", {}, "2026-12-21T01:02:03.123456Z")).rejects.toMatchObject({ code: "STALE" });
  expect(calls[0].searchParams.get("updated_at")).toBe("eq.2026-12-21T01:02:03.123456Z");
});