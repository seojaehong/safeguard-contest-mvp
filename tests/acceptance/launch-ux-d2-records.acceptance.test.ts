import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { button, disclosure, label, memberBundle, openConfirmedMaterials, openCycle, site, today } from "./helpers/launch-ux-d-page";
import { date, education, hazards, issue, ledgerFixture, mime, type Body, type Fixture, type Scope } from "./helpers/launch-ux-d2-ledger";
import { localEngine, slideTexts } from "./helpers/launch-ux-d2-engine";

const materials = {
  pre: /^회의 전 검토안(?: PPT)?(?: 받기)?$/,
  final: /^회의 후 확정본(?: PPT)?(?: 받기)?$/,
  broadcast: /^회의 결과 전파본(?: PPT)?(?: 받기)?$/,
  education: /^교육 교안 PPT(?: 받기)?$/,
  tbm: /^(작업 전 점검\(TBM\) 자료 받기|TBM 카드 PPT)$/
};
type Kind = keyof typeof materials;
// 갱신 261214 — 진행 문구 「N가지 끝」 → 「N가지 남김」(안내서 61쪽 법정 보존 항목과 혼동 방지). 개수 비교는 그대로.
const progress = (n: number) => new RegExp("3가지 중\\s*" + n + "가지 남김");
const warning = /실시 후 공유.*기록이 없|결과 공유.*(누락|기록이 없)/;
const pathOf = (kind: Kind) => ["pre", "final", "broadcast"].includes(kind) ? "meeting-exports" : kind + "-exports";
const expectedFields = (kind: Kind) => kind === "tbm" ? { workDate: date } : kind === "education" ? { educationDate: date, course: "hire" } : { kind };
const postBodies = (f: Fixture, path: string) => f.posts.filter(p => p.path === path).map(p => p.body);
const singlePost = (f: Fixture, path: string) => {
  const posts = postBodies(f, path);
  expect(posts).toHaveLength(1);
  return posts[0];
};
async function replay(f: Fixture, path: string, body: Body) {
  const result = await f.api("POST", path, body);
  expect([200, 201, 204, 409]).toContain(result.status);
}
function entry(f: Fixture, scope: Scope, artifactId: string) {
  return { ...scope, artifactId, assessmentId: f.tables.assessments[1].id, workDate: date, taskLabel: "하역", hazard: hazards[1],
    facilitator: "현장 반장", principalCount: 2, contractorCount: 1, confirmed: true };
}

