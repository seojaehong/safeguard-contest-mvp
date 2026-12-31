import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { browserTests, button, cover, direct, field, fixture, pick, site, start, workbook } from "./helpers/delta11";

const browser = browserTests();
const inUse = "평가표가 있는 사업장은 지울 수 없어요. 위험성평가 기록은 3년 동안 보관해야 해요.";
const names = { companyName: "QA 새 회사", siteName: "QA 새 사업장" };

it.each(["PATCH", "DELETE"])("§8 결함 · %s로 남의 회사와 소유 회사에 섞은 남의 사업장을 거절한다", async method => {
  const f = fixture();
  const other = { organizationId: randomUUID(), siteId: randomUUID() };
  f.organizations.push({ id: other.organizationId, name: "QA 다른 회사", owner_id: randomUUID() });
  f.sites.push({ id: other.siteId, organization_id: other.organizationId, name: "QA 다른 사업장" });
  const before = structuredClone([f.organizations, f.sites]);
  for (const scope of [other, { ...f.scope, siteId: other.siteId }]) {
    const result = await f.write("workspaces", { ...scope, ...(method === "PATCH" ? names : {}) }, method);
    expect.soft([403, 404], JSON.stringify(result.body)).toContain(result.status);
    expect.soft(result.body.code, JSON.stringify(result.body)).not.toBe("NO_ROUTE");
    expect.soft([f.organizations, f.sites]).toEqual(before);
  }
});

it.each(["회차", "연결 기록"])("§8 결함 · %s 있는 사업장은 보관 안내와 함께 삭제를 거절한다", async kind => {
  const f = fixture();
  if (kind === "회차") await f.post("cycles", { ...f.second, assessmentType: "regular", cycleLabel: "QA 빈 평가표도 보관" });
  else f.db.tables.hazards.push({ id: randomUUID(), organization_id: f.second.organizationId, site_id: f.second.siteId });
  const before = structuredClone([f.sites, f.db.tables.cycles, f.db.tables.hazards]);
  const result = await f.write("workspaces", f.second, "DELETE");
  expect.soft(result).toMatchObject({ status: 409, body: { code: "SITE_IN_USE", message: inUse } });
  expect([f.sites, f.db.tables.cycles, f.db.tables.hazards]).toEqual(before);
});

it("§8 결함 · 마지막 사업장은 삭제를 거절한다", async () => {
  const f = fixture();
  f.sites.pop();
  const result = await f.write("workspaces", {}, "DELETE");
  expect.soft(result).toMatchObject({ status: 409, body: { code: "LAST_SITE" } });
  expect(f.sites.map(item => item.id)).toEqual([f.scope.siteId]);
});

it("§8 결함 · 같은 회사의 같은 이름은 앞뒤 공백을 제거한 뒤에도 거절한다", async () => {
  const f = fixture();
  const before = structuredClone([f.organizations, f.sites]);
  const result = await f.write("workspaces", { ...names, siteName: "  QA 둘째 사업장  " }, "PATCH");
  expect.soft(result).toMatchObject({ status: 409, body: { code: "DUPLICATE_SITE" } });
  expect([f.organizations, f.sites]).toEqual(before);
});

it.each([
  ["빈 회사", "   ", names.siteName], ["빈 사업장", names.companyName, "   "],
  ["회사 101자", "가".repeat(101), names.siteName], ["사업장 61자", names.companyName, "나".repeat(61)],
])("§8 결함 · %s 이름을 400으로 거절하고 두 이름을 보존한다", async (_label, companyName, siteName) => {
  const f = fixture();
  const before = structuredClone([f.organizations, f.sites]);
  const result = await f.write("workspaces", { companyName, siteName }, "PATCH");
  expect.soft(result.status).toBe(400);
  expect([f.organizations, f.sites]).toEqual(before);
});

it("§8 정상 · 100자·60자 이름을 잘라 저장하지 않고 회사 밖의 같은 사업장 이름은 허용한다", async () => {
  const f = fixture();
  const companyName = "가".repeat(100), siteName = "나".repeat(60);
  const otherOrg = randomUUID();
  const otherSite = randomUUID();
  f.organizations.push({ id: otherOrg, name: "QA 옆 회사", owner_id: f.user });
  f.sites.push({ id: otherSite, organization_id: otherOrg, name: siteName });
  const result = await f.write("workspaces", { companyName: " " + companyName + " ", siteName: " " + siteName + " " }, "PATCH");
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const context = await f.get("context");
  expect(result.body.organizations).toEqual(context.body.organizations);
  expect(result.body.organizations).toEqual(expect.arrayContaining([
    { id: f.scope.organizationId, name: companyName, sites: expect.arrayContaining([{ id: f.scope.siteId, name: siteName }]) },
    { id: otherOrg, name: "QA 옆 회사", sites: [{ id: otherSite, name: siteName }] },
  ]));
});

