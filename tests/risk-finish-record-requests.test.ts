import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { date, education, hazards, issue, ledgerFixture, type Body } from "./acceptance/helpers/launch-ux-d2-ledger";

it.each(["education", "broadcast", "tbm", "participation"] as const)("only a repeated request key reuses a %s record", async kind => {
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
  const [first, retry] = await Promise.all([post({ requestId }), post({ requestId })]);
  expect(retry).toEqual(first);
  expect(await post({ requestId, [count]: 8 })).toEqual(first);
  const events = await Promise.all([post({ requestId: randomUUID() }), post({ requestId: randomUUID(), [count]: 8 }), post({}), post({})]);
  expect(new Set([first, ...events].map(row => row.id)).size).toBe(5);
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
