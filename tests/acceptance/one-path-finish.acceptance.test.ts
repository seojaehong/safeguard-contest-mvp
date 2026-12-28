import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { button, decide, disclosure, due, field, finish, owner, receive, risk, sheet, steps,
  text, today, workspace } from "./one-path-fixture";

const count = (p: Page) => field(p, /함께 본 직원 수/);
const confirm = "확정하고 엑셀 받기";
const draft = "초안 엑셀 받기";
const record = (p: Page) => field(p, /평가한 사람$/);
const date = (p: Page) => field(p, /평가한 날$/);
const reasonField = (p: Page) => p.getByRole("status").getByRole("textbox", { name: /이유|사유/ });

async function change(p: Page, which: "참여" | "평가") {
  // delta_11 §19③: these controls expose their targets as accessible names.
  await button(p, which === "참여" ? "참여 방법 바꾸기" : "평가 기록 바꾸기").click();
}

describe("받기", { timeout: 30_000 }, () => {
  const setup = workspace();

  it("E01 한식 음식점은 만들기 뒤 직원 수만 입력해 확정하고 파일을 받는다", async () => {
    const { p, proposal, calls, log, patches } = await setup([], true);
    await proposal();
    await button(p, "평가표 만들기").click();
    await decide(p);
    expect(calls("first-time").map(call => call.body)).toEqual([expect.objectContaining({
      answers: expect.objectContaining({ business: "91002", typeId: "korean",
        jobs: ["T07285", "T07286", "T07287", "T07288", "T07289", "T07290"] }),
      defaults: { owner, due, conductedFrom: today, personInCharge: owner },
    })]);
    expect(await text(p)).toMatch(/위험 [1-9]\d*개를 다 채워 두었어요/);
    expect(await text(p)).toMatch(/맡을 사람 김점장\s*·\s*기한 1월 6일/);
    expect(patches()).toEqual([]);
    await button(p, "확인하고 받기").click();
    await finish(p);
    await steps(p, "받기");
    expect(await text(p)).toMatch(/직원과 함께 봤나요\?[\s\S]*확정하고 엑셀 받기/);
    expect(await text(p)).not.toContain("현장을 함께 둘러봤어요");
    expect(await count(p).inputValue()).toBe("");
    expect(await field(p, /참여한 날|참석 인원|평가한 사람/).count()).toBe(0);
    // delta_11 §10: confirmation fields are visible and need no extra input in the default path.
    const signer = field(p, /확정한 사람$/);
    const completed = field(p, /개선대책 수립 완료일/);
    expect(await signer.isVisible()).toBe(true);
    expect(await completed.isVisible()).toBe(true);
    expect(await signer.inputValue()).toBe(owner);
    const completion = await completed.inputValue();
    expect(completion).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(await text(p)).not.toMatch(/추천값 그대로인 위험|근로자대표 참여 요구|확정 전 기록/);
    expect(await button(p, draft).isEnabled()).toBe(true);
    // delta_13 §6: the receive action follows the confirmation fields in the page flow.
    const actionPosition = await button(p, draft).evaluate(element => {
      const positions: string[] = [];
      for (let item: Element | null = element; item; item = item.parentElement) positions.push(getComputedStyle(item).position);
      return positions;
    });
    expect.soft(actionPosition.filter(position => position === "fixed" || position === "sticky")).toEqual([]);
    await count(p).fill("3");
    expect(await text(p)).toMatch(/12월 23일\s*·\s*현장을 함께 둘러봤어요\s*바꾸기/);
    expect(calls("participation")).toHaveLength(0);
    await receive(p, confirm);
    expect(log.filter(c => ["participation", "confirm", "standard-exports"].includes(c.path)).map(c => c.path))
      .toEqual(["participation", "confirm", "standard-exports"]);
    // delta_13 §1: participation saved by confirmation is draft-only.
    expect(calls("participation")[0].body).toMatchObject({ heldAt: today, method: "site_walkthrough", participantCount: 3, draftOnly: true });
    expect(calls("confirm")[0].body).toMatchObject({ confirmedByName: owner, measuresCompletedOn: completion });
    expect(calls("confirm")[0].body.overrideReason).toBeUndefined();
    expect(calls(/^cycles\//, "PATCH")).toHaveLength(0);
    await p.getByText(/평가를 확정했어요/).first().waitFor();
    await button(p, "엑셀 받기").waitFor();
  });

  it.each([
    ["participation", "아직 저장하지 못했어요. 다시 눌러 주세요."],
    ["confirm", "참여 기록까지 저장했어요. 다시 누르면 확정부터 이어서 해요."],
    ["standard-exports", "평가는 확정했어요. 엑셀만 다시 받으면 돼요."],
  ] as const)("E02 %s 실패 뒤 진행 단계를 알리고 남은 요청만 이어간다", async (path, notice) => {
    const s = sheet("retry");
    // delta_12 §3: this retry scenario uses a cycle with the defaults already saved.
    s.cycle.conducted_from = today;
    s.cycle.person_in_charge = owner;
    const { p, open, calls, fail, log } = await setup([s]);
    fail(path, 503);
    await open("retry");
    await finish(p);
    await count(p).fill("4");
    await button(p, confirm).click();
    await expect.poll(() => calls(path)[0]?.status).toBe(503);
    await p.getByText(notice, { exact: true }).waitFor();
    const sequence = ["participation", "confirm", "standard-exports"];
    expect(calls("cycles/retry", "PATCH")).toEqual([]);
    const writes = () => log.filter(c => sequence.includes(c.path) && c.method !== "GET");
    expect(writes().map(c => c.path)).toEqual(sequence.slice(0, sequence.indexOf(path) + 1));
    expect(writes()[0].body).toMatchObject({ heldAt: today, participantCount: 4 });
    expect.soft(await p.getByRole("status").filter({ hasText: notice }).count()).toBe(1);
    if (path === "standard-exports") expect(await text(p)).toMatch(/확정했|확정 완료|확정됐/);
    if (path === "confirm") expect(await text(p)).toMatch(/참여.*저장|기록.*저장|저장.*참여/);
    await receive(p, path === "standard-exports" ? "엑셀 받기" : confirm);
    expect(writes().filter(w => Number(w.status) < 300).map(c => c.path)).toEqual(sequence);
    expect(writes().map(w => w.path)).toEqual(sequence.flatMap(v => v === path ? [v, v] : [v]));
    expect(s.participation).toMatchObject([{ participant_count: 4, held_at: today }]);
    expect(s.cycle.status).toBe("confirmed");
    await open("retry");
    await button(p, "엑셀 받기").waitFor();
    expect(calls("confirm").filter(c => c.status === 200)).toHaveLength(1);
  });

  it("E03 delta_12 §3 · 빈 평가 기록은 그대로, 저장 실패 때 입력을 남기며 초안 발행을 멈춘다", async () => {
    const s = sheet("fallback");
    s.cycle.conducted_from = "";
    s.cycle.person_in_charge = null; // delta_12 §3: both unset fields open blank.
    const { p, open, fail, calls } = await setup([s]);
    await p.clock.setSystemTime(new Date("2027-01-03T12:00:00Z"));
    await open("fallback");
    await finish(p);
    await change(p, "평가");
    expect(await date(p).inputValue()).toBe("");
    expect(await record(p).inputValue()).toBe("");
    expect(await text(p)).not.toContain("평가표를 만든 날과 회원 이름을 넣어 두었어요.");
    expect(await text(p)).toContain("대신 작성할 때는 확정한 분의 이름을 적어 주세요.");
    expect(calls("cycles/fallback", "PATCH")).toEqual([]);
    await date(p).fill("2026-12-25");
    await record(p).fill("오대리");
    fail("cycles/fallback", 422);
    await button(p, draft).click();
    await p.getByText(/합성 오류|저장하지 못|저장 실패/).first().waitFor();
    expect(calls("standard-exports")).toEqual([]);
    expect(await record(p).inputValue()).toBe("오대리");
    expect(await date(p).inputValue()).toBe("2026-12-25");
    await receive(p, draft);
    expect(calls("cycles/fallback", "PATCH").map(x => x.status)).toEqual([422, 200]);
    for (const write of calls("cycles/fallback", "PATCH")) {
      expect(write.body).toMatchObject({ personInCharge: "오대리", conductedFrom: "2026-12-25" });
      expect(write.body).not.toHaveProperty("conductedTo");
    }
    expect(calls("standard-exports")).toHaveLength(1);
    expect(calls("confirm")).toEqual([]);
    expect(calls("participation")).toEqual([]);
    await open("fallback");
    await finish(p);
    await change(p, "평가");
    expect(await date(p).inputValue()).toBe("2026-12-25");
    expect(await record(p).inputValue()).toBe("오대리");
    expect(await text(p)).not.toContain("평가표를 만든 날과 회원 이름을 넣어 두었어요.");
    await record(p).fill("");
    await button(p, "저장").click();
    await expect.poll(() => s.cycle.person_in_charge).toBe("");
    await open("fallback");
    await finish(p);
    await change(p, "평가");
    expect(await record(p).inputValue()).toBe("");
    expect(await date(p).inputValue()).toBe("2026-12-25");
    const savedWrites = calls("cycles/fallback", "PATCH").length;
    await receive(p, draft);
    expect(calls("cycles/fallback", "PATCH")).toHaveLength(savedWrites);
    expect(s.cycle.person_in_charge).toBe("");
  });

  it("E04 평가자와 확정자, 완료일, 함께 본 날짜와 방법을 바꿔 요청에 담는다", async () => {
    const { p, open, calls } = await setup([sheet("change")]);
    await open("change");
    await finish(p);
    const signer = field(p, /확정한 사람$/);
    const completion = field(p, /개선대책 수립 완료일/);
    expect(await signer.isVisible()).toBe(true);
    expect(await completion.isVisible()).toBe(true);
    await change(p, "평가");
    await record(p).fill("강팀장");
    await signer.fill("이대표");
    await completion.fill("2026-12-22");
    expect(await text(p)).not.toContain("현장을 함께 둘러봤어요");
    await count(p).fill("2");
    await change(p, "참여");
    await field(p, /참여한 날|함께 살핀 날|함께 본 날/).fill("2026-12-21");
    await field(p, /방법$/).selectOption("interview");
    await receive(p, confirm);
    expect(calls("cycles/change", "PATCH").map(({ body }) => body)).toEqual([
      expect.objectContaining({ personInCharge: "강팀장" }),
    ]);
    expect(calls("cycles/change", "PATCH")[0].body).not.toHaveProperty("conductedFrom");
    expect(calls("confirm").map(({ body }) => body)).toEqual([
      expect.objectContaining({ confirmedByName: "이대표", measuresCompletedOn: "2026-12-22" }),
    ]);
    expect(calls("participation").map(({ body }) => body)).toEqual([
      expect.objectContaining({ participantCount: 2, heldAt: "2026-12-21", method: "interview" }),
    ]);
  });

  it("E05 인원이 비면 사실을 지어내지 않고 사유를 한 번 묻고 수정값으로 확정", async () => {
    const { p, open, calls } = await setup([sheet("reason")]);
    await open("reason");
    await finish(p);
    expect(await count(p).inputValue()).toBe("");
    await button(p, confirm).click();
    await button(p, "먼저 적기").waitFor();
    expect(calls("participation")).toEqual([]);
    expect(calls("confirm")).toEqual([]);
    const reason = reasonField(p);
    expect(await reason.inputValue()).toContain("근로자 참여 기록은 나중에 적을 예정");
    await reason.fill("다음 안전회의에서 참여를 기록할 예정");
    await receive(p, "이대로 확정하고 받기");
    expect(calls("confirm").map(w => w.body.overrideReason)).toEqual(["다음 안전회의에서 참여를 기록할 예정"]);
    expect(calls("participation")).toEqual([]);
  });

  it("E11 직원 수 0명은 빈칸과 같이 다루고 참여 기록을 보내지 않는다", async () => {
    const s = sheet("zero-count");
    const { p, open, calls } = await setup([s]);
    await open("zero-count");
    await finish(p);
    await count(p).fill("0");
    await button(p, confirm).click();
    expect(calls("participation")).toEqual([]);
    expect(calls("confirm")).toEqual([]);
    await p.getByRole("status").filter({ hasText: /함께 본 직원 수가 비어 있어요/ }).waitFor();
    const reason = "근로자 참여 기록은 나중에 적을 예정";
    expect(await reasonField(p).inputValue()).toBe(reason);
    await receive(p, "이대로 확정하고 받기");
    expect(calls("confirm").map(w => w.body.overrideReason)).toEqual([reason]);
    expect(calls("participation")).toEqual([]);
    expect(s.participation).toEqual([]);
  });

  it("E06 차단 설정은 인원 없이 확정할 수 없고 초안은 받을 수 있다", async () => {
    const { p, open, calls, state } = await setup([sheet("block")]);
    state.policy = "block";
    await open("block");
    await finish(p);
    const go = button(p, confirm);
    if (await go.isVisible() && await go.isEnabled()) await go.click();
    await button(p, "먼저 적기").waitFor();
    expect(await button(p, "이대로 확정하고 받기").count()).toBe(0);
    await receive(p, draft);
    expect(calls("confirm")).toEqual([]);
    expect(calls("participation")).toEqual([]);
  });

  it("E07 모르는 회원 이름은 빈칸이고 평가 기록만 따로 저장할 수 있다", async () => {
    const s = sheet("blank");
    s.cycle.person_in_charge = null;
    const { p, state, calls, open } = await setup([s]);
    state.name = "";
    await open("blank");
    await finish(p);
    if (!(await record(p).isVisible())) await change(p, "평가");
    expect(await record(p).inputValue()).toBe("");
    await record(p).fill("한반장");
    await button(p, /^(평가 기록 )?저장$/).click();
    await expect.poll(() => calls("cycles/blank", "PATCH")[0]?.status).toBe(200);
    expect(s.cycle.person_in_charge).toBe("한반장");
    expect(calls("confirm")).toHaveLength(0);
  });

  it.each([
    ["기한 적기", /기한$/, "due"],
    ["맡을 사람 적기", /맡을 사람$/, "owner"],
    ["대책 적기", /대책$/, "controlMeasure"],
    ["위험성 정하기", /위험성$/, "riskLevel"],
  ] as const)("E08 남은 것의 %s로 첫 누락 칸에 초점을 보낸다", async (label, match, key) => {
    const rows = [risk(1), risk(2), risk(3)];
    for (const r of rows.slice(1)) {
      if (key === "riskLevel") r.scale.riskLevel = "";
      else r.fields[key] = "";
    }
    rows[2].fields.hazard += " 후순위";
    const { p, open } = await setup([sheet("links", rows)]);
    await open("links");
    await button(p, "확인하고 받기").click();
    await finish(p);
    if (!(await button(p, label).isVisible())) {
      const remaining = disclosure(p, /남은 것|덜 적은|남은 위험|먼저 적기/).first();
      if (!(await remaining.isVisible())) await button(p, confirm).click();
      await remaining.click();
    }
    if (key === "due") {
      const dueNotice = p.getByText(/기한(?:\s*칸)?이 비어 있는 위험이 2줄 있어요/)
        .filter({ has: button(p, label) });
      expect(await dueNotice.isVisible()).toBe(true);
    }
    await button(p, label).click();
    await decide(p);
    await expect.poll(() => field(p, match).evaluate(el => el === document.activeElement)).toBe(true);
    expect(await text(p)).toMatch(/조리대 화상 02[\s\S]*저장하고 다음 줄[\s\S]*조리대 화상 03/);
  });

  it("E09 미저장 기록이 있는 확정에서 선저장이 실패하면 참여와 확정도 멈춘다", async () => {
    const { p, open, fail, calls } = await setup([sheet("pre")]);
    await open("pre");
    await finish(p);
    await change(p, "평가");
    await record(p).fill("윤대리");
    await count(p).fill("2");
    fail("cycles/pre", 422);
    await button(p, confirm).click();
    await p.getByText(/합성 오류|저장하지 못|저장 실패/).first().waitFor();
    expect(await record(p).inputValue()).toBe("윤대리");
    expect(await count(p).inputValue()).toBe("2");
    expect(calls(/^(participation|confirm|standard-exports)$/)).toEqual([]);
    await receive(p, confirm);
    expect(calls("cycles/pre", "PATCH").map(c => c.status)).toEqual([422, 200]);
    expect(calls("participation")).toHaveLength(1);
    expect(calls("confirm")).toHaveLength(1);
  });

  it("E10 참여 연타에도 참여와 확정은 각 한 건, 날짜와 인원은 실제 입력대로", async () => {
    const { p, open, calls } = await setup([sheet("double")]);
    await open("double");
    await finish(p);
    expect(await field(p, /확정한 사람$/).isVisible()).toBe(true);
    await field(p, /확정한 사람$/).fill("연타 검증 서명자");
    await field(p, /개선대책 수립 완료일/).fill("2026-12-27");
    await count(p).fill("1");
    const [file] = await Promise.all([p.waitForEvent("download"), button(p, confirm).evaluate(el => {
      if (!(el instanceof HTMLButtonElement)) throw Error("Expected confirm button");
      el.click();
      el.click();
    })]);
    expect(await file.failure()).toBeNull();
    await button(p, "엑셀 받기").waitFor();
    expect(calls("participation").map(c => c.body.participantCount)).toEqual([1]);
    expect(calls("confirm").map(({ body }) => body)).toEqual([
      expect.objectContaining({ confirmedByName: "연타 검증 서명자", measuresCompletedOn: "2026-12-27" }),
    ]);
    expect(calls("standard-exports")).toHaveLength(1);
  });
});

