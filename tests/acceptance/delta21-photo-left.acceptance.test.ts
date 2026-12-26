import { expect, it } from "vitest";
import { browserTests, button, edit, nav, openCycle, restaurant, site, title } from "./helpers/delta11";
import { draftCycle, openGeneral, restoreAssessment, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
const drop = "남은 위험은 안 넣기", labels = ["QA 협착", "QA 넘어짐", "QA 베임"];

/** 사진 분석이 되는 회원. 사진 한 장에서 위험 count개를 찾는다. */
async function photos(count: number, general = false) {
  const f = await browser();
  f.options.fault = async call => {
    if (call.action !== "context" || call.method !== "GET") return;
    const { status, body } = await f.route("GET", "context", {}, new URLSearchParams());
    return { status, body: { ...body, canAnalyzePhotos: true } };
  };
  await f.p.addInitScript(() => {
    Object.defineProperty(window, "FaceDetector", { configurable: true, value: class { async detect() { return [{ boundingBox: { x: 0, y: 0, width: 4, height: 4 } }]; } } });
  });
  const candidates = labels.slice(0, count).map((label, i) => ({
    id: String(i), label, detail: "현장 확인",
    harness: { authority: "safeclaw-db-mcp", status: "confirmed", confirmedAt: "2026-12-24",
      evidence: [{ sourceId: "ref", sourceType: "safeclaw-db", title: "작업대 점검" }],
      confirmedControls: [{ text: "난간 점검", evidenceSourceIds: ["ref"] }] },
    userDecision: { status: "pending", allowed: ["accepted"], requiresHarnessConfirmation: true },
  }));
  await f.p.route("**/api/input-photos/hazard-analysis", route => route.fulfill({ json: { ok: true, analysis: { status: "analyzed", candidates } } }));
  const ids: string[] = [];
  if (general) {
    ids.push(await draftCycle(f, "QA 엑셀"));
    await restoreAssessment(f, ids[0], await standardExcel());
    await openGeneral(f, ids[0]);
    await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
  } else {
    for (let n = 0; n < 2; n++) ids.push(await f.make({ ...restaurant, jobs: ["T07285"] }));
    await openCycle(f.p, ids[0]);
  }
  const panel = f.p.getByTestId("risk-photo-hazard");
  await panel.waitFor({ state: "attached" });
  // 접혀 있으면 바깥 접기부터 편다.
  await panel.evaluate(element => { for (let up = element.parentElement; up; up = up.parentElement) if (up instanceof HTMLDetailsElement) up.open = true; });
  const png = await f.p.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  const choose = async () => {
    await panel.locator('input[type="file"]').setInputFiles({ name: "scene.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await found.waitFor();
  };
  const found = f.p.getByRole("region", { name: "사진에서 찾은 위험" });
  await choose();
  const other = button(f.p, "다른 평가표 열기"), dropped = button(f.p, drop);
  const locked = async () => await site(f.p).isDisabled() && (general || await other.isDisabled());
  const free = async () => !(await site(f.p).isDisabled()) && (general || await other.isEnabled());
  const add = async (label: string) => {
    const before = (await f.rows(ids[0])).length;
    await found.getByRole("article").filter({ hasText: label }).getByRole("button", { name: "평가표에 넣기" }).click();
    await expect.poll(async () => (await f.rows(ids[0])).length).toBe(before + 1);
  };
  const names = async () => (await f.rows(ids[0])).map(row => row.fields.hazard).filter(hazard => hazard.startsWith("QA ") && labels.some(label => hazard.startsWith(label)));
  return { ...f, ids, panel, found, other, dropped, locked, free, add, names, choose };
}

it.each([false, true])("delta 21 §51 · 일부만 넣고 「남은 위험은 안 넣기」를 누르면 넣은 위험은 그대로고 옮길 수 있다 (엑셀 평가표=%s)", async general => {
  const f = await photos(3, general);
  await expect.poll(f.locked).toBe(true);
  await f.add(labels[1]);
  await expect.poll(f.locked).toBe(true);
  const kept = await f.names();
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain(labels[1]);
  await f.dropped.click();
  await f.found.waitFor({ state: "detached" });
  expect(await f.panel.locator("img").count()).toBe(0);
  await expect.poll(f.free).toBe(true);
  expect(await f.names()).toEqual(kept);
  expect(await f.dropped.count()).toBe(0);
  if (general) {
    await site(f.p).selectOption(f.second.siteId);
    await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
    return;
  }
  await f.other.click();
  await f.p.getByRole("combobox", { name: /^(회차|평가표)$/u }).selectOption(f.ids[1]);
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await title(f.p, "정하기").waitFor();
  expect((await f.rows(f.ids[1])).some(row => labels.some(label => row.fields.hazard.startsWith(label)))).toBe(false);
});

it("delta 21 §51 · 하나도 넣지 않고 눌러도 평가표는 그대로고, 사진을 다시 고를 수 있다", async () => {
  const f = await photos(2);
  const before = await f.rows(f.ids[0]);
  await f.dropped.click();
  await expect.poll(f.free).toBe(true);
  expect(await f.rows(f.ids[0])).toEqual(before);
  await f.choose();
  await expect.poll(f.locked).toBe(true);
  await f.dropped.waitFor();
});

it("delta 21 §51 · 모두 넣으면 남은 위험이 없어 단추가 사라지고 옮길 수 있다", async () => {
  const f = await photos(2);
  await f.dropped.waitFor();
  await button(f.p, "모두 넣기").click();
  await expect.poll(async () => (await f.names()).length).toBe(2);
  await expect.poll(() => f.dropped.count()).toBe(0);
  await expect.poll(f.free).toBe(true);
});

it("delta 21 §51 · 카드에 적다 만 값은 남은 사진을 비워도 지워지지 않고 전처럼 막는다", async () => {
  const f = await photos(1);
  await edit(f.p, (await f.rows(f.ids[0]))[0]);
  const person = f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last();
  await person.fill("QA 적다 만 담당");
  await f.dropped.click();
  await f.found.waitFor({ state: "detached" });
  expect(await person.inputValue()).toBe("QA 적다 만 담당");
  expect(await f.locked()).toBe(true);
});

it.each(["누르기", "Enter"])("delta 21 §57 · 「남은 위험은 안 넣기」를 %s로 고르면 「사진으로 위험요인 찾기」 제목으로 초점이 간다", async how => {
  const f = await photos(2);
  if (how === "Enter") { await f.dropped.focus(); await f.p.keyboard.press("Enter"); }
  else await f.dropped.click();
  await f.found.waitFor({ state: "detached" });
  const focused = () => f.p.evaluate(() => [document.activeElement?.tagName, document.activeElement?.textContent]);
  await expect.poll(focused).toEqual(["H2", "사진으로 위험요인 찾기"]);
  // 다음 Tab 은 사진 칸 안으로 간다.
  await f.p.keyboard.press("Tab");
  expect(await f.panel.evaluate(element => element.contains(document.activeElement))).toBe(true);
});
