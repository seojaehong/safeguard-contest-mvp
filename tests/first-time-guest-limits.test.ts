import { afterEach, expect, it, vi } from "vitest";
import { GUEST_JOB_LIMIT_MESSAGE } from "@/lib/risk-v0/first-time/choices";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { fakeHazardReader, libraryRow, link } from "./helpers/hazard-taxonomy-fakes";

afterEach(() => vi.unstubAllEnvs());

it("returns BAD_INPUT when sizing a body nested 5000 levels deep", async () => {
  let body: Record<string, unknown> = {};
  for (let i = 0; i < 5000; i++) body = { x: body };
  const result = await handleGuestFirstTime({ method: "POST", action: "preview", body, clientKey: "depth" }, {
    enabled: true, allIndustries: true
  });
  expect(result).toMatchObject({ status: 400, body: { code: "BAD_INPUT" } });
});

it.each(["preview", "draft"])("caps effective jobs before hazard reads and reuses one batch per %s request", async action => {
  const calls: string[] = [];
  const hazards = fakeHazardReader({}, calls);
  const jobs = Array.from({ length: 41 }, (_, i) => {
    const id = `T${String(i).padStart(5, "0")}`;
    return { id, label: id, procCodes: [id] };
  });
  hazards.firstTimeIndustry = async id => ({ id, jobs });
  const run = (ids: string[], custom = {}) => handleGuestFirstTime({
    method: "POST", action, clientKey: action,
    body: { answers: { business: "91002", jobs: ids, presence: {}, ...custom } }
  }, { enabled: true, allIndustries: true, hazards });
  const ids = jobs.map(job => job.id);
  for (const result of [await run([]), await run(ids), await run(ids.slice(0, 40), { customJob: "포장" }), await run(ids.slice(0, 36), { customJobs: ["포장", "검품", "배송", "발주", "정산"] })]) {
    expect(result).toMatchObject({ status: 400, body: { code: "TOO_MANY_JOBS", message: GUEST_JOB_LIMIT_MESSAGE } });
  }
  expect(calls).toEqual([]);
  expect((await run([], { customJob: "포장", customOnly: true })).status).toBe(200);
  expect(calls).toEqual([]);
  for (let request = 1; request <= 2; request++) {
    expect((await run(ids.slice(0, 40))).status).toBe(200);
    expect(calls.filter(call => call === 'tax:{"batch":"phase2_construction"}')).toHaveLength(request);
    expect(calls.filter(call => call.startsWith('tax:{"procCd"'))).toHaveLength(request * 40);
  }
});

it("excludes noncommercial rows from guest previews even when internal review enables them", async () => {
  vi.stubEnv("SAFECLAW_HAZARD_EXCLUDE_NONCOMMERCIAL", "false");
  const hazards = fakeHazardReader({
    links: [link("PUBLIC", "kras_process", "T07287"), link("RESTRICTED", "kras_process", "T07287")],
    library: [
      libraryRow({ concept_id: "PUBLIC", hazard: "공개 문장" }),
      libraryRow({ concept_id: "RESTRICTED", hazard: "제한 문장", harm_label: "끼임", restricted: "noncommercial" })
    ]
  });
  // The license filter is what is under test, so use a listing without the reviewed-sentence gate.
  hazards.firstTimeIndustry = async id => ({ id, jobs: [{ id: "T07287", label: "조리", procCodes: ["T07287"] }] });
  const result = await handleGuestFirstTime({
    method: "POST", action: "preview", clientKey: "license",
    body: { answers: { business: "99888", jobs: ["T07287"] } }
  }, { enabled: true, allIndustries: true, hazards });
  expect(result.status).toBe(200);
  expect(result.body.rows).toEqual([expect.objectContaining({ key: "T07287:PUBLIC" })]);
});