it("§8 정상 · 회사의 마지막 빈 사업장을 지워도 빈 회사와 나머지 사업장은 보존한다", async () => {
  const f = fixture();
  const otherOrg = randomUUID();
  f.organizations.push({ id: otherOrg, name: "QA 둘째 회사", owner_id: f.user });
  f.sites[1].organization_id = otherOrg;
  const result = await f.write("workspaces", { organizationId: otherOrg, siteId: f.second.siteId }, "DELETE");
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(f.sites.map(item => item.id)).toEqual([f.scope.siteId]);
  expect(f.organizations.map(item => item.id)).toContain(otherOrg);
  expect(result.body.organizations).toEqual((await f.get("context")).body.organizations);
});

it("§8 정상 · 이름을 고쳐도 기존 회차·평가 행과 발행된 엑셀을 보존한다", async () => {
  const f = fixture();
  const cycleId = await f.make(direct);
  await f.finalize(cycleId);
  const issued = await f.post("standard-exports", { cycleId });
  const url = (issued.download as { url: string }).url;
  const bytes = Buffer.from(f.files.get(url));
  const before = structuredClone([f.db.tables.cycles, f.db.tables.assessments]);
  expect(cover(await workbook(bytes), "사업장").text).toBe("QA 첫 사업장");
  const result = await f.write("workspaces", names, "PATCH");
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect([f.db.tables.cycles, f.db.tables.assessments]).toEqual(before);
  expect(Buffer.from(f.files.get(url))).toEqual(bytes);
});

it("§8 결함 · 작성 중 사업장을 바꿀 수 없을 때 관리도 열 수 없다", async () => {
  const f = await browser();
  await start(f.p);
  await button(f.p, "관리").waitFor();
  await pick(f.p);
  expect(await site(f.p).isDisabled()).toBe(true);
  const manage = button(f.p, "관리");
  if (await manage.isVisible() && await manage.isEnabled()) await manage.press("Enter");
  expect(await field(f.p, "회사 이름").count()).toBe(0);
  expect(await field(f.p, "사업장 이름").count()).toBe(0);
  expect(f.calls("workspaces", "PATCH")).toHaveLength(0);
  expect(f.calls("workspaces", "DELETE")).toHaveLength(0);
});

it.each([1, 2])("§8 정상 · 사업장 %i곳의 관리에서 저장한 이름이 화면에 표시된다", async count => {
  const ledger = fixture();
  if (count === 1) ledger.sites.pop();
  const f = await browser(ledger);
  const selected = count === 1 ? f.scope : f.second;
  await start(f.p);
  if (count > 1) await site(f.p).selectOption(selected.siteId);
  await button(f.p, "관리").click();
  const company = field(f.p, "회사 이름"), workplace = field(f.p, "사업장 이름");
  expect(await company.inputValue()).toBe("QA 회사");
  expect(await workplace.inputValue()).toBe(count === 1 ? "QA 첫 사업장" : "QA 둘째 사업장");
  await company.fill(names.companyName);
  await workplace.fill(names.siteName);
  await button(f.p, /^(?:이름 )?저장(?:하기)?$/u).click();
  await expect.poll(() => f.calls("workspaces", "PATCH").map(({ status, body }) => [status, body])).toEqual([
    [200, { ...selected, siteName: names.siteName }],
    [200, { ...selected, companyName: names.companyName }],
  ]);
  const label = names.companyName + " · " + names.siteName;
  if (count === 1) {
    await f.p.getByText(label, { exact: true }).filter({ visible: true }).waitFor();
  } else {
    await expect.poll(() => site(f.p).locator("option:checked").textContent()).toBe(label);
    expect(await site(f.p).isVisible()).toBe(true);
    expect(await site(f.p).inputValue()).toBe(selected.siteId);
  }
});

it.each([1, 2])("delta 21 §77 · 사업장 %i곳의 「관리」에는 이름 바꾸기와 취소만 있고 삭제 단추와 삭제 확인이 없다", async count => {
  const ledger = fixture();
  if (count === 1) ledger.sites.pop();
  const f = await browser(ledger);
  const dialogs: string[] = [];
  f.p.on("dialog", dialog => { dialogs.push(dialog.type()); void dialog.dismiss().catch(() => undefined); });
  await start(f.p);
  if (count > 1) await site(f.p).selectOption(f.second.siteId);
  const removal = f.p.getByText(/삭제|지우기|지울까요|지울게요|지우지/u);
  const outside = await removal.count();
  await button(f.p, "관리").click();
  const company = field(f.p, "회사 이름");
  await company.waitFor();
  const form = f.p.locator("form").filter({ has: company });
  expect(await form.getByRole("textbox").count()).toBe(2);
  expect(await field(f.p, "사업장 이름").isVisible()).toBe(true);
  expect(await form.getByRole("button").allTextContents()).toEqual(["이름 저장", "취소"]);
  expect(await removal.count()).toBe(outside);
  // 이름을 바꾸지 않은 저장과 취소도 삭제를 부르지 않는다.
  await form.getByRole("button", { name: "취소", exact: true }).click();
  await company.waitFor({ state: "detached" });
  await button(f.p, "관리").click();
  await form.getByRole("button", { name: "이름 저장", exact: true }).click();
  await company.waitFor({ state: "detached" });
  expect(f.calls("workspaces", "DELETE")).toHaveLength(0);
  expect(f.calls("workspaces", "PATCH")).toHaveLength(0);
  expect(f.sites).toHaveLength(count);
  expect(dialogs).toEqual([]);
});
