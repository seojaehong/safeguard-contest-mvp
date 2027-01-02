import { expect, it } from "vitest";
import type { Page } from "playwright";
import {
  browserTests, button, columns, confirm, cover, day, disclosure, download, draft, edit, evaluation, expand, field,
  fixture, focusOn, locked, member, openCycle, restaurant, rowCard, site, title, words,
  type Json, type Row,
} from "./helpers/delta11";

const setup = browserTests();
const save = "저장하고 다음 줄";
const timeout = 11_000;
const assessment = /^assessments\//u;
const cyclePatch = /^cycles\//u;
const finish = (p: Page) => title(p, "평가표가 준비됐어요");
const count = (p: Page) => field(p, "함께 본 직원 수");
const bulkApply = (p: Page) => button(p, /^[1-9]\d*줄 바꾸기$/u);
const bulkDone = (p: Page) => p.getByRole("status").filter({ hasText: /\d+줄을 저장했어요/u });
const owner = (p: Page) => field(p, "맡을 사람");
const readOwner = (rows: Row[], id: string) => rows.find(row => row.id === id)?.fields.owner;
const chosen = { ...restaurant, jobs: ["T07285"] };
async function seeded(n = 2) {
  const f = await setup();
  const id = await f.make(chosen);
  const rows = await f.rows(id);
  expect(rows.length).toBeGreaterThanOrEqual(n);
  return { ...f, id, rows };
}
async function bulk(p: Page, name: string, due?: string) {
  await button(p, "한꺼번에 바꾸기").click();
  await owner(p).fill(name);
  if (due) await field(p, "기한").fill(due);
}
async function patch(f: ReturnType<typeof fixture>, row: Row, data: Json) {
  const reply = await f.write("assessments/" + row.id, data, "PATCH");
  expect(reply.status, JSON.stringify(reply.body).slice(0, 200)).toBe(200);
}
async function finishBook(p: Page) {
  await button(p, "확인하고 받기").click();
  await finish(p).waitFor();
  return download(p, draft);
}
async function confirmedBook(p: Page) {
  const [file] = await Promise.all([
    p.waitForEvent("download", { timeout: 5000 }),
    (async () => {
      await button(p, confirm).click();
      const next = button(p, "이대로 확정하고 받기");
      const done = button(p, "엑셀 받기");
      await next.or(done).first().waitFor();
      if (await next.isVisible()) {
        await field(p, /남은 것을 채우지 못한 이유/u).fill("QA 현장 확인 뒤 보완");
        await next.click();
      }
    })(),
  ]);
  expect(await file.failure()).toBeNull();
}

it("04·05·08 정상 · 정하기에서 담당 한 칸을 저장한 뒤 전환하고 다시 열어도 값이 남음", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id);
  const row = f.rows[0];
  await (await edit(f.p, row)).fill("QA 한 탭 배정");
  await button(f.p, save).click();
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
  expect(readOwner(await fixtureRows(f), row.id)).toBe("QA 한 탭 배정");
  await site(f.p).selectOption(f.second.siteId);
  await button(f.p, /^처음 만들어요/u).waitFor();
  await site(f.p).selectOption(f.scope.siteId);
  await openCycle(f.p, f.id);
  expect(await (await edit(f.p, row)).inputValue()).toBe("QA 한 탭 배정");
});

async function fixtureRows(f: Awaited<ReturnType<typeof seeded>>) {
  const response = await f.get("assessments", f.id);
  return response.body.assessments as Row[];
}

it("04 결함 · 정하기와 받기에서 미저장 편집 중 사업장 선택을 잠그고 저장하면 풀기", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id);
  await (await edit(f.p, f.rows[0])).fill("QA 임시 배정");
  await expect.soft(locked(f.p)).resolves.toBeUndefined();
  await button(f.p, save).click();
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
  await button(f.p, "확인하고 받기").click();
  await evaluation(f.p);
  await field(f.p, "평가한 사람").fill("QA 임시 평가자");
  await expect.soft(locked(f.p)).resolves.toBeUndefined();
  await button(f.p, "저장").press("Enter");
  await expect.poll(() => f.calls(cyclePatch, "PATCH").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
}, 14_000);