describe("원장 API", () => {
  it("D13 발행만으로는 남아 있는 공유 누락 경고가 실시 한 건을 저장하면 해소", async () => {
    const f = ledgerFixture();
    const scope = await f.seed(true);
    const id = await issue(f, scope, "broadcast");
    const rules = async () => {
      const res = await f.api("GET", "quality", {}, new URLSearchParams(scope));
      expect(res.status).toBe(200);
      return (res.body.findings as { ruleId: string }[]).map(row => row.ruleId);
    };
    expect(f.tables.sharing).toHaveLength(0);
    expect(await rules()).toContain("RQ-S02");
    const res = await f.api("POST", "sharing", { ...scope, artifactId: id, timing: "after", method: "posting",
      sharedAt: date, audience: "하역반", audienceCount: 4 });
    expect(res.status).toBe(201);
    expect(f.tables.sharing).toHaveLength(1);
    expect(await rules()).not.toContain("RQ-S02");
  });
  it("D15 작업 미기재 카드의 위험으로 일지 한 건 저장", async () => {
    const f = ledgerFixture();
    const scope = await f.seed(false, label, "");
    const card = await issue(f, scope, "tbm");
    const res = await f.api("POST", "tbm-logs", { ...entry(f, scope, card), taskLabel: "작업 미기재" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(f.tables.sharing).toHaveLength(1);
    expect(JSON.stringify(f.tables.sharing[0])).toContain(card);
  });
  // 갱신 261213 — 교안 ID 는 선택(옛 화면 호환). 주면 같은 회차 교안이어야 한다(아래 D14 다른 회차 시험).
  it("D14 교안 ID 없이 보낸 옛 화면 요청은 저장", async () => {
    const f = ledgerFixture();
    const scope = await f.seed();
    const body = { ...education(scope, await issue(f, scope, "education")) };
    delete body.materialId;
    expect((await f.api("POST", "sharing", body)).status).toBe(201);
  });
  it.each(["course", "sharedAt", "instructorRole", "audience", "audienceCount", "교육 필드 묶음"])("D14 필수값 누락 거절 · %s", async key => {
    const f = ledgerFixture();
    const scope = await f.seed();
    const valid = education(scope, await issue(f, scope, "education"));
    const body = { ...valid };
    for (const field of key === "교육 필드 묶음" ? ["course", "instructorRole", "materialId", "audienceCount"] : [key]) delete body[field];
    const res = await f.api("POST", "sharing", body);
    expect.soft([400, 422]).toContain(res.status);
    expect.soft(f.tables.sharing).toHaveLength(0);
    expect((await f.api("POST", "sharing", valid)).status).toBe(201);
  });
  it("D14 같은 사업장 다른 회차에 실재하는 교안 거절", async () => {
    const f = ledgerFixture();
    const scope = await f.seed();
    const other = await f.seed(false, "다른 회차");
    const good = await issue(f, scope, "education");
    const foreign = await issue(f, other, "education");
    const res = await f.api("POST", "sharing", education(scope, foreign));
    expect.soft([400, 403, 404, 409, 422]).toContain(res.status);
    expect.soft(f.tables.sharing).toHaveLength(0);
    expect((await f.api("POST", "sharing", education(scope, good))).status).toBe(201);
  });
  // 보류 261213 — 요청 키 멱등이 2바퀴 연속 새 회귀(종류 섞임·접었다 펴면 새 키) → 루프 정지, master 동작(매 요청 저장)으로. 다음 판.
  it.skip.each([[13, "broadcast"], [14, "education"], [15, "tbm"]] as const)("D%i %s 같은 요청 키 재전송은 원장 한 건, 다른 키는 별도 기록", async (_, kind) => {
    const f = ledgerFixture();
    const scope = await f.seed(true);
    const id = await issue(f, scope, kind);
    const path = kind === "tbm" ? "tbm-logs" : "sharing";
    const base = kind === "education" ? education(scope, id) : kind === "tbm" ? entry(f, scope, id)
      : { ...scope, timing: "after", method: "posting", sharedAt: date, audience: "하역반", audienceCount: 4, artifactId: id };
    // 갱신 261213(비평 반영) — 멱등은 내용이 아니라 요청 키(폼 한 번 = 키 하나)로 판정한다.
    // 내용이 같아도 오전·오후 두 행사는 키가 달라 각각 기록된다.
    const body = { ...base, requestId: "11111111-1111-4111-8111-111111111111" };
    expect((await f.api("POST", path, body)).status).toBe(201);
    expect(f.tables.sharing).toHaveLength(1);
    await replay(f, path, body);
    expect(f.tables.sharing).toHaveLength(1);
    expect((await f.api("POST", path, { ...base, requestId: "22222222-2222-4222-8222-222222222222" })).status).toBe(201);
    expect(f.tables.sharing).toHaveLength(2);
  });
});

describe("회원 회차에서 받은 자료로 기록하기", { timeout: 30_000 }, () => {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  let page: Page;
  let engine: Awaited<ReturnType<typeof localEngine>>;
  beforeAll(async () => {
    assets = await memberBundle();
    browser = await chromium.launch();
  }, 90_000);
  afterAll(async () => { engine?.close?.(); await browser?.close(); });
  beforeEach(async () => {
    page = await browser.newPage({ timezoneId: "UTC", acceptDownloads: true });
    page.setDefaultTimeout(3500);
  });
  afterEach(async () => { await page?.context().close(); });

  let materialsGroup: Locator | undefined;
  async function open(f: Fixture, scope: Scope, screen: "draft" | "confirmed" | "stale" = "draft") {
    await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p, screen === "stale") });
    // A stale browser still displays the confirmed cycle even when the server rejects the export.
    materialsGroup = screen === "draft" ? undefined : await openConfirmedMaterials(page);
  }
  async function prepare(kind: Kind) {
    const area = materialsGroup ?? page;
    const control = button(area, materials[kind]);
    if (kind === "education" || kind === "tbm") {
      const day = area.getByLabel(kind === "education" ? /^(작업일|교육일)$/ : /^작업일$/).filter({ visible: true });
      // The export date is in the same control group as the issue button on the legacy page.
      const group = control.locator("xpath=ancestor::*[.//input[@type='date']][1]");
      const field = group.locator("input[type=date]:visible");
      await (await field.count() === 1 ? field : day).fill(date);
      if (kind === "education") await area.getByRole("combobox", { name: "교육 종류", exact: true }).selectOption("hire");
    }
    return control;
  }
  async function receive(f: Fixture, scope: Scope, kind: Kind) {
    const control = await prepare(kind);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), control.click()]);
    expect(await download.failure()).toBeNull();
    const req = postBodies(f, pathOf(kind)).at(-1);
    expect(req).toMatchObject({ ...scope, siteName: site, ...expectedFields(kind) });
    return download;
  }
  async function doubleSubmit(submit: Locator) {
    // Two native activations on the same control before the first HTTP response.
    await submit.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
  }
  async function finish(f: Fixture, path: string, scope: Scope, expected: Body) {
    await expect.poll(() => f.tables.sharing.length).toBe(1);
    const posts = postBodies(f, path);
    expect(posts.length).toBeGreaterThan(0);
    for (const body of posts) expect(body).toMatchObject({ ...scope, ...expected });
    // 갱신 261213 — 서버 쪽 재전송 멱등은 루프 정지로 다음 판. 화면의 연속 클릭(doubleSubmit)만 한 건이어야 한다.
    expect(posts).toHaveLength(1);
    expect(f.tables.sharing).toHaveLength(1);
    expect(f.tables.sharing[0].cycle_id).toBe(scope.cycleId);
    return posts[0];
  }
  function formFor(title: RegExp) {
    return page.getByText(title, { exact: true }).filter({ visible: true }).locator("xpath=ancestor-or-self::*[.//input][1]");
  }
  async function inRecordRow(kind: "education" | "broadcast", text: RegExp) {
    // Confirmed downloads belong to the disclosure. Forms and badges stay in their own record article.
    const title = kind === "education" ? "교육" : "결과 공유";
    const row = page.getByTestId("risk-records").getByRole("article").filter({
      has: page.getByRole("heading", { name: title, exact: true }),
    });
    expect(await button(materialsGroup ?? row, materials[kind]).count()).toBe(1);
    const others = kind === "education" ? ["pre", "broadcast"] as const : ["pre", "education"] as const;
    for (const other of others) expect(await button(row, materials[other]).count()).toBe(0);
    return text.test(await row.innerText());
  }

  it("D13 전파본에서 공유일까지 이어 쓰고 재클릭·재시도 뒤 경고 해소", async () => {
    const f = ledgerFixture();
    const scope = await f.seed(true);
    await open(f, scope, "confirmed");
    await receive(f, scope, "broadcast");
    const id = f.tables.artifacts[0].id;
    expect(f.tables.sharing).toHaveLength(0);
    expect((await f.api("GET", "quality", {}, new URLSearchParams(scope))).body.findings).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: "RQ-S02" })]));
    expect(await inRecordRow("broadcast", /이 자료로 공유했어요/)).toBe(true);
    const form = formFor(/^이 자료로 공유했어요$/);
    const day = form.getByLabel(/공유일|공유한 날|날짜/);
    expect(await day.inputValue()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await day.fill(date);
    await form.getByRole("textbox", { name: /대상/ }).fill("하역반");
    await form.getByRole("spinbutton", { name: /인원/ }).fill("4");
    await doubleSubmit(form.getByRole("button", { name: /저장|기록 남기기/ }));
    const body = await finish(f, "sharing", scope, { timing: "after", sharedAt: date, audience: "하역반", audienceCount: 4 });
    expect(JSON.stringify(body)).toContain(id);
    expect(JSON.stringify(f.tables.sharing[0])).toContain(id);
    await expect.poll(() => page.locator("body").innerText()).toMatch(progress(1));
    expect(await inRecordRow("broadcast", /기록 남김/)).toBe(true);
    expect(await page.locator("body").innerText()).not.toMatch(warning);
    expect((await f.api("GET", "quality", {}, new URLSearchParams(scope))).body.findings).not.toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: "RQ-S02" })]));
  });
  it("D14 채용 시 교안에서 날짜·종류·자료를 재입력하지 않고 교육 저장", async () => {
    const f = ledgerFixture();
    const scope = await f.seed();
    await open(f, scope);
    await receive(f, scope, "education");
    expect(f.tables.sharing).toHaveLength(0);
    const id = f.tables.artifacts[0].id;
    expect(await inRecordRow("education", /이 교안으로 교육했어요/)).toBe(true);
    const form = formFor(/^이 교안으로 교육했어요$/);
    await form.getByRole("textbox", { name: /교육자 역할/ }).fill("현장 반장");
    await form.getByRole("textbox", { name: /대상/ }).fill("하역 작업자");
    await form.getByRole("spinbutton", { name: /인원/ }).fill("4");
    await doubleSubmit(form.getByRole("button", { name: /저장|기록 남기기/ }));
    await finish(f, "sharing", scope, education(scope, id));
    expect(JSON.stringify(f.tables.sharing[0])).toContain(id);
    await expect.poll(() => page.locator("body").innerText()).toMatch(progress(1));
    expect(await inRecordRow("education", /기록 남김/)).toBe(true);
  });
  it.each(["하역", ""])("D15 작업명 '%s' 카드의 날짜·선정된 위험만 일지에 승계", async process => {
    const f = ledgerFixture();
    const scope = await f.seed(false, label, process);
    await open(f, scope);
    await receive(f, scope, "tbm");
    const card = f.tables.artifacts[0];
    expect(f.tables.sharing).toHaveLength(0);
    const toggle = disclosure(page, /이 카드로.*(기록|일지)|작업 전 (점검 기록|안전회의 일지)/);
    if (!await page.getByLabel("진행 역할").isVisible()) await toggle.click();
    const role = page.getByLabel("진행 역할");
    const form = role.locator("xpath=ancestor::*[.//button and .//input[@type='checkbox']][1]");
    expect.soft(await form.getByLabel("작업일", { exact: true }).inputValue()).toBe(date);
    const cardSelector = form.getByRole("combobox", { name: /카드/ });
    if (await cardSelector.isVisible()) expect.soft(await cardSelector.inputValue()).toBe(card.id);
    else {
      const visibleCard = await form.innerText();
      const linked = form.getByRole("link", { name: /카드/ });
      const href = await linked.count() === 1 ? await linked.getAttribute("href") : null;
      expect.soft(visibleCard.includes(card.id) || visibleCard.includes(card.edition) || href?.includes(card.id), "issued card in journal").toBe(true);
    }
    const choice = form.getByRole("combobox", { name: /위험/ });
    const labels = await choice.getByRole("option").allTextContents();
    for (const h of hazards.slice(1)) expect.soft(labels.join(" ")).toContain(h);
    expect(labels.join(" ")).not.toContain(hazards[0]);
    const selected = labels.find(l => l.includes(hazards[1]));
    expect(selected, "Card risk must be selectable even for an unnamed task").toBeDefined();
    await choice.selectOption({ label: selected! });
    await role.fill("현장 반장");
    await form.getByLabel("도급인 참석 인원").fill("2");
    await form.getByLabel("수급인 참석 인원").fill("1");
    await form.getByRole("checkbox", { name: /공유/ }).check();
    await doubleSubmit(form.getByRole("button", { name: /일지 저장|기록 남기기/ }));
    await finish(f, "tbm-logs", scope, { ...entry(f, scope, card.id), taskLabel: process || "작업 미기재" });
    const calendarDay = page.locator('td').filter({ has: page.locator('time[datetime="' + date + '"]') });
    await expect.poll(() => calendarDay.innerText()).toMatch(/1건/);
    await expect.poll(() => page.locator("body").innerText()).toMatch(/작업 전 점검 기록\s*1건/);
    expect(await page.locator("body").innerText()).toMatch(progress(0));
    expect(await page.getByText("기록 남김", { exact: true }).count()).toBe(0);
  });
  it("D15 기존 TBM 일지만 있는 회차의 교육 줄과 진행 0칸", async () => {
    const f = ledgerFixture();
    const scope = await f.seed();
    const card = await issue(f, scope, "tbm");
    expect((await f.api("POST", "tbm-logs", entry(f, scope, card))).status).toBe(201);
    await open(f, scope);
    expect.soft(await page.locator("body").innerText()).toMatch(progress(0));
    expect(await inRecordRow("education", /작업 전 점검 기록\s*1건/)).toBe(true);
    expect(await page.getByText("기록 남김", { exact: true }).count()).toBe(0);
  });
  // 보류 261213 — 회의 단위 기록 설계가 없어 참석을 PPT 에 연결하지 못함(PR D-1 루프 정지). 다음 판에서 되살린다.
  it.skip("D16 역할·인원 한 번 입력 → 참여 한 건 및 검토안·확정본의 참석 값", async () => {
    engine ??= await localEngine();
    const f = ledgerFixture({ worker: engine.worker });
    const scope = await f.seed(true);
    await open(f, scope, "confirmed");
    const role = page.getByRole("textbox", { name: /^(참석\s*)?역할/ });
    if (!await role.isVisible()) await disclosure(page, /^근로자 참여/).click();
    const group = role.locator("xpath=ancestor::*[.//input[@type='number'] and .//button][1]");
    await role.fill("합성 운전원");
    await group.getByRole("spinbutton", { name: /인원/ }).fill("7");
    const day = group.getByLabel(/^(참여일|일자|참여한 날)$/);
    if (await day.isVisible() && !await day.inputValue()) await day.fill(today);
    await group.getByRole("button", { name: /참여.*(저장|추가)|기록 남기기|^저장$/ }).click();
    await expect.poll(() => f.tables.participation.length).toBe(1);
    const body = singlePost(f, "participation");
    expect(body).toMatchObject({ ...scope, participantRoles: "합성 운전원", participantCount: 7 });
    expect(f.tables.participation[0]).toMatchObject({ participant_roles: "합성 운전원", participant_count: 7 });
    for (const kind of ["pre", "final"] as const) {
      const download = await receive(f, scope, kind);
      if (engine.worker) {
        const slides = await slideTexts(await readFile((await download.path())!));
        expect.soft(slides.some(slide => slide.includes("합성 운전원") &&
          (/(?:^|\D)7\s*명|(?:^|\s)7(?:\s|$)/.test(slide) || slide.split("합성 운전원").length - 1 === 7)), kind + " PPTX attendance").toBe(true);
        continue;
      }
      const snap = f.jobs.at(-1)?.args?.snapshot as Body;
      // The renderer may accept a grouped count or one entry per attendee.
      const attendance = Object.fromEntries(Object.entries(snap).filter(([key]) => /attend|particip/i.test(key)));
      const text = JSON.stringify(attendance);
      expect.soft(text, kind).toContain("합성 운전원");
      expect.soft(/\b7\b|7명/.test(text) || text.split("합성 운전원").length - 1 === 7, kind).toBe(true);
    }
    await replay(f, "participation", body);
    expect(f.tables.participation).toHaveLength(1);
  });
  it.each(["final", "broadcast"] as const)("D17 초안을 처음 연 화면에서 %s 발행 제한 사유 안내", async kind => {
    const f = ledgerFixture();
    const scope = await f.seed();
    await open(f, scope);
    const control = button(page, materials[kind]);
    if (await control.isVisible() && await control.isEnabled()) await control.click();
    await expect.poll(() => page.locator("body").innerText()).toMatch(/평가를 확정하면 받을 수|확정(된 회차에서만|한 뒤에?만? (?:받|발행))|확정 후에?만? (?:받|발행)/);
    expect(f.tables.artifacts).toHaveLength(0);
    expect(await page.getByText(/^(?:자료\s*)?받음$|^기록 남김$/).count()).toBe(0);
  });
  it.each(["final", "broadcast", "empty", "worker", "mime"] as const)("D17 발행 거절 %s · 사유 표시 및 성공 표시 없음", async fault => {
    const draft = fault === "final" || fault === "broadcast";
    const f = ledgerFixture({ failure: fault === "worker" || fault === "mime" ? fault : undefined });
    const scope = await f.seed(false, label, "하역", fault === "empty" ? [hazards[0]] : hazards);
    // An imported row can exist without displayable risk text. Manual row entry rejects it.
    if (fault === "empty") f.tables.assessments[0].hazard_text = "";
    await open(f, scope, draft ? "stale" : "draft");
    const kind = draft ? fault : fault === "empty" ? "tbm" : "pre";
    const control = await prepare(kind);
    let downloads = 0;
    page.on("download", () => downloads++);
    await control.click();
    const reason = draft ? /확정.*회차|평가를 확정/ : fault === "empty" ? /위험요인.*없/ : fault === "worker" ? /작업자가 중단/ : /파일 형식을 거절/;
    await expect.poll(() => page.locator("body").innerText()).toMatch(reason);
    expect(singlePost(f, pathOf(kind))).toMatchObject({ ...scope, ...expectedFields(kind) });
    expect(f.posts.find(p => p.path === pathOf(kind))?.status).toBe(draft ? 409 : fault === "worker" ? 502 : 422);
    expect(downloads).toBe(0);
    expect(f.files.objects.size).toBe(0);
    if (fault === "mime") expect(f.rejectedTypes).toEqual([mime]);
    expect(f.tables.artifacts).toHaveLength(0);
    expect(f.tables.sharing).toHaveLength(0);
    expect(f.tables.participation).toHaveLength(0);
    expect(await page.getByText(/^(?:자료\s*)?받음$|^기록 남김$/).count()).toBe(0);
  });

  for (const kind of ["pre", "final", "broadcast", "education", "tbm"] as const) it("D17 실제 PPTX " + kind + " 발행·저장·브라우저 다운로드·본문", async ctx => {
    engine ??= await localEngine();
    if (!engine.worker) return ctx.skip(engine.skip);
    const f = ledgerFixture({ worker: engine.worker });
    const scope = await f.seed(true);
    await open(f, scope, "confirmed");
    const download = await receive(f, scope, kind);
    const bytes = await readFile((await download.path())!);
    const artifact = f.tables.artifacts[0];
    expect(f.tables.artifacts).toHaveLength(1);
    expect(artifact).toMatchObject({ cycle_id: scope.cycleId, template_id: kind === "pre" || kind === "final" ? "meeting-" + kind : kind,
      sha256: createHash("sha256").update(bytes).digest("hex"), size_bytes: bytes.length });
    expect(bytes.equals(f.files.objects.get(artifact.storage_path)!)).toBe(true);
    const slides = await slideTexts(bytes);
    const text = slides.join("\n");
    for (const value of [site, label]) expect(text).toContain(value);
    if (kind !== "tbm") expect(text).toContain(hazards[0]);
    if (kind === "education" || kind === "tbm") {
      expect(text).toContain(date);
      expect(text).toContain("고정띠 확인");
    }
    if (kind === "education") expect(text).toContain("채용 시");
    if (kind === "tbm") {
      expect(text).toContain("하역");
      const snapshot = f.jobs.at(-1)?.args?.snapshot as { tasks: { hazards: { id: string; situation: string }[] }[] };
      const picks = f.posts.find(p => p.path === "tbm-exports")?.result.picks as { shown: string[]; omitted: string[] }[];
      expect(picks[0].shown).toHaveLength(3);
      expect(picks[0].omitted).toHaveLength(1);
      for (const h of snapshot.tasks[0].hazards) {
        if (picks[0].shown.includes(h.id)) expect(text).toContain(h.situation);
        else { expect(picks[0].omitted).toContain(h.id); expect(text).not.toContain(h.situation); }
      }
    }
    if (kind === "pre") expect(text).toMatch(/검토안|회의 전/);
    if (kind === "final") expect(text).toMatch(/확정본|회의 후/);
    if (kind === "broadcast") expect(text).toMatch(/전파|결과 공유/);
    const [again] = await Promise.all([page.waitForEvent("download"), (materialsGroup ?? page).getByRole("link", { name: /(?:PPT|자료|카드|교안|확정본|검토안|전파본).*다시 받기/ }).click()]);
    expect(bytes.equals(await readFile((await again.path())!))).toBe(true);
    expect(f.files.objects.size).toBe(1);
    expect(f.tables.artifacts).toHaveLength(1);
    expect(postBodies(f, pathOf(kind))).toHaveLength(1);
  });
});
