import { expect, it } from "vitest";
import { browserTests, button, disclosure, edit, field, openCycle, restaurant, site, title, words } from "./helpers/delta11";

const browser = browserTests();
const bulk = "한꺼번에 바꾸기";
const forward = "확인하고 받기";
const warning = "한꺼번에 바꾸던 내용이 남아 있어요. 저장하거나 「한꺼번에 바꾸기」를 눌러 닫아 주세요.";
// delta_20 1항: 저장하지 못한 줄이 남은 때는 안내가 다르다.
const failedWarning = "저장하지 못한 줄이 있어요. 다시 넣거나 「이 줄은 그대로 두기」를 눌러 주세요.";
const assessment = /^assessments\//u;
const finishBlocks = [
  { panel: "위험 더하기", label: /^위험$/u, notice: "적다 만 위험이 있어요. 「더하기」를 누르거나 지워 주세요." },
  { panel: "조치 진행 적기", label: /^감소대책$/u, notice: "적다 만 조치가 있어요. 「조치 추가」를 누르거나 지워 주세요." },
  { panel: "위험성 기준 바꾸기", label: /조치 기한/u, notice: "바꾸던 위험성 기준이 있어요. 저장하거나 되돌려 주세요." },
  { panel: bulk, label: "맡을 사람", notice: warning },
];

async function ready() {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  const [row] = await f.rows(id);
  expect(row).toBeDefined();
  return { ...f, id, row };
}

it.each([390, 1280].flatMap(width => finishBlocks.map(block => ({ width, ...block }))))(
  "§12 $width px · $panel 안내가 누른 단추 위에 보이고 입력을 정리하면 받기로 간다",
  async ({ width, panel, label, notice }) => {
    const f = await ready();
    await f.p.setViewportSize({ width, height: 844 });
    await openCycle(f.p, f.id);
    const toggle = panel === bulk ? button(f.p, panel) : disclosure(f.p, panel);
    await toggle.click();
    const input = field(f.p, label).first();
    const original = await input.inputValue();
    await input.fill("QA 적다 만 입력");

    const next = button(f.p, forward);
    const alert = f.p.getByRole("alert").filter({ hasText: notice });
    expect(await alert.count()).toBe(0);
    await next.click();
    await alert.waitFor({ state: "visible" });
    expect(await alert.innerText()).toBe(notice);
    expect(await title(f.p, "정하기").isVisible()).toBe(true);
    expect(await input.inputValue()).toBe("QA 적다 만 입력");

    const placement = await next.evaluate((element, text) => {
      const box = element.getBoundingClientRect();
      const previous = element.previousElementSibling;
      const noticeBox = previous?.getBoundingClientRect();
      return {
        adjacentAlert: previous?.getAttribute("role") === "alert" && previous.textContent?.trim() === text,
        aboveButton: Boolean(noticeBox && noticeBox.bottom <= box.top
          && noticeBox.left < box.right && noticeBox.right > box.left),
        withinViewport: Boolean(noticeBox && noticeBox.width > 0 && noticeBox.height > 0
          && noticeBox.top >= 0 && noticeBox.left >= 0
          && noticeBox.bottom <= window.innerHeight && noticeBox.right <= window.innerWidth),
      };
    }, notice);
    expect.soft(placement).toEqual({ adjacentAlert: true, aboveButton: true, withinViewport: true });

    if (panel === bulk) await toggle.click();
    else if (panel === "위험 더하기") {
      const form = input.locator("xpath=ancestor::*[.//button[normalize-space()='지우기']][1]");
      await form.getByRole("button", { name: "지우기", exact: true }).click();
    } else await input.fill(original);

    await expect.poll(() => alert.count()).toBe(0);
    await next.click();
    await title(f.p, "평가표가 준비됐어요").waitFor();
  },
);

