import { expect, it } from "vitest";
import { browserTests, button, confirm, day, field, fixture, openCycle, restaurant, words, type Json } from "./helpers/delta11";

const browser = browserTests();
const answers = { ...restaurant, jobs: ["T07285"] };
const participation = { stage: "hazard_identification", method: "site_walkthrough", heldAt: day, participantCount: 2 };
const confirmedNotice = "이미 확정된 평가표예요.";

it("§1 결함 · 뒤늦은 초안 전용 참여 요청은 CONFIRMED를 반환하고 행을 추가하지 않는다", async () => {
  const f = fixture();
  const cycleId = await f.make(answers);
  await f.finalize(cycleId);
  const result = await f.write("participation", { ...participation, cycleId, draftOnly: true });
  expect.soft(result).toMatchObject({ status: 409, body: { code: "CONFIRMED" } });
  expect(f.db.tables.participation).toHaveLength(0);
});

it("§1 정상 · 초안 전용 참여와 확정 뒤 따로 적은 참여가 각각 저장된다", async () => {
  const f = fixture();
  const cycleId = await f.make(answers);
  await f.post("participation", { ...participation, cycleId, draftOnly: true, participantRoles: "QA 확정 전 현장" });
  await f.finalize(cycleId);
  await f.post("participation", { ...participation, cycleId, participantRoles: "QA 확정 후 별도 기록" });
  expect(f.db.tables.participation.map(row => [row.cycle_id, row.participant_roles])).toEqual([
    [cycleId, "QA 확정 전 현장"], [cycleId, "QA 확정 후 별도 기록"],
  ]);
});

it("§1 결함 · 두 창 확정 경합에서 늦은 창은 참여를 거절당한 뒤 회차를 다시 읽는다", async () => {
  const f = await browser();
  const cycleId = await f.make(answers);
  const late = await f.tab();
  await openCycle(f.p, cycleId, "받기");
  await openCycle(late, cycleId, "받기");
  await field(late, "함께 본 직원 수").fill("3");
  await field(f.p, "함께 본 직원 수").fill("2");
  let latePost: Json | undefined;
  const release = Promise.withResolvers<void>();
  f.options.fault = async call => {
    if (call.tab === late && call.method === "POST" && call.action === "participation") {
      latePost = call.body;
      await release.promise;
    }
  };
  try {
    await button(late, confirm).click();
    await expect.poll(() => latePost, { timeout: 3500 }).toMatchObject({ cycleId, participantCount: 3 });
    expect.soft(latePost?.draftOnly).toBe(true);
    const downloaded = f.p.waitForEvent("download", { timeout: 5000 });
    await button(f.p, confirm).click();
    const file = await downloaded;
    expect(await file.failure()).toBeNull();
    expect.soft(f.calls("participation")[0].body).toMatchObject({ cycleId, draftOnly: true });
  } finally {
    release.resolve();
  }
  await expect.poll(() => f.calls("participation", "POST", late).at(-1)?.status).toBe(409);
  const conflict = f.calls("participation", "POST", late)[0];
  expect(conflict.reply.code).toBe("CONFIRMED");
  await words(late, confirmedNotice).waitFor();
  const afterConflict = f.traffic.slice(f.traffic.indexOf(conflict) + 1);
  expect(afterConflict.some(call => call.tab === late && call.method === "GET" &&
    /^(?:cycles(?:\/|$)|assessments$)/u.test(call.action) && call.status === 200)).toBe(true);
  expect(f.calls("confirm", "POST", late)).toHaveLength(0);
  expect(f.db.tables.participation.map(row => row.participant_count)).toEqual([2]);
});
