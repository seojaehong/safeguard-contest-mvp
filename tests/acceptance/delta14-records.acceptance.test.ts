import { expect, it } from "vitest";
import { browserTests, button, day, disclosure, field, openCycle, restaurant, site, type Json } from "./helpers/delta11";

const browser = browserTests();
const eventPath = "action-events";
const answers = { ...restaurant, jobs: ["T07285"] };

// 91067ae89 distinction: saving evidence must not wipe effect inputs, and delayed writes must not clear newer edits.
it("§1 증빙 제출과 효과 확인은 각 저장에 해당하는 입력만 비운다", async () => {
  const f = await browser();
  const id = await f.make(answers);
  const [row] = await f.rows(id);
  const added = await f.post("actions", { assessmentId: row.id, measure: "QA 효과 확인용 조치" });
  const actionId = (added.action as { id: string }).id;
  await f.post(eventPath, { actionId, toStatus: "in_progress" });
  await openCycle(f.p, id);
  await disclosure(f.p, "조치 진행 적기").click();
  const evidence = field(f.p, /^(?:조치 )?증빙/u);
  const who = field(f.p, /^(?:효과 )?확인자/u);
  const when = field(f.p, /^(?:효과 )?확인(?:일|한 날)/u);
  const submit = button(f.p, /증빙 제출/u);
  const verify = button(f.p, /효과 확인/u);
  const controls = async () => (await f.p.locator("main").ariaSnapshot()).split("\n")
    .filter(line => /증빙|효과|조치 상태|button.*(?:저장|상태|추가)/u.test(line)).join("\n");
  for (const input of [evidence, who, when]) {
    if (await input.count() !== 1) throw Error(await controls());
  }
  await evidence.fill("QA 먼저 저장하는 증빙");
  await who.fill("QA 첫 확인자");
  await when.fill(day);

  async function delay(status: string, control: typeof submit, during: (body: Json) => Promise<void>) {
    let pending: Json | undefined;
    const release = Promise.withResolvers<void>();
    f.options.fault = async call => {
      if (call.action !== eventPath || call.body.toStatus !== status) return;
      pending = call.body;
      await release.promise;
    };
    try {
      await control.click();
      await expect.poll(() => pending).toBeDefined();
      await during(pending!);
    } finally {
      release.resolve();
    }
    await expect.poll(() => f.calls(eventPath).find(call => call.body.toStatus === status)?.status).toBe(201);
    f.options.fault = undefined;
  }

  await delay("evidence_submitted", submit, async body => {
    expect(body.evidenceRefs).toContain("QA 먼저 저장하는 증빙");
    await evidence.fill("QA 저장 중 새로 적은 증빙");
  });
  await verify.waitFor();
  expect.soft(await evidence.inputValue()).toBe("QA 저장 중 새로 적은 증빙");
  expect.soft(await who.inputValue()).toBe("QA 첫 확인자");
  expect.soft(await when.inputValue()).toBe(day);
  // Check the success path independently even if the evidence save incorrectly cleared these inputs.
  await evidence.fill("QA 저장 중 새로 적은 증빙");
  await who.fill("QA 첫 확인자");
  await when.fill(day);
  await delay("effect_verified", verify, async body => {
    expect(body).toMatchObject({ checkedBy: "QA 첫 확인자", checkedOn: day });
    await who.fill("QA 응답 전에 바꾼 확인자");
  });
  await expect.poll(() => when.inputValue()).toBe("");
  expect.soft(await who.inputValue()).toBe("QA 응답 전에 바꾼 확인자");
  expect.soft(await when.inputValue()).toBe("");
  expect.soft(await evidence.inputValue()).toBe("");
  const stored = await f.get("actions", id);
  expect(stored.body.actions).toMatchObject([{ id: actionId, status: "effect_verified", effect_checked_by: "QA 첫 확인자", effect_checked_on: day }]);
}, 23_000);

// 91067ae89 distinction: the downloaded filename alone used to count as an unsaved user input.
it("§11 회의 검토안을 받아 참여 메모가 채워져도 사업장 전환을 막지 않는다", async () => {
  const f = await browser();
  await openCycle(f.p, await f.make(answers), "받기");
  expect(await site(f.p).isEnabled()).toBe(true);
  const materials = disclosure(f.p, "참여·공유·교육 기록과 보존 항목");
  const meeting = button(f.p, /^회의 전 검토안(?: PPT)?(?: 받기)?$|^회의\s*자료.*받기$/u);
  if (!(await meeting.isVisible())) await materials.click();
  await meeting.waitFor();
  const [file] = await Promise.all([
    f.p.waitForEvent("download", { timeout: 5000 }),
    meeting.click(),
  ]);
  expect(await file.failure()).toBeNull();
  expect(f.calls("meeting-exports").map(call => call.status)).toEqual([201]);
  const participation = disclosure(f.p, "근로자 참여 기록하기");
  if (!(await participation.isVisible())) await materials.click();
  await participation.click();
  const note = field(f.p, "참여 증빙 위치(회의록 등)");
  if (!(await note.isVisible())) await disclosure(f.p, "증빙 위치 바꾸기").click();
  const issued = f.calls("meeting-exports")[0];
  const { fileName } = issued.reply.download as { fileName: string };
  expect(fileName).toMatch(/\.pptx$/iu);
  expect(await note.inputValue()).toBe(fileName);
  expect.soft(await site(f.p).isEnabled()).toBe(true);
  expect(f.calls("participation")).toHaveLength(0);
  await site(f.p).selectOption(f.second.siteId, { timeout: 1500 });
  expect(await site(f.p).inputValue()).toBe(f.second.siteId);
}, 12_000);