it("05 결함 · 두 탭에서 담당만 저장해 다른 탭의 위험성·허용 여부·허용 조건을 보존", async () => {
  const f = await seeded();
  const b = await f.tab(), row = f.rows[0];
  await openCycle(f.p, f.id);
  await openCycle(b, f.id);
  await (await edit(f.p, row)).fill("QA 첫 탭 담당");
  await edit(b, row);
  await field(b, "위험성").selectOption({ label: row.scale.riskLevel === "상" ? "중" : "상" });
  await field(b, /허용 가능 여부/u).selectOption("conditional");
  await field(b, /허용 조건/u).fill("QA 방호판을 닫은 때만");
  await button(b, save).click();
  await expect.poll(() => f.calls(assessment, "PATCH", b).at(-1)?.status).toBe(200);
  const changed = (await fixtureRows(f)).find(item => item.id === row.id)!;
  expect(changed.acceptable).toBe("conditional");
  expect(changed.fields.acceptanceCondition).toBe("QA 방호판을 닫은 때만");
  expect(changed.scale.riskLevel).not.toBe(row.scale.riskLevel);
  await button(f.p, save).click();
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  const request = f.calls(assessment, "PATCH").at(-1)!.body;
  expect.soft(request.fields).toEqual({ owner: "QA 첫 탭 담당" });
  expect.soft(request).not.toHaveProperty("scale");
  expect.soft(request).not.toHaveProperty("acceptable");
  const saved = (await fixtureRows(f)).find(item => item.id === row.id)!;
  expect.soft(saved).toMatchObject({
    acceptable: changed.acceptable, scale: changed.scale,
    fields: { acceptanceCondition: changed.fields.acceptanceCondition, owner: "QA 첫 탭 담당" },
  });
  const exported = columns(await finishBook(f.p)).rows.find(item => item["위험한 상황과 결과"] === row.fields.hazard);
  expect(exported).toBeDefined();
  expect(Object.values(exported!)).toContain("QA 첫 탭 담당");
}, 14_000);

it("06 정상 · 한 탭에서 한꺼번에 바꾸면 대상 줄의 담당·기한과 엑셀 값이 함께 바뀜", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id);
  await bulk(f.p, "QA 한꺼번에 배정", "2027-02-10");
  await bulkApply(f.p).click();
  await bulkDone(f.p).waitFor();
  expect((await fixtureRows(f)).every(row => row.fields.owner === "QA 한꺼번에 배정" && row.fields.due === "2027-02-10")).toBe(true);
  const file = columns(await finishBook(f.p)).rows;
  expect(file.every(row => Object.values(row).includes("QA 한꺼번에 배정"))).toBe(true);
}, timeout);

it("06 결함 · 두 탭에서 원장 쓰기 직전에 끼어든 배정은 다른 곳에서 바뀐 줄로 집계", async () => {
  const f = await seeded();
  const second = await f.tab();
  await openCycle(f.p, f.id);
  await openCycle(second, f.id);
  await bulk(f.p, "QA 늦은 탭 배정");
  await bulk(second, member, "2027-02-17");
  let release: () => void = () => undefined;
  const gate = new Promise<void>(done => { release = done; });
  const intercepted = new Set<string>();
  // Hold the actual write after the read so a stale store condition has to survive
  // the second tab's commit. Verdicts use only the public reply, ledger and Excel.
  const update = f.db.store.updateAssessment.bind(f.db.store);
  f.db.store.updateAssessment = async (...args) => {
    if (JSON.stringify(args[2]).includes("QA 늦은 탭 배정")) {
      intercepted.add(args[1]);
      await gate;
    }
    return update(...args);
  };
  try {
    await bulkApply(f.p).click();
    await expect.poll(() => intercepted.size).toBeGreaterThan(0);
    await bulkApply(second).click();
    await bulkDone(second).waitFor();
  } finally {
    release();
  }
  await bulkDone(f.p).waitFor();
  const writes = f.calls(assessment, "PATCH");
  expect(writes.length).toBeGreaterThan(0);
  for (const write of writes) {
    const old = f.rows.find(row => write.action === "assessments/" + row.id)!;
    const payload = JSON.stringify(write.body);
    expect.soft(payload).toContain(old.fields.owner);
    expect.soft(payload).toContain(old.fields.due);
  }
  const conflicts = f.rows.length + "\\s*줄";
  expect.soft(await bulkDone(f.p).innerText()).toMatch(new RegExp(conflicts + ".*다른 곳에서 바뀐|다른 곳에서 바뀐.*" + conflicts, "u"));
  expect.soft((await fixtureRows(f)).every(row => row.fields.owner === member && row.fields.due === "2027-02-17")).toBe(true);
  await button(f.p, "한꺼번에 바꾸기").click();
  const book = await finishBook(f.p);
  expect.soft(columns(book).rows.every(row => row["담당"] === member && row["예정일"] === "2027-02-17")).toBe(true);
}, 15_000);

