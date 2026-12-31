import { describe, expect, it } from "vitest";
import { button, card, decide, due, field, finish, nav, owner, risk, sheet, text, workspace } from "./one-path-fixture";

describe("한꺼번에 바꾸기", { timeout: 45_000 }, () => {
  const setup = workspace();
  const blank = (n: number) => {
    const row = risk(n);
    row.fields.owner = row.fields.due = "";
    return row;
  };
  const nextDue = "2027-01-18";
  const newName = "최팀장";
  async function batch(n: number) {
    const s = sheet("batch", Array.from({ length: n }, (_, i) => blank(i + 1)));
    const f = await setup([s]);
    await f.open("batch");
    await decide(f.p);
    await button(f.p, "한꺼번에 바꾸기").click();
    await field(f.p, /맡을 사람$/).fill(newName);
    await field(f.p, /기한$/).fill(nextDue);
    return { ...f, s, apply: button(f.p, n + "줄 바꾸기") };
  }

  it("M01 사람이 한 줄의 이름만 고쳐도 그 줄 기한까지 지키고 기본값 줄만 바꾼다", async () => {
    const { p, proposal, calls, patches } = await setup([], true);
    await proposal();
    await button(p, "평가표 만들기").click();
    await decide(p);
    const total = Number((await text(p)).match(/위험 (\d+)개를 다 채워/)?.[1]);
    expect(total).toBeGreaterThan(1);
    await button(p, "모두 펼치기").click();
    const first = p.getByRole("button").filter({ hasText: /위험성\s*[상중하]/ }).first();
    await first.click();
    expect(await field(p, /맡을 사람$/).inputValue()).toBe(owner);
    expect(await field(p, /기한$/).inputValue()).toBe(due);
    await field(p, /맡을 사람$/).fill("개별 담당");
    await button(p, "저장하고 다음 줄").click();
    await expect.poll(() => patches()[0]?.status).toBe(200);
    const manual = patches()[0].path;
    await expect.poll(() => first.innerText()).toContain("개별 담당");
    // 저장한 줄이 닫히고 다음 줄이 열린 뒤에 그 카드를 접는다. 먼저 누르면 저장한 줄이 다시 열린다.
    await expect.poll(() => first.getAttribute("aria-expanded")).toBe("false");
    await p.getByRole("button", { expanded: true }).filter({ hasText: /위험성\s*[상중하]/ }).click();
    const offset = patches().length;
    await button(p, "한꺼번에 바꾸기").click();
    const bulkFields = button(p, /^\d+줄 바꾸기$/).locator("..");
    const name = bulkFields.getByLabel("맡을 사람", { exact: true }), date = bulkFields.getByLabel("기한", { exact: true });
    // 지금 값은 윗줄에만 보이고 칸은 비어 있다(delta_21 28항).
    expect([await name.inputValue(), await date.inputValue()]).toEqual(["", ""]);
    await name.fill(newName);
    await date.fill(nextDue);
    await button(p, (total - 1) + "줄 바꾸기").click();
    const changes = () => patches().slice(offset);
    await expect.poll(() => changes().filter(c => c.status === 200).length, { timeout: 15_000 }).toBe(total - 1);
    expect(changes()).toHaveLength(total - 1);
    expect(new Set(changes().map(c => c.path)).size).toBe(total - 1);
    for (const c of changes()) {
      expect(c.path).not.toBe(manual);
      expect(c.body.fields).toStrictEqual({ owner: newName, due: nextDue });
      expect(c.body).not.toHaveProperty("scale");
      expect(c.body).not.toHaveProperty("acceptable");
    }
    await first.click();
    const editedRow = first.locator("..");
    expect(await editedRow.getByLabel("맡을 사람", { exact: true }).inputValue()).toBe("개별 담당");
    expect(await editedRow.getByLabel("기한", { exact: true }).inputValue()).toBe(due);
    await p.reload();
    await proposal();
    await button(p, "평가표 만들기").click();
    await button(p, "정기 평가").click();
    await button(p, "평가표 만들기").click();
    await decide(p);
    expect(calls("first-time")[1].body.defaults).toMatchObject({ owner: newName, personInCharge: newName });
  });

  it("M02 40줄 중 세 줄만 실패하면 그 세 줄만 재시도하고 나머지는 한 번만 쓴다", async () => {
    const { p, state, apply, calls, s, fail, patches } = await batch(40);
    const rejected = [3, 18, 40].map(n => "assessments/line-" + n);
    for (const path of rejected) fail(path, 422);
    state.latency = 310;
    const initial = calls("quality", "GET").length;
    await apply.evaluate(el => {
      if (!(el instanceof HTMLButtonElement)) throw Error("Expected button");
      el.click();
      el.click();
    });
    await p.getByText(/40줄 중 [1-9]\d*줄 저장했어요/).first().waitFor();
    const go = button(p, "확인하고 받기");
    expect(await go.isEnabled()).toBe(false);
    expect(await nav(p).getByRole("button", { name: /^받기/ }).isEnabled()).toBe(false);
    await p.getByText(/37줄을 저장했어요\.\s*3줄은 저장하지 못했어요/).first().waitFor({ timeout: 15_000 });
    expect(patches().map(c => c.path)).toEqual(s.rows.map(row => "assessments/" + row.id));
    expect(state.peak).toBeLessThanOrEqual(2);
    for (const [i, req] of patches().entries()) {
      expect(req.body.fields).toStrictEqual({ owner: newName, due: nextDue });
      for (const key of ["acceptable", "scale", "ops"]) expect(req.body).not.toHaveProperty(key);
      if (i > 0) expect(req.at - patches()[i - 1].at).toBeGreaterThanOrEqual(230);
    }
    expect(calls("quality", "GET").length - initial).toBe(1);
    await button(p, /저장하지 못한 3줄 다시/).click();
    await expect.poll(() => patches().filter(w => w.status === 200).length, { timeout: 6000 }).toBe(40);
    expect(patches().slice(40).map(r => r.path).sort()).toEqual(rejected.sort());
    for (const row of s.rows) {
      expect(row.fields).toMatchObject({ owner: newName, due: nextDue, controlMeasure: "가림판 설치" });
      expect(row.scale.riskLevel).toBe("중");
      expect(row.acceptable).toBe("unacceptable");
    }
    await expect.poll(() => text(p)).toContain("위험 40개를 다 채워 두었어요");
    await go.click();
    await finish(p);
    expect(await text(p)).not.toMatch(/기한이 비어|맡을 사람이 비어/);
  });

  it("M03 사람과 기한의 빈칸 합집합만 변경, 유지 예외와 별도 조치는 보존", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => blank(i + 1));
    rows[0].fields.owner = "기존 담당";
    rows[1].fields.due = "2027-01-20";
    rows[2].acceptable = "acceptable";
    rows[3].acceptable = "acceptable";
    rows[3].fields.controlMeasure = "현 수준 유지";
    const s = sheet("subset", rows);
    s.actions.push({ id: "act", assessment_id: rows[4].id, assessmentId: rows[4].id,
      measure: "가림판 설치", owner: "조치 담당", due_on: due, status: "planned", control_stage: null, allowedNext: [], events: [] });
    const { p, open, calls, patches } = await setup([s]);
    await open("subset");
    await button(p, "한꺼번에 바꾸기").click();
    const name = field(p, /맡을 사람$/), date = field(p, /기한$/);
    await date.fill("");
    await name.fill(newName);
    await button(p, "2줄 바꾸기").waitFor();
    await name.fill("");
    await date.fill(nextDue);
    await button(p, "2줄 바꾸기").waitFor();
    await name.fill(newName);
    await button(p, "3줄 바꾸기").click();
    await expect.poll(() => patches().filter(r => r.status === 200).length).toBe(3);
    expect(patches().map(c => [c.path, c.body.fields])).toStrictEqual([
      ["assessments/line-1", { due: nextDue }],
      ["assessments/line-2", { owner: newName }],
      ["assessments/line-3", { owner: newName, due: nextDue }],
    ]);
    expect(calls(/^actions/, "PATCH")).toEqual([]);
    expect(calls(/^actions/)).toEqual([]);
  });

  it("M04 멈추고 새로 열면 저장된 줄은 남고 빠진 줄만 대상으로 잡는다", async () => {
    const { p, apply, open, patches, state, s } = await batch(10);
    state.latency = 400;
    await apply.click();
    await expect.poll(() => patches().some(c => c.status === 200)).toBe(true);
    await button(p, "저장 멈추기").click();
    const started = patches().length;
    await expect.poll(() => state.active).toBe(0);
    expect(started).toBeLessThan(10);
    await open("batch");
    await decide(p);
    expect(patches()).toHaveLength(started);
    expect(s.rows.filter(x => x.fields.owner === newName)).toHaveLength(started);
    await button(p, "한꺼번에 바꾸기").click();
    await field(p, /맡을 사람$/).fill(newName);
    await field(p, /기한$/).fill(nextDue);
    await button(p, (10 - started) + "줄 바꾸기").click();
    await expect.poll(() => patches().filter(c => c.status === 200).length, { timeout: 9000 }).toBe(10);
    expect(new Set(patches().map(x => x.path)).size).toBe(10);
  });

  it("M05 429 뒤 대기 시간을 지키고 거듭되면 중단", async () => {
    const { p, fail, apply, patches } = await batch(6);
    fail("assessments/line-1", 429, 429);
    await apply.click();
    await expect.poll(() => patches().filter(x => x.status === 429).length, { timeout: 15_000 }).toBe(2);
    expect(patches()[1].at - patches()[0].at).toBeGreaterThanOrEqual(980);
    await expect.poll(() => button(p, "저장 멈추기").isVisible()).toBe(false);
    expect(patches()).toHaveLength(2);
  });

  it("M06 저장 뒤 남은 것 조회에 실패하면 저장을 반복하지 않고 조회만 갱신", async () => {
    const { p, apply, fail, patches, calls } = await batch(2);
    fail("quality", 503);
    await apply.click();
    await p.getByText(/저장은 끝났어요.*남은 것을 다시 불러와 주세요/).waitFor();
    const before = calls("quality", "GET").length;
    await button(p, /남은 것을 다시 불러/).click();
    await expect.poll(() => calls("quality", "GET").length).toBe(before + 1);
    expect(patches()).toHaveLength(2);
  });

  it("M07 편집 중인 줄을 빼고 적용해도 입력은 남는다", async () => {
    const rows = [blank(1), blank(2)];
    const { p, open, patches } = await setup([sheet("editing", rows)]);
    await open("editing");
    await card(p, rows[0].fields.hazard).click();
    await field(p, /맡을 사람$/).fill("입력 중");
    await button(p, "한꺼번에 바꾸기").click();
    await field(p, /맡을 사람$/).first().fill(newName);
    await field(p, /기한$/).first().fill(nextDue);
    await button(p, "1줄 바꾸기").click();
    await expect.poll(() => patches()[0]?.status).toBe(200);
    expect(patches().map(x => x.path)).toEqual(["assessments/line-2"]);
    expect(await field(p, /맡을 사람$/).last().inputValue()).toBe("입력 중");
  });

  it("M08 서버 일시 오류는 행을 다시 읽은 다음 미반영 행만 한 번 재시도", async () => {
    const { p, fail, log, apply, patches } = await batch(2);
    fail("assessments/line-1", 503);
    await apply.click();
    await expect.poll(() => patches().filter(r => r.status === 200).length, { timeout: 8000 }).toBe(2);
    const first = patches().filter(w => w.path === "assessments/line-1");
    expect(first.map(c => c.status)).toEqual([503, 200]);
    const between = log.slice(log.indexOf(first[0]) + 1, log.indexOf(first[1]));
    expect(between.some(c => c.method === "GET" && c.path.startsWith("assessments"))).toBe(true);
    expect(patches()).toHaveLength(3);
    await expect.poll(() => text(p)).toContain("위험 2개를 다 채워 두었어요");
  });

  it.each([401, 403])("M09 권한 오류 %i는 다음 저장을 중단하고 미처리 수를 알린다", async status => {
    const { p, fail, apply, patches, s } = await batch(6);
    fail("assessments/line-2", status);
    await apply.click();
    await expect.poll(() => patches()[1]?.status).toBe(status);
    const result = p.getByRole("status").filter({ hasText: /1줄을 저장했어요.*5줄은 저장하지 못했어요/ });
    await result.waitFor();
    expect(patches().map(w => w.status)).toEqual([200, status]);
    expect(s.rows.filter(r => r.fields.owner === newName)).toHaveLength(1);
  });

  it("N01 일부러 비운 기한까지 보존하고 손대지 않은 빈칸만 채운다", async () => {
    const { p, state, proposal, patches } = await setup([], true);
    state.name = "";
    await proposal();
    await button(p, "평가표 만들기").click();
    await decide(p);
    await button(p, "모두 펼치기").click();
    const rows = p.getByRole("article").getByRole("button", { name: /위험성\s*[상중하]/ });
    const manual = rows.first(), untouched = rows.nth(1);
    await manual.click();
    expect(await field(p, /기한$/).inputValue()).toBe(due);
    await field(p, /맡을 사람$/).fill("개별 담당");
    await field(p, /기한$/).fill("");
    await button(p, "저장하고 다음 줄").click();
    await expect.poll(() => manual.innerText()).toContain("개별 담당");
    expect(patches().map(w => w.status)).toEqual([200]);
    expect(patches()[0].body.fields).toMatchObject({ owner: "개별 담당", due: "" });
    await expect.poll(async () => [await manual.getAttribute("aria-expanded"),
      await untouched.getAttribute("aria-expanded")]).toEqual(["false", "true"]);
    expect(await field(p, /맡을 사람$/).inputValue()).toBe("");
    await untouched.click();

    await button(p, "한꺼번에 바꾸기").click();
    await field(p, /맡을 사람$/).fill(newName);
    await field(p, /기한$/).fill(nextDue);
    await button(p, /^[1-9]\d*줄 바꾸기$/).click();
    await p.getByRole("status").filter({ hasText: /\d+줄을 저장했어요/ }).waitFor();
    expect.soft(await p.getByText(/직접 고친 1줄은 그대로 둬요/).filter({ visible: true }).count()).toBe(1);
    const writes = patches().slice(1);
    expect.soft(writes.map(w => w.path)).not.toContain(patches()[0].path);
    const untouchedId = await untouched.locator("..").getAttribute("id");
    expect(writes.filter(w => "first-risk-" + w.path.split("/")[1] === untouchedId)).toEqual([
      expect.objectContaining({ status: 200, body: expect.objectContaining({
        bulkAssignment: true, fields: { owner: newName, due: nextDue },
      }) }),
    ]);
    await button(p, "한꺼번에 바꾸기").click();
    await expect.poll(() => untouched.innerText()).toContain(newName);
    await manual.click();
    expect(await field(p, /맡을 사람$/).inputValue()).toBe("개별 담당");
    expect(await field(p, /기한$/).inputValue()).toBe("");
  });

  it.each(["충돌", "일부 반영"])("N02 %s 행은 서버에 두 값이 반영된 줄로 세지 않는다", async outcome => {
    const { p, apply, s, patches } = await batch(2);
    const row = s.rows[0];
    const expectedAssignment = { owner: row.fields.owner ?? "", due: row.fields.due ?? "" };
    const attempted: unknown[] = [];
    await p.route("**/assessments/line-1", async route => {
      if (route.request().method() !== "PATCH") return route.fallback();
      attempted.push(route.request().postDataJSON());
      if (outcome === "충돌") {
        Object.assign(row.fields, { owner: "다른 탭 담당", due: "2027-01-20" });
        return route.fulfill({ status: 409, json: { ok: false, code: "STALE", message: "다른 곳에서 바뀐 줄이에요." } });
      }
      row.fields.owner = newName;
      return route.fulfill({ json: { assessment: row } });
    });
    await apply.click();
    const result = p.getByRole("status").filter({ hasText: /\d+줄을 저장했어요/ });
    await result.waitFor();
    // delta_11 §6: the server compares both pre-edit values in the conditional write.
    expect(attempted).toEqual([expect.objectContaining({
      fields: { owner: newName, due: nextDue }, bulkAssignment: true, expectedAssignment,
    })]);
    expect(patches().map(w => [w.path, w.status, w.body.fields])).toEqual([
      ["assessments/line-2", 200, { owner: newName, due: nextDue }],
    ]);
    expect(s.rows[1].fields).toMatchObject({ owner: newName, due: nextDue });
    expect(row.fields).toMatchObject(outcome === "충돌"
      ? { owner: "다른 탭 담당", due: "2027-01-20" } : { owner: newName, due: "" });
    expect.soft(await result.innerText()).toMatch(/^1줄을 저장했어요/);
    if (outcome === "충돌") {
      expect(await result.innerText()).toBe("1줄을 저장했어요. 다른 곳에서 바뀐 1줄은 그대로 뒀어요.");
    }
  });

  it("N03 일괄 버튼 수가 실제 전송 건수와 같고 바꿀 줄이 없으면 누를 수 없다", async () => {
    const s = sheet("same", [1, 2].map(n => ({ ...risk(n), defaultAssignment: true })));
    const { p, open, patches } = await setup([s]);
    await open("same");
    await nav(p).getByRole("button", { name: /^정하기/ }).click();
    await button(p, "한꺼번에 바꾸기").click();
    const apply = button(p, /^\d+줄 바꾸기$/);
    // 칸은 비어 있고, 지금 값을 그대로 적어도 바꿀 줄이 없다(delta_21 28항).
    expect([await field(p, /맡을 사람$/).inputValue(), await field(p, /기한$/).inputValue()]).toEqual(["", ""]);
    expect(await apply.isEnabled()).toBe(false);
    await field(p, /맡을 사람$/).fill(owner);
    await field(p, /기한$/).fill(due);
    expect(await apply.isEnabled()).toBe(false);
    expect.soft(await apply.innerText()).toBe("0줄 바꾸기");
    expect.soft(await p.getByText(/바꿀 줄이 없/).filter({ visible: true }).count()).toBe(1);
    expect(patches()).toEqual([]);

    await field(p, /맡을 사람$/).fill(newName);
    const shown = Number((await apply.innerText()).match(/^\d+/)?.[0]);
    await apply.click();
    await p.getByRole("status").filter({ hasText: /2줄을 저장했어요/ }).waitFor();
    expect(patches()).toHaveLength(shown);
    expect(patches().map(w => [w.path, w.body.fields])).toEqual([
      ["assessments/line-1", { owner: newName }], ["assessments/line-2", { owner: newName }],
    ]);
    for (const row of s.rows) expect(row.fields).toMatchObject({ owner: newName, due });
  });
});

