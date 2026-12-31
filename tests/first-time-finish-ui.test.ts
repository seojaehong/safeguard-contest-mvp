import { describe, expect, it } from "vitest";
import { button, decide, disclosure, due, field, finish, owner, receive, risk, sheet, suffix, today, workspace } from "./acceptance/one-path-fixture";

describe("first-time review and finish", { timeout: 30000 }, () => {
  const setup = workspace();

  it("provides the default retry message for errors without a message", async () => {
    const { p, member } = await setup();
    await p.route("**/ledger/context", r => r.fulfill({ status: 503, json: {} }));
    await member();
    await p.getByText("요청을 마치지 못했어요. 잠시 뒤 다시 눌러 주세요.", { exact: true }).waitFor();
  });

  it("opens only the first three field risks", async () => {
    const rows = Array.from({ length: 7 }, (_, i) => {
      const row = risk(i);
      row.fields.hazard += suffix;
      row.fields.controlMeasure = row.scale.riskLevel = "";
      return row;
    });
    const { p, open } = await setup([sheet("field", rows)]);
    await open("field");
    await decide(p);
    const cards = p.getByRole("button").filter({ hasText: /화상 \d+/ });
    expect(await cards.count()).toBe(3);
    await p.getByText("정할 것 7개", { exact: true }).waitFor();
    await button(p, "나머지 4줄 보기").click();
    expect(await cards.count()).toBe(7);
  });

  it("treats zero like an empty employee count without recording participation", async () => {
    const { p, open, calls } = await setup([sheet("zero")]);
    await open("zero");
    await finish(p);
    await field(p, "함께 본 직원 수").fill("0");
    await button(p, "확정하고 엑셀 받기").click();
    await p.getByText(/함께 본 직원 수가 비어 있어요/).waitFor();
    const reason = "근로자 참여 기록은 나중에 적을 예정";
    expect(await field(p, /남은 것을 채우지 못한 이유/).inputValue()).toBe(reason);
    await receive(p, "이대로 확정하고 받기");
    expect(calls("participation")).toHaveLength(0);
    expect(calls("confirm")[0].body.overrideReason).toBe(reason);
    // 0명은 저장할 참여 기록이 없다. 확정한 뒤 사업장을 바꾸지 못하게 막지 않는다
    await expect.poll(() => button(p, "사업장 추가").getAttribute("aria-disabled")).toBe("false");
    // 작업 전 점검 기록을 적다 말면 사업장을 바꿀 수 없고, 지우면 다시 풀린다
    await p.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [] } }));
    await p.route("**/ledger/report-links**", r => r.fulfill({ json: { links: [] } }));
    await p.evaluate(() => document.querySelectorAll("details").forEach(item => { item.open = true; }));
    await field(p, "진행 역할").fill("현장 반장");
    await expect.poll(() => button(p, "사업장 추가").getAttribute("aria-disabled")).toBe("true");
    await field(p, "진행 역할").fill("");
    await expect.poll(() => button(p, "사업장 추가").getAttribute("aria-disabled")).toBe("false");
    // 확정한 뒤 새로 적는 참여 기록도 사업장을 바꾸면 사라지므로 잠근다. 인원 0만 있으면 적은 것이 없다
    await field(p, "참석 역할").fill("현장 반장");
    await expect.poll(() => button(p, "사업장 추가").getAttribute("aria-disabled")).toBe("true");
    await field(p, "참석 역할").fill("");
    await field(p, "참석 인원").fill("0");
    await expect.poll(() => button(p, "사업장 추가").getAttribute("aria-disabled")).toBe("false");
  });

  it.each([
    ["participation", "아직 저장하지 못했어요. 다시 눌러 주세요."],
    ["confirm", "참여 기록까지 저장했어요. 다시 누르면 확정부터 이어서 해요."],
    ["standard-exports", "평가는 확정했어요. 엑셀만 다시 받으면 돼요."]
  ])("retries only unfinished requests after %s fails", async (path, message) => {
    const { p, open, calls, fail } = await setup([sheet("retry")]);
    fail(path, 503);
    await open("retry");
    await finish(p);
    await field(p, "함께 본 직원 수").fill("4");
    await button(p, "확정하고 엑셀 받기").click();
    await p.getByText(message, { exact: true }).waitFor();
    await receive(p, path === "standard-exports" ? "엑셀 받기" : "확정하고 엑셀 받기");
    for (const step of ["participation", "confirm", "standard-exports"]) {
      expect(calls(step)).toHaveLength(step === path ? 2 : 1);
    }
  });

  it("names the buttons that clear a failed bulk save and keeps the old owner until most rows change", async () => {
    const { p, open, fail } = await setup([sheet("bulk", [1, 2, 3].map(i => Object.assign(risk(i), { defaultAssignment: true })))]);
    await open("bulk");
    await finish(p);
    await button(p, /^정하기/).click();
    await decide(p);
    const before = await p.getByText(/^맡을 사람 .* · 기한/).first().textContent();
    await button(p, "한꺼번에 바꾸기").click();
    await field(p, "맡을 사람").fill("공통 담당");
    for (const i of [1, 2, 3]) fail("assessments/line-" + i, 422);
    await button(p, "3줄 바꾸기").click();
    await p.getByText("저장하지 못한 위험", { exact: true }).waitFor();
    expect(await p.getByText(/^맡을 사람 .* · 기한/).first().textContent()).toBe(before);
    await button(p, "한꺼번에 바꾸기").click();
    await button(p, "확인하고 받기").click();
    await p.getByText("저장하지 못한 줄이 있어요. 다시 넣거나 「이 줄은 그대로 두기」를 눌러 주세요.", { exact: true }).waitFor();
    await button(p, "이 줄은 그대로 두기").click();
    await button(p, "확인하고 받기").click();
    await finish(p);
    await field(p, "함께 본 직원 수").waitFor();
  });

  it("keeps the completed first step disabled and adds risks to existing and new jobs at 390px", async () => {
    const sheetWithAssignments = sheet("add", [
      Object.assign(risk(1), { defaultAssignment: true, carriedFrom: "previous" }),
      Object.assign(risk(2), { defaultAssignment: true })
    ]);
    const { p, open, calls } = await setup([sheetWithAssignments]);
    await p.setViewportSize({ width: 390, height: 844 });
    await open("add");
    await decide(p);
    await button(p, "한꺼번에 바꾸기").click();
    await field(p, "맡을 사람").fill("공통 담당");
    await field(p, "기한").fill("2027-01-15");
    await button(p, "2줄 바꾸기").click();
    await p.getByText(/맡을 사람 공통 담당 · 기한 1월 15일/).waitFor();
    expect(await button(p, /^고르기/).isDisabled()).toBe(true);
    await disclosure(p, /^위험 더하기$/).click();
    const form = p.locator("form:visible").filter({ has: button(p, "더하기") });
    expect(await form.locator("textarea,input").count()).toBe(3);
    expect(await form.locator("datalist option").first().getAttribute("value")).toBe("조리");
    expect(await p.getByRole("radio", { name: "건설 공사" }).isVisible()).toBe(false);
    expect(await disclosure(p, /^참고 위험요인 찾기$/).count()).toBe(0);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for (const process of ["조리", "매장 청소"]) {
      const hazard = process + " 중 미끄러짐";
      await form.getByLabel("일", { exact: true }).fill(process);
      await form.getByLabel("위험", { exact: true }).fill(hazard);
      await form.getByLabel("대책", { exact: true }).fill("물기 제거");
      await button(p, "더하기").click();
      await expect.poll(() => form.getByLabel("일", { exact: true }).inputValue()).toBe("");
      expect(calls("assessments").at(-1)?.body).toMatchObject({
        defaultAssignment: true, fields: { process, hazard, controlMeasure: "물기 제거", owner: "공통 담당", due: "2027-01-15" }
      });
      const group = button(p, new RegExp("^" + process + " · 위험"));
      if (await group.getAttribute("aria-expanded") === "false") await group.click();
      await p.getByText(hazard, { exact: true }).waitFor();
    }
  });

  it("assigns controlled photo risks added from review", async () => {
    const { p, state, open, calls } = await setup([sheet("photo", [Object.assign(risk(1), { carriedFrom: "previous" })])]);
    state.photos = true;
    await p.addInitScript(() => {
      Object.defineProperty(window, "FaceDetector", { value: class { async detect() { return [{ boundingBox: { x: 0, y: 0, width: 4, height: 4 } }]; } } });
    });
    const candidate = {
      id: "photo", label: "협착", detail: "현장 확인",
      harness: { authority: "safeclaw-db-mcp", status: "confirmed", confirmedAt: today,
        evidence: [{ sourceId: "ref", sourceType: "safeclaw-db", title: "작업대 점검" }],
        confirmedControls: [{ text: "난간 점검", evidenceSourceIds: ["ref"] }] },
      userDecision: { status: "pending", allowed: ["accepted"], requiresHarnessConfirmation: true }
    };
    await p.route("**/api/input-photos/hazard-analysis", r => r.fulfill({
      json: { ok: true, analysis: { status: "analyzed", candidates: [candidate] } }
    }));
    await open("photo");
    await decide(p);
    await disclosure(p, /^위험 더하기$/).click();
    await disclosure(p, /^사진으로 위험 더하기$/).click();
    const png = await p.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
    const panel = p.getByTestId("risk-photo-hazard");
    await panel.locator('input[type="file"]').first().setInputFiles({ name: "scene.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    const toggle = panel.getByRole("button", { name: /사진에서 찾은 위험/ });
    await toggle.waitFor();
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    await panel.getByRole("button", { name: "모두 넣기", exact: true }).click();
    await expect.poll(() => calls("assessments").length).toBe(1);
    expect(calls("assessments")[0].body).toMatchObject({
      defaultAssignment: true, fields: { owner, due, controlMeasure: "난간 점검" }
    });
  });
});
