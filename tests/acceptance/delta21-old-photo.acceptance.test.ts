import { expect, it } from "vitest";
import { browserTests, button, due, fixture, member, openCycle, restaurant, rowCard } from "./helpers/delta11";
import { draftCycle, restoreAssessment, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
const kap = "QA 갑", eul = "QA 을", first = "2027-01-01", later = "2027-01-03", toggle = "한꺼번에 바꾸기";
const hazard = "QA 사진 속 미끄러짐";
type View = { id: string; manualAssignment?: boolean; defaultAssignment?: boolean; fields: Record<string, string> };

/** 처음 만들기 회차 한 줄 + 옛 판에서 사진으로 더한 한 줄. 옛 판은 위험과 찾은 방법만 저장했고 출처 표시를 남기지 않았다. */
async function opened(extra: Record<string, string> = {}) {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  f.db.tables.assessments.splice(1);
  await f.post("assessments", { cycleId: id, fields: { hazard, identificationMethod: "사진 분석 후보", ...extra } });
  const raw = f.db.tables.assessments[1];
  expect([raw.source_file_id, (raw.raw_values as { origin?: unknown }).origin]).toEqual([null, undefined]);
  await openCycle(f.p, id);
  const card = rowCard(f.p, hazard);
  const own = (name: string) => f.p.getByLabel(name, { exact: true }).filter({ visible: true }).last();
  const measure = f.p.locator("label").filter({ hasText: /^대책/u, visible: true }).locator("textarea");
  const photo = async () => { const { fields } = (await f.rows(id))[1]; return [fields.controlMeasure ?? "", fields.owner ?? "", fields.due ?? ""]; };
  const write = async (values: { measure?: string; owner?: string; due?: string }) => {
    if (!(await card.isVisible())) {
      const groups = button(f.p, / · 위험/u);
      for (let n = 0; n < await groups.count() && !(await card.isVisible()); n++) await groups.nth(n).click();
    }
    if (await card.getAttribute("aria-expanded") !== "true") await card.click();
    if (values.measure !== undefined) await measure.fill(values.measure);
    if (values.owner !== undefined) await own("맡을 사람").fill(values.owner);
    if (values.due !== undefined) await own("기한").fill(values.due);
    const before = f.calls("assessments/" + raw.id, "PATCH").length;
    await button(f.p, "저장하고 다음 줄").click();
    await expect.poll(() => f.calls("assessments/" + raw.id, "PATCH").slice(before).map(call => call.status)).toEqual([200]);
    // 응답 뒤에도 점검 결과를 다시 읽는 동안 줄은 펼친 채 잠겨 있다. 접히고 다시 눌러지는 때까지 기다린다.
    await expect.poll(async () => await button(f.p, toggle).isEnabled() &&
      await card.evaluateAll(items => items.every(item => item.getAttribute("aria-expanded") === "false" && !item.matches(":disabled")))).toBe(true);
  };
  const bulk = async (count: number) => {
    await button(f.p, toggle).click();
    const apply = button(f.p, /^\d+줄 바꾸기$/u), panel = apply.locator("..");
    await panel.getByLabel("맡을 사람", { exact: true }).fill(eul);
    await panel.getByLabel("기한", { exact: true }).fill(later);
    await expect.poll(() => apply.innerText()).toBe(count + "줄 바꾸기");
    await apply.click();
    await f.p.getByText(new RegExp("^" + count + "줄을 저장했어요", "u")).waitFor();
  };
  return { ...f, id, raw, photo, write, bulk };
}

it("delta 21 §38 · 옛 사진 위험에서 직접 지운 맡을 사람과 기한은 한꺼번에 바꿔도 비어 있다", async () => {
  const f = await opened();
  await f.write({ measure: "QA 바닥 물기 제거", owner: kap, due: first });
  expect(await f.photo()).toEqual(["QA 바닥 물기 제거", kap, first]);
  await f.write({ owner: "", due: "" });
  expect(await f.photo()).toEqual(["QA 바닥 물기 제거", "", ""]);
  await f.bulk(1);
  expect(await f.photo()).toEqual(["QA 바닥 물기 제거", "", ""]);
  const [made] = await f.rows(f.id);
  expect([made.fields.owner, made.fields.due]).toEqual([eul, later]);
});

it("delta 21 §38 · 옛 사진 위험에 대책만 적고 저장해도 직접 고친 줄이라 비워 둔 칸을 채우지 않는다", async () => {
  const f = await opened();
  await f.write({ measure: "QA 바닥 물기 제거" });
  await f.bulk(1);
  expect(await f.photo()).toEqual(["QA 바닥 물기 제거", "", ""]);
});

it("delta 21 §38 · 옛 사진 위험에 적은 맡을 사람과 기한은 한꺼번에 바꿔도 그대로다", async () => {
  const f = await opened();
  await f.write({ measure: "QA 바닥 물기 제거", owner: kap, due: first });
  await f.bulk(1);
  expect(await f.photo()).toEqual(["QA 바닥 물기 제거", kap, first]);
});

it("delta 21 §38 · 손대지 않은 옛 사진 위험은 전처럼 빈 맡을 사람과 기한을 한꺼번에 채운다", async () => {
  const f = await opened({ controlMeasure: "QA 바닥 물기 제거" });
  await f.bulk(2);
  expect(await f.photo()).toEqual(["QA 바닥 물기 제거", eul, later]);
});

const patch = async (f: ReturnType<typeof fixture>, id: string, body: Record<string, unknown>) => f.write("assessments/" + id, body, "PATCH");
it("delta 21 §38 · 엑셀에서 온 줄은 직접 고쳐도 표시가 붙지 않고, 비운 칸은 전처럼 한꺼번에 채울 수 있다", async () => {
  const f = fixture();
  const id = await draftCycle(f, "QA 엑셀");
  await restoreAssessment(f, id, await standardExcel());
  const read = async () => (await f.rows(id))[0] as unknown as View;
  const row = await read();
  expect((await patch(f, row.id, { fields: { owner: kap, due: first } })).status).toBe(200);
  expect((await patch(f, row.id, { fields: { owner: "", due: "" } })).status).toBe(200);
  expect(await read()).toMatchObject({ manualAssignment: false, defaultAssignment: false, fields: { owner: "", due: "" } });
  const bulk = await patch(f, row.id, { fields: { owner: eul, due: later }, bulkAssignment: true, expectedAssignment: { owner: "", due: "" } });
  expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
  expect((await read()).fields).toMatchObject({ owner: eul, due: later });
});

it("delta 21 §38 · 일반 회차에 직접 더한 줄은 고치고 비우고 확정해 다음 회차로 옮겨도 값이 그대로다", async () => {
  const f = fixture();
  const id = await draftCycle(f, "QA 일반");
  const fields = { process: "QA 가공", task: "QA 이송", hazard: "QA 손 끼임", controlMeasure: "QA 덮개", owner: member, due };
  const added = await f.post("assessments", { cycleId: id, fields, scale: { riskLevel: "중" } });
  const row = String(added.assessmentId);
  expect((await patch(f, row, { acceptable: "conditional", fields: { owner: kap, due: first, acceptanceCondition: "QA 덮개를 닫은 때만" } })).status).toBe(200);
  expect((await patch(f, row, { fields: { due: "" } })).status).toBe(200);
  const wanted = { ...fields, owner: kap, due: "", acceptanceCondition: "QA 덮개를 닫은 때만" };
  const only = async (cycle: string) => { const rows = await f.rows(cycle); expect(rows).toHaveLength(1); return rows[0]; };
  expect(await only(id)).toMatchObject({ firstTime: false, acceptable: "conditional", scale: { riskLevel: "중" }, fields: wanted });
  await f.finalize(id);
  const { cycle } = await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 다음", previousCycleId: id });
  const next = (cycle as { id: string }).id;
  await f.post("carryover", { cycleId: next, fromCycleId: id });
  expect(await only(next)).toMatchObject({ firstTime: false, fields: { hazard: fields.hazard, controlMeasure: fields.controlMeasure, owner: kap } });
});