async function carried() {
  const f = await seeded();
  await f.finalize(f.id);
  const result = await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 이월", previousCycleId: f.id });
  const id = (result.cycle as { id: string }).id;
  await f.post("carryover", { cycleId: id, fromCycleId: f.id });
  const rows = (await f.get("assessments", id)).body.assessments as Row[];
  return { ...f, id, rows };
}

it("07 정상 · 그대로 둔 담당과 평가자가 다시 열기와 엑셀에 남는다", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  await evaluation(f.p);
  expect(await field(f.p, "평가한 사람").inputValue()).toBe(member);
  const book = await download(f.p);
  expect(cover(book, "평가 담당자").text).toBe(member);
  expect(columns(book).rows.every(row => Object.values(row).includes(member))).toBe(true);
}, timeout);

it("07 결함 · 이월한 줄의 직접 비운 담당·기한은 일괄 적용에서 제외", async () => {
  const f = await carried();
  const row = f.rows[0];
  expect(row.fields.owner).toBeTruthy();
  expect(row.fields.due).toBeTruthy();
  await openCycle(f.p, f.id);
  await (await edit(f.p, row)).fill("");
  await field(f.p, "기한").fill("");
  await button(f.p, save).click();
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  expect((await fixtureRows(f)).find(x => x.id === row.id)?.fields.owner ?? "").toBe("");
  const expanded = f.p.getByRole("article").getByRole("button", { expanded: true });
  // 저장이 끝나면 이 줄이 닫히면서 다음 줄이 열린다. 그 뒤에 세어야 열린 카드를 놓치지 않는다.
  await expect.poll(() => expanded.filter({ hasText: row.fields.hazard }).count()).toBe(0);
  if (await expanded.count() === 1) await expanded.click();
  await bulk(f.p, "QA 이월 일괄", "2027-02-15");
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  if (await apply.isEnabled()) {
    await apply.click();
    await bulkDone(f.p).waitFor();
  }
  const saved = (await fixtureRows(f)).find(x => x.id === row.id)!;
  expect.soft(saved.fields.owner ?? "").toBe("");
  expect.soft(saved.fields.due ?? "").toBe("");
  await button(f.p, "한꺼번에 바꾸기").click();
  const file = columns(await finishBook(f.p)).rows.find(x => x["위험한 상황과 결과"] === row.fields.hazard);
  expect(file).toBeDefined();
  expect.soft(Object.values(file!)).not.toContain("QA 이월 일괄");
}, 14_000);

it("07 결함 · 평가한 사람을 직접 비우고 저장한 뒤 다시 열어도 엑셀과 화면은 빈칸", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  await evaluation(f.p);
  await field(f.p, "평가한 사람").fill("");
  await button(f.p, "저장").press("Enter");
  await expect.poll(() => f.calls(cyclePatch, "PATCH").at(-1)?.status).toBe(200);
  expect(f.db.tables.cycles.find(row => row.id === f.id)?.person_in_charge ?? "").toBe("");
  await openCycle(f.p, f.id, "받기");
  await evaluation(f.p);
  expect.soft(await field(f.p, "평가한 사람").inputValue()).toBe("");
  expect.soft(cover(await download(f.p), "평가 담당자").text).toBe("");
  expect.soft(f.db.tables.cycles.find(row => row.id === f.id)?.person_in_charge ?? "").toBe("");
}, 13_000);

