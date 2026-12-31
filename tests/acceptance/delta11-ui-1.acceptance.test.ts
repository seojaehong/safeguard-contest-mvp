import { expect, it } from "vitest";
import type { Page } from "playwright";
import {
  browserTests, button, columns, cover, defaults, download, draft, field, fixture, focusOn,
  locked, oldKey, openCycle, origin, pick, proposal, restaurant, site, start, title, words, workbook, xlsxMime,
  type Preview,
} from "./helpers/delta11";

const setup = browserTests();
const timeout = 13_000;
const first = /^평가표 만들기$|^다시 저장$/u;
const decide = (p: Page) => title(p, "정하기");
const guestDraft = "평가표 초안 보기";
const carry = { ...restaurant, customOnly: true, customJob: "QA 비회원 표찰" };

async function guestCarry(p: Page) {
  await start(p, true);
  await pick(p);
  await button(p, guestDraft).click();
  await title(p, "평가표 초안").waitFor();
  await Promise.all([p.waitForURL(url => url.pathname === "/login"), button(p, "로그인하고 이어서 저장").click()]);
}
async function seedCarry(p: Page, version = 3) {
  await p.goto(origin + "/login");
  // delta_12 §2: all continuing tests use the current packet. The rollout test uses v1.
  await p.evaluate(({ key, answers, version }) => {
    const { presence: _presence, ...selection } = answers;
    sessionStorage.setItem(key, JSON.stringify({ v: version, savedAt: Date.now(),
      ...(version === 3 ? { requestId: crypto.randomUUID(), answers: { ...selection, rowAnswers: {} } } : { answers }) }));
  }, { key: oldKey, answers: carry, version });
}
async function chooseDestination(p: Page, id: string) {
  const choice = p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
  if (await choice.isVisible()) await choice.selectOption(id);
}
async function marks(page: Page, row: Preview) {
  const group = button(page, new RegExp("^" + row.job + " · 위험"));
  const box = group.locator("xpath=ancestor::section[1]");
  const article = box.getByRole("article").filter({ has: page.getByText(row.hazard, { exact: true }) });
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  const more = box.getByRole("button", { name: /^나머지 \d+줄 보기$/u });
  if (!(await article.isVisible()) && await more.isVisible()) await more.click();
  return article;
}
const entries = (p: Page) => p.evaluate(() => Object.entries(sessionStorage));

it("02 화면 · 초안과 회원 저장의 일시적 조회 오류 뒤 표시를 유지하고 각각 다시 누른다", async () => {
  for (const guest of [true, false]) {
    const f = await setup();
    await start(f.p, guest);
    await pick(f.p);
    const sample = (f.calls(guest ? "preview" : "first-time-preview").at(-1)?.reply.rows as Preview[])[0];
    const row = await marks(f.p, sample);
    const yes = row.getByRole("button", { name: "있어요", exact: true });
    await yes.waitFor();
    await yes.press("Space");
    const endpoint = guest ? "draft" : "first-time";
    f.failOnce(endpoint);
    const submit = guest ? guestDraft : first;
    await button(f.p, submit).click();
    await words(f.p, /QA 일시 저장 장애/u).first().waitFor();
    expect(await yes.getAttribute("aria-pressed")).toBe("true");
    expect(f.db.tables.cycles).toHaveLength(0);
    await button(f.p, submit).click();
    await (guest ? title(f.p, "평가표 초안") : decide(f.p)).waitFor();
    const save = f.calls(endpoint);
    expect(save.map(x => x.status)).toEqual([503, guest ? 200 : 201]);
    expect(save[0].body.answers).toEqual(save[1].body.answers);
    if (!guest) {
      const book = await downloadFromDecide(f.p);
      expect(columns(book).rows.map(x => x["위험한 상황과 결과"])).toContain(sample.hazard);
    }
  }
}, 23_000);

