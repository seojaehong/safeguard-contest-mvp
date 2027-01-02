import { expect, it } from "vitest";
import { browserTests, button, cover, day, disclosure, download, field, fixture, nav, site, start, title, workbook } from "./helpers/delta11";
import { chooseUpload, draftCycle, hazard, openGeneral, restoreAssessment, reviewUpload, sameFormatNotice, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
type Fixture = Awaited<ReturnType<typeof browser>>;

async function upload(f: Fixture, bytes: Buffer, type?: string) {
  await start(f.p);
  await chooseUpload(f.p, bytes);
  const kind = await reviewUpload(f.p);
  if (type) await kind.selectOption(type);
  await button(f.p, "연결 확인 · 평가표 저장").click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  await title(f.p, "점검 결과").waitFor();
}

// 아스트라 7차 1-2, 솔 7차 3번. 위험 행은 하나도 고치지 않는다.
it.each(["평가 종류", "담당자와 기간"])("delta 18 §4 · 기본 서식을 다시 올려 %s만 바꾸면 같은 서식의 옛 표지를 알린다", async change => {
  const f = await browser();
  const bytes = await standardExcel("regular");
  await upload(f, bytes, change === "평가 종류" ? "ad_hoc" : undefined);
  if (change !== "평가 종류") {
    await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
    const record = f.p.getByTestId("risk-confirm-record");
    await record.getByLabel("실시 시작일").fill("2026-12-20");
    await record.getByLabel("실시 끝날").fill("2026-12-21");
    await record.getByLabel("평가 담당자").fill("QA 바뀐 담당");
    await record.getByRole("button", { name: "실시 시기·담당자 저장", exact: true }).click();
    await expect.poll(() => f.db.tables.cycles[0]).toMatchObject({ person_in_charge: "QA 바뀐 담당", conducted_from: "2026-12-20" });
  } else expect(f.db.tables.cycles[0].assessment_type).toBe("ad_hoc");
  await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  const receive = button(f.p, "엑셀 받기");
  await expect.poll(() => receive.isEnabled()).toBe(true);
  expect(await field(f.p, /^엑셀 서식/u).inputValue()).toBe("source");
  const notice = receive.locator("xpath=ancestor::header[1]").getByText(sameFormatNotice);
  expect(await notice.isVisible()).toBe(true);
  const label = change === "평가 종류" ? "평가 종류" : "평가 담당자";
  const same = await download(f.p, "엑셀 받기");
  expect(cover(same, label).text).toBe(cover(await workbook(bytes), label).text);
  await field(f.p, /^엑셀 서식/u).selectOption("standard");
  expect(await notice.count()).toBe(0);
  const rebuilt = await download(f.p, "엑셀 받기");
  expect(cover(rebuilt, label).text).toBe(change === "평가 종류" ? "수시" : "QA 바뀐 담당");
});

// 아스트라 7차 3-4.
it.each([false, true])("delta 18 §7 · 허용 조건을 적다 만 채 확정하면 사업장이 다시 열린다 (사업장 한 곳=%s)", async single => {
  const ledger = fixture();
  if (single) ledger.sites.pop();
  const f = await browser(ledger);
  const id = await draftCycle(f, "QA 엑셀로 만든 일반 초안");
  await restoreAssessment(f, id, await standardExcel());
  await f.p.setViewportSize({ width: 1280, height: 844 });
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
  const row = f.p.getByRole("row").filter({ hasText: hazard }).filter({ visible: true });
  await row.getByLabel(/허용 가능 여부/u).selectOption("conditional");
  await row.getByLabel("허용 조건", { exact: true }).fill("QA 가림판을 닫을 때만");
  const add = button(f.p, "사업장 추가"), manage = button(f.p, "관리");
  await expect.poll(() => add.getAttribute("aria-disabled")).toBe("true");
  expect(await manage.getAttribute("aria-disabled")).toBe("true");

  await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  await disclosure(f.p, /^평가 확정(?!하기)/u).click();
  await field(f.p, "개선대책 수립 완료일").fill(day);
  await field(f.p, "확정한 사람").fill("QA 확정자");
  const force = button(f.p, "그래도 지금 확정할래요");
  if (await force.isVisible()) {
    await force.click();
    await field(f.p, /이유$/u).fill("QA 합성 확정");
  }
  await button(f.p, "평가 확정하기").click();
  await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
  expect(f.db.tables.cycles[0].status).toBe("confirmed");

  await expect.poll(() => add.getAttribute("aria-disabled")).not.toBe("true");
  expect(await manage.getAttribute("aria-disabled")).not.toBe("true");
  await manage.click();
  await field(f.p, "사업장 이름").waitFor();
  await button(f.p, "취소").click();
  if (!single) {
    expect(await site(f.p).isEnabled()).toBe(true);
    await site(f.p).selectOption(f.second.siteId);
    await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
  }
});
