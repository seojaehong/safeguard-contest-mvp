import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import type { Page } from "playwright";
import {
  browserTests, button, confirm, cover, day, disclosure, draft, evaluation,
  field, openCycle, restaurant, site, title, words, workbook,
} from "./helpers/delta11";

const browser = browserTests();
const change = /^cycles\//u;
const count = (page: Page) => field(page, "함께 본 직원 수");
const date = (page: Page) => field(page, "평가한 날");
const person = (page: Page) => field(page, "평가한 사람");
const reason = (page: Page) => field(page, /남은 것을 채우지 못한 이유/u);
const detailed = (page: Page) => disclosure(page, "근로자 참여 기록하기");
const status = (page: Page) => page.getByRole("status");
const participationMessage = /참여 기록까지 저장했어요/u;
const accept = "이대로 확정하고 받기";

async function ready(full = true) {
  const f = await browser();
  const id = await f.make(full ? { ...restaurant, jobs: ["T07285"] } :
    { ...restaurant, customOnly: true, customJob: "QA 아직 대책 없는 일" });
  await openCycle(f.p, id, "받기");
  return { ...f, id };
}
async function enterParticipation(page: Page) {
  await disclosure(page, "참여·공유·교육 기록과 보존 항목").click();
  await detailed(page).click();
}

it.each([draft, confirm])("§3 결함 · null 평가일·평가자는 빈칸이며 %s에서 고친 칸만 보낸다", async action => {
  const f = await ready();
  await f.record(f.id, { conductedFrom: "", personInCharge: "" });
  const stored = f.db.tables.cycles.find(c => c.id === f.id)!;
  // Historical records can have null for both columns.
  Object.assign(stored, { conducted_from: null, person_in_charge: null });
  await openCycle(f.p, f.id, "받기");
  await evaluation(f.p);
  expect.soft(await date(f.p).inputValue()).toBe("");
  expect.soft(await person(f.p).inputValue()).toBe("");
  const other = await f.tab();
  await openCycle(other, f.id, "받기");
  await evaluation(other);
  await person(other).fill("QA 다른 탭의 평가자");
  await button(other, "저장").click();
  await expect.poll(() => f.calls(change, "PATCH", other).at(-1)?.status).toBe(200);
  await date(f.p).fill("2026-12-20");
  if (action === draft) {
    const [file] = await Promise.all([f.p.waitForEvent("download"), button(f.p, draft).press("Enter")]);
    const xlsx = await workbook(await readFile(await file.path()));
    expect.soft(cover(xlsx, "평가 담당자").text).toBe("QA 다른 탭의 평가자");
  } else {
    // The confirmation path is exercised on a cycle with a real participation record.
    await count(f.p).fill("2");
    await button(f.p, action).click();
    await reason(f.p).fill("QA 평가자는 다른 탭에서 기록함");
    await button(f.p, accept).click();
    await words(f.p, "다른 창에서 평가한 날이나 사람이 바뀌었어요. 확인하고 다시 눌러 주세요.").waitFor();
    expect(f.calls("confirm")).toEqual([]);
    const downloaded = f.p.waitForEvent("download", { timeout: 6000 });
    await button(f.p, action).click();
    await button(f.p, accept).or(button(f.p, "엑셀 받기")).first().waitFor();
    if (await button(f.p, accept).isVisible()) {
      await reason(f.p).fill("QA 평가자는 다른 탭에서 기록함");
      await button(f.p, accept).click();
    }
    await downloaded;
  }
  const write = f.calls(change, "PATCH").at(-1)?.body;
  expect.soft(write).toMatchObject({ conductedFrom: "2026-12-20" });
  expect.soft(write).not.toHaveProperty("personInCharge");
  expect.soft(write).not.toHaveProperty("conductedTo");
  expect(f.db.tables.cycles.find(c => c.id === f.id)).toMatchObject({
    conducted_from: "2026-12-20", person_in_charge: "QA 다른 탭의 평가자",
  });
});

it("§4 결함 · 참여 상세 칸과 확정 사유 각각 사업장 전환을 잠근다", async () => {
  const f = await ready(false);
  await enterParticipation(f.p);
  const roles = field(f.p, "참석 역할");
  expect(await site(f.p).isEnabled()).toBe(true);
  await roles.fill("QA 미저장 현장 역할");
  expect.soft(await site(f.p).isDisabled(), "참석 역할").toBe(true);
  await roles.fill("");
  expect.soft(await site(f.p).isEnabled()).toBe(true);
  await button(f.p, confirm).click();
  const generated = await reason(f.p).inputValue();
  await reason(f.p).fill("QA 직접 입력한 사유");
  expect.soft(await site(f.p).isDisabled(), "확정 사유").toBe(true);
  await reason(f.p).fill(generated);
  expect(await site(f.p).isEnabled()).toBe(true);
});

it.each(["함께 본 직원 수", "평가한 사람"])(
  "§6 결함 · %s 변경 뒤에도 직접 쓴 사유가 화면과 확정 요청에 남는다",
  async label => {
    const f = await ready(false);
    await button(f.p, confirm).click();
    const generated = await reason(f.p).inputValue();
    const custom = "QA 직접 쓴 확정 사유: 보호 장치를 다음 점검 때 검증해요.";
    expect(generated).not.toBe(custom);
    await reason(f.p).fill(custom);
    if (label === "평가한 사람") await evaluation(f.p);
    await field(f.p, label).fill(label === "평가한 사람" ? "QA 새 평가자" : "2");
    if (!(await reason(f.p).isVisible())) await button(f.p, confirm).click();
    expect.soft(await reason(f.p).inputValue()).toBe(custom);
    await button(f.p, accept).click();
    await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
    expect(f.calls("confirm").at(-1)?.body.overrideReason).toBe(custom);
  },
);

