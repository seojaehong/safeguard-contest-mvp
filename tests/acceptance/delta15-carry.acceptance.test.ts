import { expect, it } from "vitest";
import type { JobOption } from "@/lib/risk-v0/first-time/industry-search";
import { browserTests, button, direct, proposal, restaurant, title, words } from "./helpers/delta11";
import { chooseCarrySite, installCarryPacket, makeAssessment, readCarryPacket, seedCarry } from "./helpers/delta15-carry";

const browser = browserTests();

// 5d44fc205: the second tab's cross-site 409 DUPLICATE is shown as a save failure and the selected site stays empty.
it("§9 이어쓰기를 복제한 두 창이 다른 사업장에 각각 한 평가표를 만들고 같은 사업장 재시도는 중복하지 않는다", async () => {
  const f = await browser();
  const originalId = await seedCarry(f.p, direct, false);
  const copy = await f.tab();
  const packet = await readCarryPacket(f.p);
  expect(packet).not.toBeNull();
  await installCarryPacket(copy, packet!);
  await chooseCarrySite(f.p, f.scope.siteId);
  await title(f.p, "정하기").waitFor({ timeout: 10_000 });
  expect(f.calls("first-time").map(call => [call.status, call.body.siteId, call.body.requestId]))
    .toEqual([[201, f.scope.siteId, originalId]]);
  expect(await f.rows(originalId)).toHaveLength(1);

  // Commit the retry to the second site, but lose its first success response.
  let responseLost = false;
  f.options.drop = call => {
    if (responseLost || call.tab !== copy || call.action !== "first-time" || call.status !== 201) return false;
    responseLost = true;
    return true;
  };
  const sent = () => f.calls("first-time", "POST", copy);
  await chooseCarrySite(copy, f.second.siteId);
  await expect.poll(() => sent().length, { timeout: 10_000 }).toBe(2);
  const [collision, retry] = sent();
  expect(collision).toMatchObject({ status: 409, body: { ...f.second, requestId: originalId }, reply: { code: "DUPLICATE" } });
  expect(retry).toMatchObject({ status: 201, body: { ...f.second, answers: collision.body.answers } });
  const newId = retry.body.requestId;
  expect(newId).toEqual(expect.any(String));
  expect(newId).not.toBe(originalId);
  expect(retry.reply.cycleId).toBe(newId);
  await makeAssessment(copy).click();
  await title(copy, "정하기").waitFor({ timeout: 10_000 });
  expect(sent()).toHaveLength(3);
  expect(sent()[2]).toMatchObject({ status: 201, body: { ...f.second, requestId: newId }, reply: { cycleId: newId } });
  expect(f.db.tables.cycles.map(cycle => [cycle.site_id, cycle.id]))
    .toEqual([[f.scope.siteId, originalId], [f.second.siteId, newId]]);
  expect(f.db.tables.assessments.map(row => [row.site_id, row.cycle_id]))
    .toEqual([[f.scope.siteId, originalId], [f.second.siteId, newId]]);
});

// 5d44fc205: removing and reselecting the first job appends it, so the unchanged answer gets a new request ID.
it("§10 같은 일을 골라 순서만 바꾼 답은 첫 저장과 같은 요청 번호를 보낸다", async () => {
  const f = await browser();
  const list = await f.guest("jobs", { business: restaurant.business, typeId: restaurant.typeId });
  expect(list.status).toBe(200);
  const [first, second] = (list.body.jobs as JobOption[]).filter(job => job.initial && (job.codes?.length ?? 1) === 1);
  const jobs = [first.id, second.id];
  await seedCarry(f.p, { business: restaurant.business, typeId: restaurant.typeId, jobs });
  f.options.fault = call => call.action === "first-time" && call.method === "POST"
    ? { status: 503, body: { message: "QA 저장 실패. 다시 시도해 주세요." } } : undefined;
  await chooseCarrySite(f.p, f.scope.siteId);
  await proposal(f.p).waitFor();
  await makeAssessment(f.p).click();
  await words(f.p, "QA 저장 실패. 다시 시도해 주세요.").waitFor();
  const previous = f.calls("first-time")[0].body;
  expect(previous).toMatchObject({ answers: { jobs }, requestId: expect.any(String) });

  await button(f.p, /^(?:일 더하거나 빼기|일 고치기)$/u).click();
  const check = f.p.getByRole("group", { name: "하는 일" }).getByRole("checkbox", { name: first.label, exact: true });
  await check.uncheck();
  await check.check();
  await button(f.p, "다음").click();
  await proposal(f.p).waitFor();
  await makeAssessment(f.p).click();
  await expect.poll(() => f.calls("first-time").length).toBe(2);
  const current = f.calls("first-time")[1].body;
  expect(current).toMatchObject({ ...f.scope, answers: { jobs: [...jobs].reverse() } });
  const { requestId: previousId, answers: previousAnswers } = previous;
  expect(current.answers).toEqual({ ...(previousAnswers as object), jobs: [...jobs].reverse() });
  expect(current.requestId).toBe(previousId);
});
