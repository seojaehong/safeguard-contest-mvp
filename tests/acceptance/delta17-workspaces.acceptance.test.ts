import { expect, it, vi } from "vitest";
import { browserTests, button, field, fixture, focusOn, site, start, words } from "./helpers/delta11";

const browser = browserTests();
const companyName = "QA 변경 회사";
const siteName = "QA 변경 사업장";

it("delta 16 §2 · 사업장 먼저 저장, 회사 실패 뒤 회사만 재시도", async () => {
  const f = await browser();
  await start(f.p);
  await site(f.p).selectOption(f.scope.siteId);
  await button(f.p, "관리").click();
  await field(f.p, "회사 이름").fill(companyName);
  await field(f.p, "사업장 이름").fill(siteName);
  const reason = "QA 회사 이름 저장 실패";
  f.options.fault = call => call.action === "workspaces" && call.method === "PATCH" && call.body.companyName
    ? { status: 503, body: { message: reason } } : undefined;
  const save = button(f.p, "이름 저장");
  await save.click();
  await words(f.p, "사업장 이름은 바꿨고 회사 이름은 바꾸지 못했어요. " + reason).waitFor();
  const requests = () => f.calls("workspaces", "PATCH").map(call => [call.status, call.body]);
  expect(requests()).toEqual([[200, { ...f.scope, siteName }], [503, { ...f.scope, companyName }]]);
  expect(f.sites[0].name).toBe(siteName);
  expect(f.organizations[0].name).toBe("QA 회사");
  expect(await site(f.p).locator("option:checked").innerText()).toBe("QA 회사 · " + siteName);
  expect(await field(f.p, "회사 이름").inputValue()).toBe(companyName);

  f.options.fault = undefined;
  await save.click();
  await expect.poll(requests).toEqual([
    [200, { ...f.scope, siteName }], [503, { ...f.scope, companyName }], [200, { ...f.scope, companyName }],
  ]);
  await expect.poll(() => site(f.p).locator("option:checked").innerText()).toBe(companyName + " · " + siteName);
});

it("delta 16 §3 · 회사명 저장 도중 삭제된 사업장은 SITE_GONE과 저장된 회사명을 알린다", async () => {
  const f = fixture();
  const rename = f.db.store.renameOrganization.bind(f.db.store);
  vi.spyOn(f.db.store, "renameOrganization").mockImplementation(async (...args) => {
    const updated = await rename(...args);
    const otherWindow = await f.write("workspaces", f.second, "DELETE");
    expect(otherWindow.status).toBe(200);
    return updated;
  });
  const result = await f.write("workspaces", { ...f.second, companyName }, "PATCH");
  expect(result).toMatchObject({ status: 409, body: {
    code: "SITE_GONE", message: "회사 이름은 바뀌었지만 사업장은 다른 창에서 지워졌어요. 새로고침해 주세요.",
  } });
  expect(f.organizations[0].name).toBe(companyName);
  expect(f.sites.map(item => item.id)).toEqual([f.scope.siteId]);
});

it.each(["이름 저장", "취소"])("delta 17 §8 · 키보드로 %s 후 관리 단추에 초점이 돌아온다", async action => {
  const f = await browser();
  await start(f.p);
  await site(f.p).selectOption(f.scope.siteId);
  const manage = button(f.p, "관리");
  await manage.focus();
  await f.p.keyboard.press("Enter");
  const input = field(f.p, "사업장 이름");
  await input.fill(siteName);
  const close = button(f.p, action);
  await close.focus();
  await f.p.keyboard.press("Enter");
  await input.waitFor({ state: "hidden" });
  await focusOn(manage);
  expect(f.calls("workspaces", "PATCH").map(call => [call.status, call.body])).toEqual(
    action === "이름 저장" ? [[200, { ...f.scope, siteName }]] : [],
  );
});