async function downloadFromDecide(p: Page) {
  await button(p, "확인하고 받기").click();
  return download(p, draft);
}

it("03 정상 · 사업장 하나에 로그인 이어쓰기하면 자동으로 한 회차를 저장", async () => {
  const f = await setup(fixture(undefined, true));
  await seedCarry(f.p);
  await start(f.p);
  await field(f.p, /사업장\(가게\) 이름/u).fill("QA 정상 사업장");
  await button(f.p, "저장하고 계속").click();
  await decide(f.p).waitFor();
  expect(f.calls("first-time").map(x => x.status)).toEqual([201]);
  const id = String(f.calls("first-time")[0].reply.cycleId);
  expect((await f.rows(id)).map(r => r.fields.process)).toEqual([carry.customJob]);
  expect(columns(await downloadFromDecide(f.p)).rows).toHaveLength(1);
}, timeout);

it("03 결함 · 다른 탭이 먼저 만든 사업장은 이름을 보여 주고 여기에 만들기 전까지 저장하지 않는다", async () => {
  const f = await setup(fixture(undefined, true));
  await seedCarry(f.p);
  await start(f.p);
  await field(f.p, /사업장\(가게\) 이름/u).fill("QA 먼저 쓰던 이름");
  const second = await f.tab();
  await start(second);
  await field(second, /사업장\(가게\) 이름/u).fill("QA 두 번째 탭 사업장");
  await button(second, "시작하기").click();
  await button(second, /^처음 만들어요/u).waitFor();
  await button(f.p, "저장하고 계속").click();
  await expect.poll(() => f.calls("context").at(-1)?.reply.code).toBe("WORKSPACE_CHANGED");
  const consent = button(f.p, "여기에 만들기");
  await expect.poll(async () => (await consent.isVisible()) || f.calls("first-time").length > 0).toBe(true);
  expect.soft(f.calls("first-time")).toHaveLength(0);
  expect.soft(f.db.tables.cycles).toHaveLength(0);
  await consent.waitFor();
  await words(f.p, /QA 두 번째 탭 사업장/u).first().waitFor();
  await consent.click();
  // delta_12 §1: attempting first-workspace setup consumes automatic saving.
  await button(f.p, first).waitFor();
  expect(f.calls("first-time")).toHaveLength(0);
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  expect(f.db.tables.cycles).toHaveLength(1);
}, timeout);

it("04 정상 · 시작 화면에서는 사업장을 바꾸고 처음 만들기 답은 원래 사업장에 저장", async () => {
  const f = await setup();
  await start(f.p);
  await site(f.p).selectOption(f.second.siteId);
  await pick(f.p);
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  expect(f.db.tables.cycles).toMatchObject([{ site_id: f.second.siteId }]);
}, timeout);

it("04 결함 · 처음 만들기와 이어쓰기의 미저장 답 잠금, 저장하거나 버리면 해제", async () => {
  const f = await setup();
  await start(f.p);
  await pick(f.p);
  await locked(f.p);
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  expect(await site(f.p).isEnabled()).toBe(true);

  const resume = await setup();
  await seedCarry(resume.p);
  resume.failOnce("first-time", "POST", 422);
  await start(resume.p);
  await resume.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).selectOption(resume.scope.siteId);
  await button(resume.p, "다시 저장").waitFor();
  await expect.soft(locked(resume.p)).resolves.toBeUndefined();
  await button(resume.p, "처음 화면으로").click();
  await button(resume.p, /^처음 만들어요/u).waitFor();
  expect(resume.db.tables.cycles).toHaveLength(0);
  expect(await site(resume.p).isEnabled()).toBe(true);
}, 19_000);

it("11 정상 · 한 번 저장하면 요청·회차·엑셀은 한 건씩", async () => {
  const f = await setup();
  await start(f.p);
  await pick(f.p);
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  expect(f.calls("first-time")).toHaveLength(1);
  expect(f.db.tables.cycles).toHaveLength(1);
  expect(columns(await downloadFromDecide(f.p)).rows).toHaveLength((await f.rows(f.db.tables.cycles[0].id)).length);
}, timeout);