it("08 결함 · 한 번 실패한 편집을 다른 줄·접기 뒤 복원하고 받기 전 건수와 목적지 표시", async () => {
  const f = await seeded();
  const [row, other] = f.rows;
  await openCycle(f.p, f.id);
  await (await edit(f.p, row)).fill("QA 아직 저장 전");
  f.failOnce("assessments/" + row.id, "PATCH", 422);
  await button(f.p, save).press("Enter");
  await words(f.p, /QA 일시 저장 장애/u).first().waitFor();
  expect(await owner(f.p).inputValue()).toBe("QA 아직 저장 전");
  expect(readOwner(await fixtureRows(f), row.id)).toBe(row.fields.owner);
  await (await expand(f.p, other.fields.hazard, other.fields.process)).click();
  await rowCard(f.p, other.fields.hazard).click();
  const job = button(f.p, new RegExp("^" + row.fields.process + " · 위험"));
  if (await job.getAttribute("aria-expanded") === "true") await job.click();
  await job.click();
  expect.soft(await job.innerText()).toMatch(/저장 안 한|미저장/u);
  expect.soft(await rowCard(f.p, row.fields.hazard).innerText()).toMatch(/저장 안 한|미저장/u);
  expect.soft(await (await edit(f.p, row)).inputValue()).toBe("QA 아직 저장 전");
  await button(f.p, "확인하고 받기").click();
  await expect.poll(() => words(f.p, /저장 안 한 줄\s*1개/u).count(), { timeout: 900 }).toBeGreaterThan(0);
  await focusOn(rowCard(f.p, row.fields.hazard).locator(".."));
  await button(f.p, save).press("Enter");
  await expect.poll(() => f.calls(assessment, "PATCH").map(c => c.status)).toEqual([422, 200]);
  expect(readOwner(await fixtureRows(f), row.id)).toBe("QA 아직 저장 전");
}, 14_000);

it("09 정상 · 안 건드린 평가 기록으로 초안 엑셀을 받으면 추가 PATCH 없이 같은 값", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  const book = await download(f.p);
  expect(f.calls(cyclePatch, "PATCH")).toHaveLength(0);
  expect(cover(book, "평가 담당자").text).toBe(member);
}, timeout);

it.each([draft, confirm])("09 결함 · %s 요청에 평가한 사람만 보내고 다른 탭의 날짜를 보존", async action => {
  const f = await seeded();
  const b = await f.tab();
  await openCycle(f.p, f.id, "받기");
  await openCycle(b, f.id, "받기");
  await evaluation(f.p);
  await field(f.p, "평가한 사람").fill("QA 첫 탭 평가");
  await evaluation(b);
  await field(b, "평가한 날").fill("2026-12-20");
  await button(b, "저장").press("Enter");
  await expect.poll(() => f.db.tables.cycles.find(c => c.id === f.id)?.conducted_from).toBe("2026-12-20");
  if (action === confirm) {
    await count(f.p).fill("2");
    await button(f.p, confirm).click();
    await words(f.p, "다른 창에서 평가한 날이나 사람이 바뀌었어요. 확인하고 다시 눌러 주세요.").waitFor();
    expect(f.calls("confirm")).toEqual([]);
    await confirmedBook(f.p);
  } else {
    const file = await download(f.p);
    expect.soft(cover(file, "실시 기간").text).toContain("2026-12-20");
  }
  const request = f.calls(cyclePatch, "PATCH").at(-1)?.body;
  expect.soft(request).toMatchObject({ personInCharge: "QA 첫 탭 평가" });
  expect.soft(request).not.toHaveProperty("conductedFrom");
  expect.soft(request).not.toHaveProperty("conductedTo");
  expect.soft(f.db.tables.cycles.find(c => c.id === f.id)).toMatchObject({
    conducted_from: "2026-12-20", person_in_charge: "QA 첫 탭 평가",
  });
}, 13_000);

it("10 정상 · 바꾸기에서 평가자를 저장하고 확정 요청 없이 화면과 원장을 갱신", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  await evaluation(f.p);
  await field(f.p, "평가한 사람").fill("QA 나중 평가");
  await button(f.p, "저장").press("Enter");
  await expect.poll(() => f.db.tables.cycles.find(c => c.id === f.id)?.person_in_charge).toBe("QA 나중 평가");
  expect(f.calls("confirm")).toHaveLength(0);
}, timeout);

