import { expect, it } from "vitest";
import {
  browserTests, button, columns, defaults, disclosure, download, edit, field, openCycle, restaurant,
  site, words, type Row,
} from "./helpers/delta11";

const browser = browserTests();
const chosen = { ...restaurant, jobs: ["T07285"] };
const saveRow = "저장하고 다음 줄";
const bulk = "한꺼번에 바꾸기";
const criteria = "위험성 기준 바꾸기";
const criteriaSave = "이 척도의 기준 저장";
const assessment = /^assessments\//u;
async function ready() {
  const f = await browser();
  const id = await f.make(chosen);
  await openCycle(f.p, id);
  const rows = await f.rows(id);
  expect(rows.length).toBeGreaterThan(1);
  return { ...f, id, sample: rows };
}

it.each([
  ["위험 더하기", "위험", "QA 저장 전 위험"],
  ["조치 진행 적기", "감소대책", "QA 저장 전 조치"],
  ["회의에서 정한 것 적기", "결정 내용", "QA 저장 전 회의 결정"],
])("§4 결함 · %s에서 %s 한 칸만 적어도 사업장 전환을 잠근다", async (panel, label, value) => {
  const f = await ready();
  await disclosure(f.p, panel).click(panel === "위험 더하기" ? { timeout: 10_000 } : undefined);
  const input = field(f.p, label);
  expect(await site(f.p).isEnabled()).toBe(true);
  await input.fill(value);
  expect.soft(await site(f.p).isDisabled()).toBe(true);
  expect(await input.inputValue()).toBe(value);
  await input.fill("");
  expect(await site(f.p).isEnabled()).toBe(true);
});

it("§4 결함 · 일괄 입력을 접으면 미저장 값을 버리고 사업장 잠금이 풀린다", async () => {
  const f = await ready();
  const toggle = button(f.p, bulk);
  await toggle.click();
  await field(f.p, "맡을 사람").fill("QA 버릴 일괄 입력");
  expect.soft(await site(f.p).isDisabled()).toBe(true);
  await toggle.click();
  await expect.poll(() => site(f.p).isEnabled(), { timeout: 8_000 }).toBe(true);
  await toggle.click();
  expect(await field(f.p, "맡을 사람").inputValue()).not.toBe("QA 버릴 일괄 입력");
  expect(f.calls(assessment, "PATCH")).toHaveLength(0);
});

it("§4 정상 · 위험 더하기를 저장한 뒤 사업장을 왕복해도 저장한 위험은 남는다", async () => {
  const f = await ready();
  await disclosure(f.p, "위험 더하기").click();
  await field(f.p, "일").fill("QA 작업");
  await field(f.p, "위험").fill("QA 넘어짐");
  await field(f.p, "대책").fill("QA 통로 표시");
  await button(f.p, "더하기").click();
  await expect.poll(() => f.calls("assessments").at(-1)?.status).toBe(201);
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
  await site(f.p).selectOption(f.second.siteId);
  await button(f.p, /^처음 만들어요/u).waitFor();
  await site(f.p).selectOption(f.scope.siteId);
  await openCycle(f.p, f.id);
  expect(await f.rows(f.id)).toEqual(expect.arrayContaining([expect.objectContaining({
    fields: expect.objectContaining({ process: "QA 작업", hazard: "QA 넘어짐", controlMeasure: "QA 통로 표시" }),
  })]));
});

it("§7 결함 · 미저장 행이 있으면 위험성 기준 변경을 막고 먼저 저장하라고 보인다", async () => {
  const f = await ready();
  const owner = await edit(f.p, f.sample[0]);
  await owner.fill("QA 미저장 담당");
  const section = disclosure(f.p, criteria);
  const warning = words(f.p, /먼저.*저장|저장.*먼저/u).first();
  if (await section.isVisible() && await section.isEnabled()) await section.press("Enter");
  const save = button(f.p, criteriaSave).first();
  if (await save.isVisible() && await save.isEnabled()) await save.press("Enter");
  await expect.poll(async () => (await warning.isVisible()) ||
    f.traffic.some(call => call.method !== "GET" && /scale|criteria/u.test(call.action))).toBe(true);
  expect.soft(f.traffic.filter(call => call.method !== "GET" && /scale|criteria/u.test(call.action))).toHaveLength(0);
  expect.soft(await warning.isVisible()).toBe(true);
  expect(await owner.inputValue()).toBe("QA 미저장 담당");
});