it("11 결함 · 서버가 저장한 응답만 끊고 자정과 다른 탭의 배정 변경 뒤 같은 본문 재시도", async () => {
  const f = await setup();
  const work = await f.make({ ...restaurant, customOnly: true, customJob: "QA 배정 기본값" });
  await f.post("assessments", { cycleId: work, defaultAssignment: true, scale: { riskLevel: "중" },
    fields: { process: "QA 배정 기본값", hazard: "QA 손 끼임", controlMeasure: "QA 분리 작업",
      owner: defaults.owner, due: defaults.due } });
  const second = await f.tab();
  await openCycle(second, work);
  await start(f.p);
  await pick(f.p);
  let lost = false;
  f.options.drop = call => {
    if (lost || call.tab !== f.p || call.action !== "first-time" || call.status !== 201) return false;
    lost = true;
    return true;
  };
  await button(f.p, first).click();
  if (await words(f.p, "이번에는 어떤 평가인가요?").isVisible()) await button(f.p, first).click();
  await expect.poll(() => lost).toBe(true);
  // delta_21 12항의 안내 문구
  await words(f.p, "인터넷 연결이 끊겼어요. 연결을 확인하고 다시 눌러 주세요.").first().waitFor();
  const firstWrite = f.calls("first-time")[0];
  expect(firstWrite.status).toBe(201);
  const saved = String(firstWrite.reply.cycleId);
  expect((await f.rows(saved)).length).toBeGreaterThan(0);
  await button(second, "한꺼번에 바꾸기").click();
  await field(second, "맡을 사람").fill("QA 다른 탭 배정");
  await button(second, /^[1-9]\d*줄 바꾸기$/u).click();
  await second.getByRole("status").filter({ hasText: /\d+줄을 저장했어요/u }).waitFor({ timeout: 5000 });
  await f.p.clock.setSystemTime(new Date("2026-12-24T15:02:00Z"));
  expect(await f.p.evaluate(() => new Date().getDate())).toBe(25);
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  const writes = f.calls("first-time");
  expect(writes).toHaveLength(2);
  expect.soft(writes[1].body).toEqual(firstWrite.body);
  expect.soft(writes[1].reply.cycleId).toBe(saved);
  expect.soft(f.db.tables.cycles).toHaveLength(2);
  expect.soft(cover(await downloadFromDecide(f.p), "실시 기간").text).toContain(defaults.conductedFrom);
}, 17_000);

it("12 정상 · 이어쓰기 성공 뒤 새로고침해도 같은 답으로 회차를 더 만들지 않는다", async () => {
  const f = await setup();
  await seedCarry(f.p);
  await start(f.p);
  await f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).waitFor();
  await chooseDestination(f.p, f.scope.siteId);
  await decide(f.p).waitFor();
  await f.p.reload();
  await button(f.p, /^처음 만들어요/u).waitFor();
  expect(f.calls("first-time")).toHaveLength(1);
  expect((await entries(f.p)).filter(([, value]) => value.includes(carry.customJob))).toEqual([]);
}, timeout);