it("§6 정상 · 자동으로 채운 사유는 참여 인원을 입력하면 남은 미완료 내용에 맞춰 갱신된다", async () => {
  const f = await ready(false);
  await button(f.p, confirm).click();
  const before = await reason(f.p).inputValue();
  expect(before).toMatch(/참여/u);
  await count(f.p).fill("2");
  if (!(await reason(f.p).isVisible())) await button(f.p, confirm).click();
  const updated = await reason(f.p).inputValue();
  expect(updated).not.toBe(before);
  expect(updated).not.toMatch(/참여/u);
  await button(f.p, accept).click();
  await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
  expect(f.calls("confirm").at(-1)?.body.overrideReason).toBe(updated);
});

it("§9 결함 · 지연된 참여 저장 중에는 역할·인원·날짜·방법을 잠근다", async () => {
  const f = await ready();
  await enterParticipation(f.p);
  const roles = field(f.p, "참석 역할");
  const participants = field(f.p, "참석 인원");
  await roles.fill("QA 매장");
  await participants.fill("2");
  const inFlight = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.options.fault = async call => {
    if (call.action !== "participation" || call.method !== "POST") return;
    inFlight.resolve();
    await release.promise;
  };
  try {
    await button(f.p, "참여 기록 추가").click();
    await inFlight.promise;
    for (const label of ["참석 역할", "참석 인원", "참여한 날", "방법", "참여 단계"]) {
      expect.soft(await f.p.getByLabel(new RegExp("^" + label)).filter({ visible: true }).isEditable(), label).toBe(false);
    }
  } finally {
    release.resolve();
  }
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  await expect.poll(() => roles.isEnabled()).toBe(true);
  expect(await roles.inputValue()).toBe("QA 매장");
  expect(await participants.inputValue()).toBe("");
  expect(f.db.tables.participation).toMatchObject([{ participant_roles: "QA 매장", participant_count: 2 }]);
});

it("§9 정상 · 저장 후 다음 단계에서 최신 역할과 인원으로 별도 기록을 남긴다", async () => {
  const f = await ready();
  await enterParticipation(f.p);
  const stage = f.p.getByLabel(/^참여 단계/u).filter({ visible: true });
  const initial = await stage.inputValue();
  for (const [i, role] of ["QA 매장", "QA 주방"].entries()) {
    await field(f.p, "참석 역할").fill(role);
    await field(f.p, "참석 인원").fill(String(i + 2));
    await button(f.p, "참여 기록 추가").click();
    await expect.poll(() => f.calls("participation").length).toBe(i + 1);
    await expect.poll(() => field(f.p, "참석 인원").inputValue()).toBe("");
    if (i === 0) expect(await stage.inputValue()).not.toBe(initial);
  }
  expect(f.db.tables.participation).toMatchObject([
    { participant_roles: "QA 매장", participant_count: 2 },
    { participant_roles: "QA 주방", participant_count: 3 },
  ]);
});

it("§10 결함 · 다른 탭에서 마지막 참여를 지우면 확정 전에 다시 읽고 저장했다고 말하지 않는다", async () => {
  const f = await ready();
  await f.post("participation", { cycleId: f.id, stage: "hazard_identification",
    method: "site_walkthrough", heldAt: day, participantCount: 2, participantRoles: "QA 지울 참여" });
  const other = await f.tab();
  await openCycle(f.p, f.id, "받기");
  await openCycle(other, f.id, "받기");
  await words(f.p, /직원과 함께 본 기록을 저장했어요/u).waitFor();
  await enterParticipation(other);
  const panel = other.getByRole("article").filter({ has: title(other, "근로자 참여") });
  await panel.getByRole("button", { name: "지우기", exact: true }).click();
  await panel.getByRole("button", { name: "지우기 확인", exact: true }).click();
  await expect.poll(() => f.calls(/^participation\//u, "DELETE", other).at(-1)?.status).toBe(200);
  const offset = f.traffic.length;
  await button(f.p, confirm).click();
  await expect.poll(async () => (await reason(f.p).isVisible()) || f.calls("confirm").length > 0).toBe(true);
  const attempt = f.traffic.slice(offset).filter(call => call.tab === f.p);
  const read = attempt.findIndex(call => call.method === "GET" && call.action === "records");
  const write = attempt.findIndex(call => call.method === "POST" && call.action === "confirm");
  expect.soft(read).toBeGreaterThanOrEqual(0);
  if (write >= 0) expect.soft(read).toBeLessThan(write);
  if (write >= 0) await status(f.p).filter({ hasText: /기록|확정/u }).first().waitFor();
  expect.soft(await words(f.p, participationMessage).count()).toBe(0);
  expect(f.calls("participation")).toHaveLength(0);
  expect(f.db.tables.participation).toHaveLength(0);
});

it("§10 정상 · 이번 확정에서 참여를 저장한 뒤 확정만 실패하면 그 저장을 안내한다", async () => {
  const f = await ready();
  f.failOnce("confirm");
  await count(f.p).fill("2");
  await button(f.p, confirm).click();
  await words(f.p, participationMessage).waitFor();
  expect(f.calls("participation").map(call => call.status)).toEqual([201]);
  expect(f.calls("confirm").map(call => call.status)).toEqual([503]);
  expect(f.db.tables.participation).toMatchObject([{ participant_count: 2 }]);
  const [file] = await Promise.all([f.p.waitForEvent("download"), button(f.p, confirm).click()]);
  expect(await file.failure()).toBeNull();
  expect(f.calls("participation")).toHaveLength(1);
  expect(f.db.tables.cycles.find(cycle => cycle.id === f.id)?.status).toBe("confirmed");
});