it("§7 정상 · 행을 저장하면 위험성 기준을 바꿔도 담당이 그대로 남는다", async () => {
  const f = await ready();
  const [row] = f.sample;
  await (await edit(f.p, row)).fill("QA 저장된 담당");
  await button(f.p, saveRow).click();
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  await disclosure(f.p, criteria).press("Enter");
  await field(f.p, /조치 기한/u).first().fill("QA 당일 조치");
  await button(f.p, criteriaSave).first().click();
  await expect.poll(() => f.traffic.find(call => call.method !== "GET" && /scale|criteria/u.test(call.action))?.status).toBe(200);
  expect((await f.rows(f.id)).find(item => item.id === row.id)?.fields.owner).toBe("QA 저장된 담당");
});

async function carried() {
  const f = await browser();
  const original = await f.make(chosen, { defaults: { ...defaults, owner: "" } });
  const recommended = await f.rows(original);
  expect(recommended.length).toBeGreaterThan(0);
  for (const [hazard, method] of [["QA 직접 추가 위험", undefined], ["QA 사진 추가 위험", "사진 분석 후보"]]) {
    await f.post("assessments", { cycleId: original, defaultAssignment: true, fields: {
      ...(method ? {} : { process: "QA 추가 작업" }), hazard, controlMeasure: "QA 위험을 격리", owner: "QA 기본 담당",
      due: "2027-02-03", ...(method ? { identificationMethod: method } : {}),
    } });
  }
  await f.finalize(original);
  const made = await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 이월", previousCycleId: original });
  const id = (made.cycle as { id: string }).id;
  await f.post("carryover", { cycleId: id, fromCycleId: original });
  const rows = await f.rows(id);
  expect(rows).toHaveLength(recommended.length + 2);
  return { ...f, id, sample: rows };
}

it("§8 결함 · 이월한 직접 추가·사진 위험의 빈 담당과 기한은 일괄 변경에서 보호한다", async () => {
  const f = await carried();
  const added = f.sample.filter(row => /^QA (직접|사진) 추가 위험$/u.test(row.fields.hazard));
  expect(added).toHaveLength(2);
  for (const row of added) {
    expect(row.fields).toMatchObject({ owner: "QA 기본 담당", due: "2027-02-03" });
    const result = await f.write("assessments/" + row.id, { fields: { owner: "", due: "" } }, "PATCH");
    expect(result.status).toBe(200);
  }
  await openCycle(f.p, f.id);
  await applyBulk(f.p);
  const refreshed = await f.rows(f.id);
  for (const row of added) {
    const item = refreshed.find(item => item.id === row.id);
    expect.soft(item, row.fields.hazard).toBeDefined();
    expect.soft(item?.fields.owner ?? "").toBe("");
    expect.soft(item?.fields.due ?? "").toBe("");
  }
  const unaffected = refreshed.filter(row => !added.some(item => item.id === row.id));
  expect(unaffected.some(row => row.fields.owner === "QA 일괄 담당")).toBe(true);
});

async function applyBulk(page: Parameters<typeof openCycle>[0]) {
  await button(page, bulk).click();
  await field(page, "맡을 사람").fill("QA 일괄 담당");
  await field(page, "기한").fill("2027-03-02");
  await button(page, /^[1-9]\d*줄 바꾸기$/u).click();
  await page.getByRole("status").filter({ hasText: /\d+줄을 저장했어요/u }).waitFor({ timeout: 12_000 });
}

it("§8 정상 · 이월한 추천 위험 중 직접 수정하지 않은 줄은 일괄 변경하고 엑셀에도 남긴다", async () => {
  const f = await carried();
  const target: Row | undefined = f.sample.find(row => !row.fields.hazard.startsWith("QA "));
  expect(target).toBeDefined();
  await openCycle(f.p, f.id);
  await applyBulk(f.p);
  expect((await f.rows(f.id)).find(row => row.id === target!.id)?.fields).toMatchObject({
    owner: "QA 일괄 담당", due: defaults.due,
  });
  await button(f.p, bulk).click();
  await button(f.p, "확인하고 받기").click();
  const row = columns(await download(f.p)).rows.find(row => row["위험한 상황과 결과"] === target!.fields.hazard);
  expect(row).toMatchObject({ 담당: "QA 일괄 담당", 예정일: defaults.due });
});