it("11·12 delta_12 §1 · 저장 실패 뒤 새로고침하고 직접 누른 같은 답은 같은 요청 번호", async () => {
  const f = await setup();
  await seedCarry(f.p);
  f.failOnce("first-time", "POST", 422);
  await start(f.p);
  await f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).waitFor();
  await chooseDestination(f.p, f.scope.siteId);
  await button(f.p, "다시 저장").waitFor();
  const firstWrite = f.calls("first-time")[0];
  expect(firstWrite.status).toBe(422);
  expect(firstWrite.body.requestId).toMatch(/^[\da-f-]{36}$/u);
  const retained = (await entries(f.p)).filter(([, value]) => value.includes(carry.customJob));
  expect.soft(retained.some(([, value]) => value.includes(String(firstWrite.body.requestId)))).toBe(true);
  await f.p.clock.setSystemTime(new Date("2026-12-24T15:02:00Z"));
  await f.p.reload();
  await expect.poll(async () => (await f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).isVisible()) ||
    (await button(f.p, /^처음 만들어요/u).isVisible()) || (await decide(f.p).isVisible())).toBe(true);
  await chooseDestination(f.p, f.scope.siteId);
  const retry = button(f.p, first);
  await retry.and(f.p.locator(":enabled")).or(decide(f.p)).first().waitFor();
  expect(f.calls("first-time")).toHaveLength(1);
  await retry.click();
  await decide(f.p).waitFor();
  const writes = f.calls("first-time");
  expect(writes.map(w => w.status)).toEqual([422, 201]);
  expect(writes[1].body).toMatchObject({ requestId: firstWrite.body.requestId,
    answers: firstWrite.body.answers, siteId: firstWrite.body.siteId });
  expect(f.db.tables.cycles).toHaveLength(1);
  expect((await entries(f.p)).filter(([, value]) => value.includes(carry.customJob))).toEqual([]);
}, timeout);

it("11·12 delta_12 §1 · 로그인 이어쓰기 응답 유실 뒤 직접 만들어 같은 회차를 연다", async () => {
  const f = await setup();
  await seedCarry(f.p);
  let dropped = false;
  f.options.drop = call => {
    if (dropped || call.action !== "first-time" || call.status !== 201) return false;
    dropped = true;
    return true;
  };
  await start(f.p);
  await f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).waitFor();
  await chooseDestination(f.p, f.scope.siteId);
  await expect.poll(() => dropped).toBe(true);
  await button(f.p, first).waitFor();
  const original = f.calls("first-time")[0];
  expect(f.db.tables.cycles.map(cycle => cycle.id)).toEqual([original.reply.cycleId]);
  await f.p.clock.setSystemTime(new Date("2026-12-24T15:02:00Z"));
  await f.p.reload();
  const choice = f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
  await choice.or(decide(f.p)).or(button(f.p, /^처음 만들어요/u)).first().waitFor();
  await chooseDestination(f.p, f.scope.siteId);
  const retry = button(f.p, first);
  await retry.and(f.p.locator(":enabled")).or(decide(f.p)).first().waitFor();
  expect(f.calls("first-time")).toHaveLength(1);
  await retry.click();
  await decide(f.p).waitFor();
  expect(f.calls("first-time")).toHaveLength(2);
  expect(f.calls("first-time")[1].body).toMatchObject({
    requestId: original.body.requestId, answers: original.body.answers, siteId: original.body.siteId,
  });
  expect(f.db.tables.cycles.map(cycle => cycle.id)).toEqual([original.reply.cycleId]);
  const saved = await f.rows(String(original.reply.cycleId));
  expect(saved.map(row => row.fields.process)).toEqual([carry.customJob]);
  expect(columns(await downloadFromDecide(f.p)).rows).toHaveLength(1);
}, 14_000);

it("13 정상 · 묶음을 바꾸지 않으면 있음·빼기 표시가 원장과 엑셀에 일치", async () => {
  const f = await setup();
  await start(f.p);
  await pick(f.p);
  const [removed, included] = f.calls("first-time-preview").at(-1)?.reply.rows as Preview[];
  await (await marks(f.p, removed)).getByRole("button", { name: "빼기", exact: true }).press("Space");
  await (await marks(f.p, included)).getByRole("button", { name: "있어요", exact: true }).press("Space");
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  const id = f.db.tables.cycles[0].id;
  const hazards = (await f.rows(id)).map(r => r.fields.hazard);
  expect(hazards).toContain(included.hazard);
  expect(hazards).not.toContain(removed.hazard);
  expect(columns(await downloadFromDecide(f.p)).rows.map(r => r["위험한 상황과 결과"]).sort()).toEqual(hazards.sort());
}, timeout);

