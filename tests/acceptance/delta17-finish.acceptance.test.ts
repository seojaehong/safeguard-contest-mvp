import { expect, it } from "vitest";
import { browserTests, button, confirm, day, evaluation, field, member, openCycle, restaurant, words } from "./helpers/delta11";

const browser = browserTests();
const concurrentNotice = "다른 창에서 평가한 날이나 사람이 바뀌었어요. 확인하고 다시 눌러 주세요.";

it.each([
  { label: "평가자를 지운 경우", remoteName: "", localName: "", newDay: day },
  { label: "내 창에서 평가자를 편집 중인 경우", remoteName: "QA 다른 창 담당", localName: "QA 이 창 담당", newDay: "2026-12-23" },
])("delta 17 §7 · $label 다시 읽은 값은 다음 확정에 반영", async ({ remoteName, localName, newDay }) => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await f.post("participation", { cycleId: id, stage: "hazard_identification",
    method: "site_walkthrough", heldAt: day, participantCount: 2, participantRoles: "QA 현장 직원" });
  const other = await f.tab();
  await openCycle(f.p, id, "받기");
  await openCycle(other, id, "받기");
  await evaluation(f.p);
  await evaluation(other);
  const name = field(f.p, "평가한 사람");
  const date = field(f.p, "평가한 날");
  expect(await name.inputValue()).toBe(member);
  expect(await date.inputValue()).toBe(day);
  if (localName) await name.fill(localName);
  if (newDay !== day) await field(other, "평가한 날").fill(newDay);
  await field(other, "평가한 사람").fill(remoteName);
  await button(other, "저장").click();
  await expect.poll(() => f.calls("cycles/" + id, "PATCH", other).at(-1)?.status).toBe(200);
  expect(f.db.tables.cycles[0]).toMatchObject({ conducted_from: newDay, person_in_charge: remoteName });

  await button(f.p, confirm).click();
  await words(f.p, concurrentNotice).waitFor();
  expect(await name.inputValue()).toBe(localName || remoteName);
  expect(await date.inputValue()).toBe(newDay);
  expect(f.calls("confirm")).toEqual([]);
  expect(f.calls("cycles/" + id, "PATCH")).toEqual([]);
  expect(f.db.tables.cycles[0].status).toBe("draft");

  const reason = field(f.p, /남은 것을 채우지 못한 이유/u);
  if (!localName && !remoteName) {
    await words(f.p, "평가한 날이나 사람이 비어 있어요. 이대로 확정할까요?").waitFor();
    await reason.fill("QA 평가자 확인 후 보완");
    await button(f.p, "이대로 확정하고 받기").click();
  } else {
    await button(f.p, confirm).click();
  }
  await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
  expect(f.calls("confirm")).toHaveLength(1);
  expect(f.db.tables.cycles[0]).toMatchObject({ status: "confirmed", conducted_from: newDay,
    person_in_charge: localName || remoteName });
  expect(f.calls("cycles/" + id, "PATCH").map(({ body }) => body)).toEqual(
    localName ? [{ ...f.scope, personInCharge: localName }] : [],
  );
});