// 5d44fc205: Finish ignores dirty bulk values and failed bulk rows, despite the site-switch lock.
it.each(["미저장 값", "저장 실패 목록"])("§4 %s을 남기면 받기를 막고 실패 목록은 명시적으로 비운다", async state => {
  const f = await ready();
  await openCycle(f.p, f.id);
  const toggle = button(f.p, bulk);
  await toggle.click();
  const owner = field(f.p, "맡을 사람");
  const original = await owner.inputValue();
  const failed = button(f.p, /^저장하지 못한 \d+줄 다시 넣기$/u);
  const draft = "QA 저장하지 못한 담당";
  await owner.fill(draft);
  if (state === "저장 실패 목록") {
    f.options.fault = call => call.method === "PATCH" && assessment.test(call.action) && call.body.bulkAssignment
      ? { status: 422, body: { message: "QA 일괄 저장 실패" } } : undefined;
    await button(f.p, /^[1-9]\d*줄 바꾸기$/u).click();
    await failed.waitFor({ timeout: 8_000 });
    await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(422);
    // delta_18 §5: the values to retry stay visible and locked while the list remains.
    expect(await owner.isDisabled()).toBe(true);
    expect(await failed.isVisible()).toBe(true);
  }
  const sent = f.calls(assessment, "PATCH").length;
  await button(f.p, forward).click();
  await words(f.p, state === "저장 실패 목록" ? failedWarning : warning).waitFor();
  expect(await title(f.p, "정하기").isVisible()).toBe(true);
  expect(await owner.inputValue()).toBe(draft);
  await toggle.click();
  expect(await owner.count()).toBe(0);
  expect(await failed.count()).toBe(state === "저장 실패 목록" ? 1 : 0);
  expect(await f.p.getByText("저장하지 못한 위험", { exact: true }).count()).toBe(state === "저장 실패 목록" ? 1 : 0);
  await toggle.click();
  expect(await owner.inputValue()).toBe(state === "저장 실패 목록" ? draft : original);
  if (state === "저장 실패 목록") await button(f.p, "이 줄은 그대로 두기").click();
  expect(await owner.inputValue()).toBe(original);
  expect(await owner.isEnabled()).toBe(true);
  expect(await failed.count()).toBe(0);
  await button(f.p, forward).click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
  expect(f.calls(assessment, "PATCH")).toHaveLength(sent);
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields.owner).toBe(f.row.fields.owner);
});

// 5d44fc205: raw whitespace in the criteria editor dirties the cycle and blocks Finish.
it("§5 저장된 위험성 기준에 앞뒤 빈칸만 붙이면 받기로 갈 수 있다", async () => {
  const f = await ready();
  await openCycle(f.p, f.id);
  await disclosure(f.p, "위험성 기준 바꾸기").click();
  const deadline = field(f.p, /조치 기한/u).first();
  const saved = "QA 당일 조치";
  await deadline.fill(saved);
  await expect.poll(() => site(f.p).isDisabled()).toBe(true);
  await button(f.p, "이 척도의 기준 저장").first().click();
  const writes = () => f.traffic.filter(call => call.method !== "GET" && /scale|criteria/u.test(call.action));
  await expect.poll(() => writes().at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
  await deadline.fill("  " + saved + "  ");
  expect.soft(await site(f.p).isEnabled()).toBe(true);
  await button(f.p, forward).click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
  expect(writes()).toHaveLength(1);
});

// 5d44fc205: the inline risk card compares the raw condition and sends an unchanged condition as an edit.
it("§5 위험 카드의 허용 조건에 빈칸만 붙여도 실제로 바꾼 담당만 저장한다", async () => {
  const f = await ready();
  const path = "assessments/" + f.row.id;
  const saved = "QA 방호판을 닫은 때만";
  expect((await f.write(path, { acceptable: "conditional", fields: { acceptanceCondition: saved } }, "PATCH")).status).toBe(200);
  await openCycle(f.p, f.id);
  const owner = await edit(f.p, f.row);
  const condition = field(f.p, "허용 조건");
  expect(await condition.inputValue()).toBe(saved);
  await condition.fill("  " + saved + "  ");
  expect.soft(await site(f.p).isEnabled()).toBe(true);
  await owner.fill("QA 새 담당");
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(() => f.calls(path, "PATCH").at(-1)?.status).toBe(200);
  expect.soft(f.calls(path, "PATCH")[0].body.fields).toEqual({ owner: "QA 새 담당" });
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields).toMatchObject({
    owner: "QA 새 담당", acceptanceCondition: saved,
  });
});