it("13 결함 · 입고 일을 빼도 다른 일로 옮긴 위험의 있음·빼기 상태 보존", async () => {
  const f = await setup();
  await start(f.p);
  await pick(f.p, "납품 도매상");
  const before = f.calls("first-time-preview").at(-1)?.reply.rows as Preview[];
  const job = "입고 및 검수";
  const shared = before.filter(row => row.job === job);
  expect(shared.length).toBeGreaterThan(1);
  const setReceiving = async (checked: boolean) => {
    await button(f.p, /^(?:일 더하거나 빼기|일 고치기)$/u).press("Enter");
    const entry = f.p.getByRole("group", { name: "하는 일", exact: true })
      .getByRole("checkbox", { name: /^입고 및 검수(?:\s|$)/u });
    await entry.first().waitFor();
    for (const choice of await entry.all()) await choice.setChecked(checked);
    await button(f.p, "다음").press("Enter");
    await proposal(f.p).waitFor();
  };
  const previewCount = () => f.calls("first-time-preview").length;
  let offset = previewCount();
  await setReceiving(false);
  await words(f.p, /다른 일에도 있어 남겨 두었어요/u).waitFor();
  const after = f.calls("first-time-preview").at(-1)?.reply.rows as Preview[];
  const moved = shared.flatMap(row => {
    const next = after.find(other => other.hazard === row.hazard && other.job !== job);
    return next ? [{ row, next }] : [];
  }).slice(0, 2);
  expect(moved).toHaveLength(2);
  await setReceiving(true);
  await expect.poll(previewCount).toBe(offset + 2);
  offset = previewCount();
  for (const [index, { row }] of moved.entries()) {
    await (await marks(f.p, row)).getByRole("button", { name: index % 2 ? "빼기" : "있어요", exact: true }).press("Space");
  }
  await setReceiving(false);
  await words(f.p, /다른 일에도 있어 남겨 두었어요/u).waitFor();
  expect(previewCount()).toBe(offset + 1);
  for (const [index, { next }] of moved.entries()) {
    const article = await marks(f.p, next);
    const control = article.getByRole("button", { name: index % 2 ? "빼기" : "있어요", exact: true });
    expect.soft(await control.getAttribute("aria-pressed"), next.hazard).toBe("true");
  }
  await button(f.p, first).click();
  await decide(f.p).waitFor();
  const file = columns(await downloadFromDecide(f.p)).rows;
  const ledger = await f.rows(f.db.tables.cycles[0].id);
  for (const [index, { next }] of moved.entries()) {
    expect.soft(ledger.some(r => r.fields.hazard === next.hazard), next.hazard).toBe(index % 2 === 0);
    expect.soft(file.some(r => r["위험한 상황과 결과"] === next.hazard), next.hazard).toBe(index % 2 === 0);
  }
}, 15_000);

it("18 delta_12 §2 · v1 이어쓰기를 지우고 변경 안내를 보이며 새 평가표를 만들지 않는다", async () => {
  const f = await setup();
  await seedCarry(f.p, 1);
  await start(f.p);
  await words(f.p, "사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요.").waitFor();
  expect(f.calls("first-time-preview")).toHaveLength(0);
  expect(f.calls("first-time")).toHaveLength(0);
  expect(f.db.tables.cycles).toHaveLength(0);
  expect((await entries(f.p)).filter(([key]) => key === oldKey)).toEqual([]);
}, timeout);