it("10 결함 · 확정자와 수립 완료일은 평가 기록 저장 묶음 밖, 확정 단추 바로 위", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  for (const name of ["확정한 사람", "개선대책 수립 완료일"]) {
    const target = field(f.p, name);
    expect.soft(await target.isVisible(), name).toBe(true);
  }
  await evaluation(f.p);
  const recordBox = button(f.p, "저장").locator("xpath=ancestor::fieldset");
  for (const name of ["확정한 사람", "개선대책 수립 완료일"]) {
    expect.soft(await recordBox.getByLabel(name, { exact: true }).count(), name).toBe(0);
    const target = field(f.p, name);
    const rectangle = await target.boundingBox();
    const submit = await button(f.p, confirm).boundingBox();
    expect.soft(rectangle && submit && rectangle.y < submit.y).toBe(true);
  }
  await field(f.p, "확정한 사람").fill("QA 서명 담당");
  await field(f.p, "개선대책 수립 완료일").fill("2026-12-23");
  await field(f.p, "평가한 사람").fill("QA 평가 담당");
  await button(f.p, "저장").press("Enter");
  await expect.poll(() => f.calls(cyclePatch, "PATCH").at(-1)?.status).toBe(200);
  expect(f.db.tables.cycles.find(c => c.id === f.id)?.person_in_charge).toBe("QA 평가 담당");
  expect(f.calls("confirm")).toHaveLength(0);
  await count(f.p).fill("3");
  await confirmedBook(f.p);
  expect(f.calls("confirm").at(-1)?.body).toMatchObject({
    confirmedByName: "QA 서명 담당", measuresCompletedOn: "2026-12-23",
  });
}, 14_000);

it("16 정상 · 초안 회차는 한 탭에서 참여 한 건과 확정을 순서대로 저장하고 엑셀 받기", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  await count(f.p).fill("2");
  await confirmedBook(f.p);
  expect(f.traffic.filter(x => ["participation", "confirm"].includes(x.action) && x.method === "POST").map(x => x.action))
    .toEqual(["participation", "confirm"]);
  expect(f.db.tables.cycles.find(c => c.id === f.id)?.status).toBe("confirmed");
}, timeout);

it("16 결함 · 다른 탭이 확정한 회차를 다시 확정해도 참여를 더하지 않고 안내", async () => {
  const f = await seeded();
  const b = await f.tab();
  await openCycle(f.p, f.id, "받기");
  await openCycle(b, f.id, "받기");
  await count(f.p).fill("5");
  await count(b).fill("2");
  await confirmedBook(b);
  const offset = f.traffic.length;
  await button(f.p, confirm).click();
  await expect.poll(() => f.traffic.slice(offset).filter(x => x.tab === f.p).length).toBeGreaterThan(0);
  const calls = f.traffic.slice(offset).filter(x => x.tab === f.p);
  expect.soft(calls[0].method).toBe("GET");
  expect.soft(f.calls("participation")).toHaveLength(0);
  await expect.poll(() => words(f.p, /이미 확정된 평가표예요/u).count(), { timeout: 950 }).toBe(1);
  await button(f.p, "엑셀 받기").waitFor();
  const records = await f.get("records", f.id);
  expect(records.body.participation).toMatchObject([{ participant_count: 2 }]);
  expect(columns(await download(f.p, "엑셀 받기")).rows).toHaveLength(f.rows.length);
}, 13_000);

it("17 정상 · 확정만 일시 실패하면 참여 기록이 한 건 남고 다음 시도에서 중복 저장하지 않음", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  f.failOnce("confirm");
  await count(f.p).fill("2");
  await button(f.p, confirm).click();
  await words(f.p, /다시 누르면 확정부터 이어서 해요/u).waitFor();
  await confirmedBook(f.p);
  expect(f.calls("participation")).toHaveLength(1);
  expect(f.calls("confirm").map(c => c.status)).toEqual([503, 200]);
}, timeout);

