import { expect, it } from "vitest";
import {
  browserTests, button, disclosure, edit, field, openCycle, restaurant, site, start, title, words,
} from "./helpers/delta11";

const browser = browserTests();
const forward = "확인하고 받기";
const criteria = "위험성 기준 바꾸기";
const actions = "조치 진행 적기";
const eventPath = "action-events";

async function ready() {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id);
  const [row] = await f.rows(id);
  expect(row).toBeDefined();
  return { ...f, id, row };
}

// 91067ae89 distinction: a draft in these panels used to lock the site without guarding the transition to Finish.
it.each([
  { panel: "위험 더하기", label: /^위험$/u, value: "QA 저장 안 한 위험", notice: "적다 만 위험이 있어요. 「더하기」를 누르거나 지워 주세요." },
  { panel: actions, label: /^감소대책$/u, value: "QA 저장 안 한 조치", notice: /(?:적다 만|저장하지 않은).*조치/u },
  { panel: criteria, label: /조치 기한/u, value: "QA 저장 안 한 기준", notice: /(?:바꾸던|바꾼|저장하지 않은).*기준|기준.*(?:저장|지워)/u },
])("§2 $panel에 미저장 입력이 있으면 받기로 전환할 수 없다", async ({ panel, label, value, notice }) => {
  const f = await ready();
  const toggle = disclosure(f.p, panel);
  await toggle.click();
  const input = field(f.p, label).first();
  const original = await input.inputValue();
  await input.fill(value);
  await button(f.p, forward).click();
  expect.soft(await title(f.p, "정하기").isVisible()).toBe(true);
  await words(f.p, notice).first().waitFor();
  expect(await input.inputValue()).toBe(value);
  expect(f.calls("assessments")).toHaveLength(0);
  expect(f.calls(eventPath)).toHaveLength(0);
  if (panel === "위험 더하기") {
    const clear = input.locator("xpath=ancestor::*[.//button[normalize-space()='지우기']][1]").getByRole("button", { name: "지우기", exact: true });
    await clear.click();
    expect(await input.inputValue()).toBe("");
  } else {
    await input.fill(original);
  }
  await button(f.p, forward).click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
}, 15_000);

it("§2 확정된 회차의 닫힌 편집 양식 때문에 사업장을 옮기는 데 막히지 않는다", async () => {
  const f = await ready();
  await f.finalize(f.id);
  await openCycle(f.p, f.id, "받기");
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
  await site(f.p).selectOption(f.second.siteId);
  await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
}, 9_000);

// 91067ae89 distinction: an untouched name must be absent from PATCH, even if it changed since opening Manage.
it("§5 관리에서 그대로 닫으면 PATCH가 없고 한 이름만 고친 요청은 다른 창 변경을 보존한다", async () => {
  const f = await browser();
  await start(f.p);
  await site(f.p).selectOption(f.scope.siteId);
  const manage = button(f.p, "관리");
  const save = button(f.p, /^(?:이름 )?저장(?:하기)?$/u);
  const company = field(f.p, "회사 이름"), workplace = field(f.p, "사업장 이름");
  await manage.click();
  expect(await workplace.inputValue()).toBe("QA 첫 사업장");
  await save.click();
  await company.waitFor({ state: "hidden" });
  expect.soft(f.calls("workspaces", "PATCH")).toHaveLength(0);

  await manage.click();
  expect(await company.inputValue()).toBe("QA 회사");
  const remote = await f.write("workspaces", { companyName: "QA 다른 창 회사", siteName: "QA 첫 사업장" }, "PATCH");
  expect(remote.status, JSON.stringify(remote.body)).toBe(200);
  await workplace.fill("QA 이 창 사업장");
  await save.click();
  await expect.poll(() => f.calls("workspaces", "PATCH").at(-1)?.status).toBe(200);
  expect.soft(f.calls("workspaces", "PATCH").at(-1)?.body).toEqual({ ...f.scope, siteName: "QA 이 창 사업장" });
  await site(f.p).getByRole("option", { name: "QA 다른 창 회사 · QA 이 창 사업장", exact: true }).waitFor({ state: "attached" });
}, 15_000);

// 91067ae89 distinction: replacing the loaded row during a refresh must not turn stale fields into local edits.
it("§7 카드가 열린 동안 다른 창에서 바꾼 기한은 기준 저장으로 다시 읽어도 카드 저장에 섞이지 않는다", async () => {
  const f = await ready();
  const owner = await edit(f.p, f.row);
  const path = `assessments/${f.row.id}`;
  const remoteDue = "2027-03-08";
  const remote = await f.write(path, { fields: { due: remoteDue } }, "PATCH");
  expect(remote.status, JSON.stringify(remote.body)).toBe(200);
  const reads = f.calls("assessments", "GET").length;
  await disclosure(f.p, criteria).click();
  await field(f.p, /조치 기한/u).first().fill("QA 기준 저장으로 다시 읽기");
  await button(f.p, "이 척도의 기준 저장").first().click();
  await expect.poll(() => f.traffic.find(call => call.method !== "GET" && /scale|criteria/u.test(call.action))?.status).toBe(200);
  await expect.poll(() => f.calls("assessments", "GET").length).toBeGreaterThan(reads);
  const refreshed = f.calls("assessments", "GET").at(-1)?.reply.assessments;
  expect(refreshed).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: f.row.id, fields: expect.objectContaining({ due: remoteDue }) }),
  ]));
  await owner.fill("QA 이 창에서 고친 담당");
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(() => f.calls(path, "PATCH").at(-1)?.status).toBe(200);
  expect.soft(f.calls(path, "PATCH")[0].body.fields).toEqual({ owner: "QA 이 창에서 고친 담당" });
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields).toMatchObject({ owner: "QA 이 창에서 고친 담당", due: remoteDue });
}, 18_000);