it("18 결함 · 새 이어쓰기 패킷은 기존 열쇠의 v1·v2 자료로 식별되지 않는다", async () => {
  const f = await setup();
  await guestCarry(f.p);
  const packets = (await entries(f.p)).flatMap(([key, raw]) => {
    try {
      const json: unknown = JSON.parse(raw);
      if (typeof json !== "object" || !json || !("answers" in json) || !("v" in json)) return [];
      return [{ key, version: json.v }];
    } catch { return []; }
  });
  expect(packets.length).toBeGreaterThan(0);
  expect(packets.filter(packet => packet.key === oldKey && [1, 2].includes(Number(packet.version)))).toEqual([]);
}, timeout);

it("19③ 정상 · 한 탭에서 일 이름을 읽고 해당 묶음만 펼친다", async () => {
  const f = await setup();
  await start(f.p);
  await pick(f.p);
  const firstGroup = button(f.p, /^.+ · 위험 \d+개/u).first();
  await firstGroup.click();
  expect(await firstGroup.getAttribute("aria-expanded")).toBe("true");
}, timeout);

it("19④ 정상 · 사업장 추가를 열고 취소하면 기존 사업장을 유지", async () => {
  const f = await setup();
  await start(f.p);
  await button(f.p, "사업장 추가").click();
  await field(f.p, "사업장 이름").waitFor();
  await button(f.p, "취소").click();
  expect(await site(f.p).inputValue()).toBe(f.scope.siteId);
  expect(f.calls("workspaces")).toHaveLength(0);
}, timeout);

it("19④ 결함 · 키보드로 사업장 추가를 열면 새 입력으로 초점 이동", async () => {
  const f = await setup();
  await start(f.p);
  await button(f.p, "사업장 추가").press("Enter");
  const form = field(f.p, "사업장 이름").locator("xpath=ancestor::form");
  await focusOn(form);
}, timeout);

async function uploadStart(p: Page, bytes: Buffer) {
  await start(p);
  await button(p, /^쓰던 서식이 있어요/u).click();
  const input = p.getByTestId("start-upload");
  const selectFile = () => input.setInputFiles({ name: "QA 수시.xlsx", mimeType: xlsxMime, buffer: bytes });
  return selectFile;
}
async function reupload(f: Awaited<ReturnType<typeof setup>>, fail?: "file" | "sources") {
  const donor = fixture();
  await donor.make({ ...restaurant, jobs: ["T07285"] });
  const id = await donor.make({ ...restaurant, jobs: ["T07285"] }, { assessmentType: "ad_hoc" });
  const bytes = await donor.exportBytes(id);
  expect(cover(await workbook(bytes), "평가 종류").text).toBe("수시");
  const send = await uploadStart(f.p, bytes);
  if (fail) {
    f.failOnce(fail, fail === "file" ? "PUT" : "POST");
    await send();
    await words(f.p, /서식을 읽지 못했습니다/u).first().waitFor();
    expect(f.db.tables.cycles).toHaveLength(1);
    expect(f.db.tables.assessments).toHaveLength(0);
    expect(f.calls(fail, fail === "file" ? "PUT" : "POST").map(c => c.status)).toEqual([503]);
  }
  await send();
  await title(f.p, "시트·영역·열 확인").waitFor();
  await button(f.p, "연결 확인 · 평가표 저장").click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  expect.soft(f.db.tables.cycles).toMatchObject([{ assessment_type: "ad_hoc" }]);
  expect(f.db.tables.assessments.length).toBeGreaterThan(0);
  if (f.db.tables.cycles.length === 1) {
    const book = await workbook(await f.exportBytes(f.db.tables.cycles[0].id));
    expect.soft(cover(book, "평가 종류").text).toBe("수시");
  }
}

it("15 정상 · 처음 올리는 표준 엑셀의 수시 유형을 화면·원장·엑셀에서 보존", async () => {
  await reupload(await setup());
}, 13_000);

it.each(["file", "sources"] as const)("15 결함 · %s가 한 번 실패해 빈 회차가 남아도 재업로드 유형은 수시", async fail => {
  await reupload(await setup(), fail);
}, 13_000);