it("17 결함 · 참여 기록을 지운 뒤 같은 날짜·인원을 입력하면 같은 값도 다시 저장", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  f.failOnce("confirm");
  await count(f.p).fill("2");
  await button(f.p, confirm).click();
  await words(f.p, /다시 누르면 확정부터 이어서 해요/u).waitFor();
  const original = (await f.get("records", f.id)).body.participation;
  expect(original).toMatchObject([{ held_at: `${day}T00:00:00+09:00`, participant_count: 2 }]);
  await disclosure(f.p, /^참여·공유·교육 기록과 보존 항목$/u).click();
  const participation = f.p.getByRole("article").filter({ has: title(f.p, "근로자 참여") });
  const panel = participation.locator("summary").filter({ hasText: "근로자 참여 기록하기" });
  await panel.click();
  await participation.getByRole("button", { name: "지우기", exact: true }).click();
  const deleteOffset = f.traffic.length;
  await participation.getByRole("button", { name: "지우기 확인", exact: true }).click();
  await expect.poll(() => f.calls(/^participation\//u, "DELETE").at(-1)?.status).toBe(200);
  await expect.poll(() => f.traffic.slice(deleteOffset).some(call => call.action === "records" &&
    call.tab === f.p && call.method === "GET" && JSON.stringify(call.reply.participation) === "[]")).toBe(true);
  expect((await f.get("records", f.id)).body.participation).toEqual([]);
  expect.soft(await words(f.p, "직원과 함께 본 기록을 저장했어요.").count()).toBe(0);
  const stage = String(f.calls("participation")[0].body.stage);
  const stageInput = participation.getByLabel(/참여 단계/u);
  if (!(await stageInput.isVisible())) {
    if (!(await panel.isVisible())) await disclosure(f.p, /^참여·공유·교육 기록과 보존 항목$/u).click();
    await panel.click();
  }
  await stageInput.selectOption(stage);
  await participation.getByLabel(/참여한 날/u).fill(day);
  await participation.getByLabel(/참석 인원/u).fill("2");
  await participation.getByRole("button", { name: "참여 기록 추가" }).click();
  await expect.poll(() => f.calls("participation").length, { timeout: 950 }).toBe(2);
  expect(f.calls("participation").map(c => c.status)).toEqual([201, 201]);
  expect(f.calls("participation").map(c => c.body.heldAt)).toEqual([day, day]);
  const records = await f.get("records", f.id);
  // delta_11 §17: the input day is unchanged and both writes store Korean midnight.
  expect(records.body.participation).toMatchObject([{ held_at: `${day}T00:00:00+09:00`, participant_count: 2 }]);
}, 14_000);

it("19① 정상 · 일반 이월 행의 위험 문장과 대책을 그대로 표시", async () => {
  const f = await carried();
  await openCycle(f.p, f.id);
  await (await expand(f.p, f.rows[0].fields.hazard, f.rows[0].fields.process)).waitFor();
  expect(f.rows[0].fields.controlMeasure).toBeTruthy();
}, timeout);

it("19① 결함 · main 시절 직접 적은 빈 위험의 옛 안내는 이월 후 화면·엑셀에서 숨김", async () => {
  const f = await setup();
  const sourceId = await f.make({ ...restaurant, customOnly: true, customJob: "QA 옛 직접 작성" });
  const old = f.db.tables.assessments.find(row => row.cycle_id === sourceId)!;
  const historic = "QA 옛 직접 작성 — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요";
  old.hazard_text = historic;
  await f.finalize(sourceId);
  const next = await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 옛 자료 이월", previousCycleId: sourceId });
  const id = (next.cycle as { id: string }).id;
  await f.post("carryover", { cycleId: id, fromCycleId: sourceId });
  await openCycle(f.p, id);
  const heading = button(f.p, /^QA 옛 직접 작성 · 위험/u);
  if (await heading.isVisible() && await heading.getAttribute("aria-expanded") === "false") await heading.click();
  expect.soft(await words(f.p, /준비된 질문이 없어요/u).count()).toBe(0);
  const table = columns(await finishBook(f.p));
  expect(table.rows).toHaveLength(1);
  expect.soft(JSON.stringify(table.rows)).not.toContain("준비된 질문이 없어요");
}, 13_000);

it("19② 정상 · 상·중·하 척도 묶음은 실제 저장 행의 등급 수를 표시", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id);
  const group = f.rows[0].fields.process;
  const groupRows = f.rows.filter(row => row.fields.process === group);
  const label = await button(f.p, new RegExp("^" + group + " · 위험")).innerText();
  for (const level of ["상", "중", "하"]) {
    expect(label).toMatch(new RegExp(level + "\\s+" + groupRows.filter(r => r.scale.riskLevel === level).length + "(?!\\d)"));
  }
}, timeout);

