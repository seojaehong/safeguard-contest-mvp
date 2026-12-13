import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseLedgerStore } from "@/lib/risk-v0/ledger-store";
import { expect, it } from "vitest";
import { date, education, hazards, issue, ledgerFixture, type Body } from "./acceptance/helpers/launch-ux-d2-ledger";

it.each(["education", "broadcast", "tbm", "participation"] as const)("each successful POST creates a separate %s record", async kind => {
  const fixture = ledgerFixture();
  const scope = await fixture.seed(true);
  const artifactId = kind === "participation" ? "" : await issue(fixture, scope, kind);
  const path = kind === "tbm" ? "tbm-logs" : kind === "participation" ? kind : "sharing";
  const input: Body = kind === "education" ? education(scope, artifactId)
    : kind === "participation" ? { ...scope, stage: "risk_determination", method: "site_walkthrough", heldAt: date, participantCount: 3, participantRoles: "작업자" }
    : kind === "tbm" ? { ...scope, artifactId, assessmentId: fixture.tables.assessments[1].id, taskLabel: "하역", hazard: hazards[1], workDate: date, principalCount: 3, contractorCount: 0, facilitator: "반장", confirmed: true }
    : { ...scope, artifactId, timing: "after", method: "posting", sharedAt: date, audience: "하역반", audienceCount: 3 };
  const count = kind === "tbm" ? "principalCount" : kind === "participation" ? "participantCount" : "audienceCount";
  const post = async (fields: Body) => {
    const result = await fixture.api("POST", path, { ...input, ...fields });
    expect(result.status).toBe(201);
    return result.body[kind === "participation" ? kind : "sharing"] as { id: string };
  };
  const requestId = randomUUID();
  const events = await Promise.all([post({ requestId }), post({ requestId }), post({ requestId, [count]: 8 }), post({}), post({})]);
  expect(new Set(events.map(row => row.id)).size).toBe(events.length);
  expect(kind === "participation" ? fixture.tables.participation : fixture.tables.sharing).toHaveLength(events.length);
});

it("validates card membership from the issued copy and accepts unlisted legacy cards", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  const artifactId = await issue(f, scope, "tbm");
  const entry = { ...scope, artifactId, assessmentId: f.tables.assessments[0].id, workDate: date, taskLabel: "하역", hazard: hazards[0], facilitator: "반장", principalCount: 1, contractorCount: 0, confirmed: true };
  expect((await f.api("POST", "tbm-logs", entry)).status).toBe(400);
  const list = await f.api("GET", "records", {}, new URLSearchParams(scope));
  expect(list.body.tbmCards).toMatchObject([{ id: artifactId, shownAssessmentIds: f.tables.assessments.slice(1).map(row => row.id) }]);
  Object.assign(f.tables.artifacts[0], { template_version: null });
  expect((await f.api("POST", "tbm-logs", entry)).status).toBe(201);
});

it("accepts education without a handout and rejects a different course on the issued handout", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  const valid = education(scope, await issue(f, scope, "education"));
  for (const materialId of [undefined, "", null]) expect.soft((await f.api("POST", "sharing", { ...valid, materialId })).status).toBe(201);
  expect((await f.api("POST", "sharing", { ...valid, course: "regular" })).status).toBe(400);
});

it("keeps the issued card when newer materials fill the database response limit", async () => {
  const rows = [...Array.from({ length: 1000 }, (_, i) => ({ id: String(i), template_id: i % 2 ? "education" : "broadcast" })),
    { id: "old-card", template_id: "tbm" }];
  const client = createClient("http://127.0.0.1", "fixture", { global: { fetch: async input => {
    const query = new URL(String(input)).searchParams;
    expect(query.get("organization_id")).toBe("eq.org");
    expect(query.get("site_id")).toBe("eq.site");
    expect(query.get("cycle_id")).toBe("eq.cycle");
    const filter = query.get("template_id");
    return Response.json(rows.filter(r => filter === "eq." + r.template_id || filter?.includes('"' + r.template_id + '"')
      || filter?.startsWith("in.(") && filter.slice(4, -1).split(",").includes(r.template_id)).slice(0, 1000));
  } } });
  const list = await supabaseLedgerStore(client).listRecordArtifacts({ organizationId: "org", siteId: "site" }, "cycle");
  expect(list.map(item => item.id)).toContain("old-card");
  expect(list).toHaveLength(1001);
});

it.each(["education", "broadcast"] as const)("returns the original %s download name from issuance history", async kind => {
  const f = ledgerFixture();
  const scope = await f.seed(true, "겨울:평가 r3");
  const exported = await f.api("POST", kind === "education" ? "education-exports" : "meeting-exports",
    { ...scope, kind, course: "hire", educationDate: date });
  expect(exported.status).toBe(201);
  const { fileName } = exported.body.download as { fileName: string };
  expect(fileName).toMatch(/겨울_평가 r3_.*_SafeClaw\.pptx$/u);
  const history = await f.api("GET", "records", {}, new URLSearchParams(scope));
  expect(history.body.materials).toMatchObject([{ kind, fileName }]);
});