it("19② 결함 · 숫자 척도는 모두 정하면 0개, 위험성 하나를 비우면 1개 표시", async () => {
  const f = await setup();
  const id = await f.make(chosen);
  await f.post("cycle-scale", { cycleId: id, choice: { kind: "builtin", id: "kosha_3x3_v1" } }, 200);
  const original = await f.rows(id);
  const group = original[0].fields.process;
  for (const row of original.filter(row => row.fields.process === group)) {
    await patch(f, row, { scale: { likelihood: 2, severity: 2 } });
  }
  await openCycle(f.p, id);
  const header = button(f.p, new RegExp("^" + group + " · 위험"));
  expect.soft(await header.innerText()).toMatch(/정할 것\s*0개/u);
  expect.soft(await header.innerText()).not.toMatch(/[상중하]\s+\d+/u);
  const row = original[0];
  await patch(f, row, { scale: { likelihood: null } });
  await openCycle(f.p, id);
  expect(await header.innerText()).toMatch(/정할 것\s*1개/u);
}, 13_000);

it("19③ 결함 · 받을 때 두 바꾸기 버튼은 평가와 참여를 접근성 이름으로 구분", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id, "받기");
  await count(f.p).fill("2");
  expect.soft(await button(f.p, /바꾸기.*평가|평가.*바꾸기/u).count()).toBe(1);
  expect.soft(await button(f.p, /바꾸기.*참여|참여.*바꾸기/u).count()).toBe(1);
}, timeout);

it("19④ 정상 · 중간 줄을 키보드로 저장하면 다음 위험 편집으로 초점 이동", async () => {
  const f = await seeded();
  await openCycle(f.p, f.id);
  const card = f.p.getByRole("article").getByRole("button").filter({ hasText: /위험성/u }).first();
  if (!(await card.isVisible())) await button(f.p, /^.+ · 위험 \d+개/u).first().click();
  await card.click();
  await owner(f.p).fill("QA 중간 줄");
  await button(f.p, save).press("Enter");
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  await focusOn(f.p.getByRole("article").filter({ has: owner(f.p) }));
}, timeout);

it("19④ 결함 · 나머지 보기 뒤 첫 추가 줄과 마지막 줄 저장 뒤 다음 동작에 초점", async () => {
  const f = await setup();
  const id = await f.make(chosen);
  const current = await f.rows(id);
  const process = current[0].fields.process;
  for (let index = 1; index <= 12; index++) {
    const posted = await f.post("assessments", { cycleId: id, fields: {
      process, hazard: "QA 추가 위험 " + String(index).padStart(2, "0"), controlMeasure: "QA 안내",
      owner: member, due: "2027-01-07",
    }, scale: { riskLevel: "하" } });
    expect(posted.assessmentId).toBeTruthy();
  }
  await openCycle(f.p, id);
  const group = button(f.p, new RegExp("^" + process + " · 위험"));
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  const more = button(f.p, /^나머지 \d+줄 보기$/u);
  const groupBox = group.locator("xpath=ancestor::section[1]");
  const before = await groupBox.getByRole("article").count();
  await more.press("Enter");
  const cards = groupBox.getByRole("article");
  expect(await cards.count()).toBeGreaterThan(before);
  await expect.soft(focusOn(cards.nth(before))).resolves.toBeUndefined();
  await cards.last().getByRole("button").first().click();
  await owner(f.p).fill("QA 마지막 줄");
  await button(f.p, save).press("Enter");
  await expect.poll(() => f.calls(assessment, "PATCH").at(-1)?.status).toBe(200);
  const destination = button(f.p, "확인하고 받기").or(cards.last().getByRole("button")).or(group);
  await expect.poll(() => destination.evaluateAll(elements => elements.some(element => element === document.activeElement)),
    { timeout: 1500 }).toBe(true);
}, 15_000);
