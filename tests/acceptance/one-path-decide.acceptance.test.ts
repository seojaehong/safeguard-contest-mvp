import { describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { button, card, decide, disclosure, field, finish, risk, sheet, suffix, text, workspace } from "./one-path-fixture";

const measure = (p: Page, hazard: string) => p.getByRole("article").filter({ has: card(p, hazard) })
  .getByTestId("risk-row-editor").getByRole("textbox", { name: /^대책/ });

describe("정하기", { timeout: 25_000 }, () => {
  const setup = workspace();
  const missing = (n: number) => {
    const r = risk(n);
    r.fields.hazard += suffix;
    r.fields.controlMeasure = r.fields.due = r.fields.owner = r.scale.riskLevel = "";
    return r;
  };

  it.each([390, 1280])("D01 %i 폭에서 현장 문장과 추천 카드 구분, 같은 일 안에서 상중하 안정 순서", async width => {
    const rows = [risk(1, "하"), risk(2), risk(3, "상"), risk(4), missing(5)];
    rows[1].fields.hazard += " 현장 확인";
    const { p, open } = await setup([sheet("sort", rows)]);
    await p.setViewportSize({ width, height: 844 });
    await open("sort");
    await decide(p);
    expect(await text(p)).not.toMatch(/건설 공사|초대 회원|RQ-R|first_time|회차 설정|확정 전 기록/);
    expect(await p.getByRole("table").count()).toBe(0);
    await card(p, "조리대 화상 05").waitFor();
    const group = button(p, /조리.*위험\s*4개/);
    const before = await text(p);
    expect(before).toMatch(/현장에서 적을 위험\s*1개[\s\S]*조리대 화상 05[\s\S]*조리\s*·\s*위험\s*4개/);
    expect(before).toMatch(/상\s*1\s*·\s*중\s*2\s*·\s*하\s*1/);
    await group.click();
    const cards = p.getByRole("button").filter({ hasText: /조리대 화상/ });
    expect((await cards.allInnerTexts()).map(x => x.match(/화상 (\d+)/)?.[1])).toEqual(["03", "02", "04", "01"]);
    expect(await card(p, "조리대 화상 02").innerText()).toMatch(/위험성\s*중\s*\(추천\)[\s\S]*김점장[\s\S]*1월\s*6일/);
    await card(p, "조리대 화상 02").click();
    for (const label of [/위험성$/, /허용 가능 여부/, /맡을 사람$/, /기한$/]) await field(p, label).waitFor();
    expect(await measure(p, rows[1].fields.hazard).inputValue()).toBe(rows[1].fields.controlMeasure);
    expect(await field(p, /개선 후 위험성$/).count()).toBe(0);
    expect(await text(p)).toMatch(/화상 02[\s\S]*저장하고 다음 줄[\s\S]*화상 04/);
    await disclosure(p, /^더 적기/).click();
    const editor = p.getByRole("article").filter({ has: card(p, rows[1].fields.hazard) })
      .getByTestId("risk-row-editor");
    const classification = editor.getByRole("group", { name: "작업 분류" });
    await classification.getByRole("combobox", { name: "작업 구분" }).waitFor();
    for (const label of [/개선 후 위험성$/, /현재 안전조치/, /잠정조치/, /(?:완료일|조치 마친 날)$/, /(?:확인일|위험 감소 확인일)$/]) {
      await editor.getByLabel(label).waitFor();
    }
  });

  it("D02 다섯 칸을 저장할 때만 전송하고 추천과 허용 여부는 독립적으로 바뀐다", async () => {
    const a = risk(1), b = risk(2);
    a.fields.due = b.fields.due = "";
    const { p, open, patches } = await setup([sheet("edit", [a, b])]);
    await open("edit");
    const first = card(p, a.fields.hazard);
    await first.click();
    const level = p.getByRole("combobox", { name: /위험성$/ });
    const acceptable = p.getByRole("combobox", { name: /허용 가능 여부/ });
    await level.selectOption({ label: "하" });
    expect(await acceptable.inputValue()).toBe("unacceptable");
    await acceptable.selectOption("acceptable");
    await measure(p, a.fields.hazard).fill("작업 전 차단기 확인");
    await field(p, /맡을 사람$/).fill("이주임");
    await field(p, /기한$/).fill("2027-02-02");
    expect(patches()).toHaveLength(0);
    await button(p, "저장하고 다음 줄").click();
    await expect.poll(() => patches().filter(x => x.status === 200).length).toBeGreaterThan(0);
    await expect.poll(() => field(p, /기한$/).inputValue()).toBe("");
    expect(patches().every(c => c.path === "assessments/line-1")).toBe(true);
    expect(Object.assign({}, ...patches().map(c => c.body.fields))).toMatchObject({
      owner: "이주임", due: "2027-02-02", controlMeasure: "작업 전 차단기 확인",
    });
    expect(patches().some(c => c.body.acceptable === "acceptable")).toBe(true);
    expect(patches().some(c => (c.body.scale as { riskLevel?: string } | undefined)?.riskLevel === "하")).toBe(true);
    await open("edit");
    await first.waitFor();
    expect(await first.innerText()).toMatch(/위험성\s*하[\s\S]*이주임/);
    expect(await first.innerText()).not.toContain("(추천)");
    expect(await card(p, b.fields.hazard).innerText()).toContain("(추천)");
    await first.click();
    expect(await measure(p, a.fields.hazard).inputValue()).toBe("작업 전 차단기 확인");
    expect(await acceptable.inputValue()).toBe("acceptable");
    expect(await field(p, /기한$/).inputValue()).toBe("2027-02-02");
  });

  it("D03 안내만 지우고 조건부 입력과 저장 실패 때 작성 중인 값을 보존", async () => {
    const a = missing(1);
    const { p, open, fail, patches } = await setup([sheet("field", [a, risk(2)])]);
    await open("field");
    await card(p, "조리대 화상 01").click();
    const hazard = field(p, /위험요인 문장/);
    expect(await hazard.inputValue()).toBe(a.fields.hazard);
    await button(p, "안내 문구 지우기").click();
    expect(await hazard.inputValue()).toBe("조리대 화상 01");
    await hazard.fill("튀김기 옆에서 뜨거운 기름이 튐");
    await field(p, /허용 가능 여부/).selectOption("conditional");
    await field(p, /허용 조건/).fill("가림판을 설치한 뒤");
    await measure(p, a.fields.hazard).fill("튀김기 가림판 설치");
    await field(p, /위험성$/).selectOption({ label: "중" });
    await field(p, /맡을 사람$/).fill("주방장");
    await field(p, /기한$/).fill("2027-01-02");
    expect(patches()).toHaveLength(0);
    fail("assessments/line-1", 422);
    await button(p, "저장하고 다음 줄").click();
    await p.getByText(/저장하지 못|합성 오류|저장 실패/).first().waitFor();
    expect(await hazard.inputValue()).toBe("튀김기 옆에서 뜨거운 기름이 튐");
    expect(await field(p, /허용 조건/).inputValue()).toBe("가림판을 설치한 뒤");
    expect(await field(p, /맡을 사람$/).inputValue()).toBe("주방장");
    expect(await field(p, /기한$/).inputValue()).toBe("2027-01-02");
    expect(await measure(p, a.fields.hazard).inputValue()).toBe("튀김기 가림판 설치");
  });

  it("D04 문장 안내는 별도로 세고 문장 적기로 돌아오며 그 자체로 확정을 막지 않는다", async () => {
    const row = risk(1);
    row.fields.hazard += suffix;
    const { p, open } = await setup([sheet("notice", [row])]);
    await open("notice");
    await finish(p);
    await p.getByText(/현장에서 문장을 적을 위험이 1줄 있어요/).waitFor();
    await button(p, "문장 적기").click();
    await decide(p);
    expect(await field(p, /위험요인 문장/).inputValue()).toBe(row.fields.hazard);
  });

  it("D05 현장 문장 3줄과 일반 10줄 제한, 편집 중 다른 묶음을 열어도 값 유지", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => i < 7 ? missing(i) : risk(i, "중", i < 20 ? "조리" : "운반"));
    const { p, open } = await setup([sheet("long", rows)]);
    await p.setViewportSize({ width: 390, height: 844 });
    await open("long");
    await decide(p);
    const cards = p.getByRole("button").filter({ hasText: /화상 \d+/ });
    expect.soft(await cards.count()).toBe(3);
    const more = button(p, /^나머지 \d+줄 보기$/);
    expect.soft(await more.innerText()).toBe("나머지 4줄 보기");
    await more.click();
    expect(await cards.count()).toBe(7);
    await button(p, /조리.*위험\s*13개/).click();
    expect(await cards.count()).toBe(10);
    await button(p, "나머지 3줄 보기").click();
    expect(await cards.count()).toBe(13);
    await card(p, "조리대 화상 07").click();
    await field(p, /맡을 사람$/).fill("작성중");
    const another = button(p, /운반.*위험\s*20개/);
    if (await another.isEnabled()) await another.click();
    expect(await field(p, /맡을 사람$/).inputValue()).toBe("작성중");
  });

  it("D06 PC에서 일 묶음을 한 번에 펼친다", async () => {
    const a = risk(1), b = risk(2, "하", "운반");
    a.fields.due = "";
    const { p, open } = await setup([sheet("wide", [a, b])]);
    await open("wide");
    await decide(p);
    expect(await card(p, a.fields.hazard).count()).toBe(0);
    expect(await card(p, b.fields.hazard).count()).toBe(0);
    await button(p, "모두 펼치기").click();
    for (const row of [a, b]) await card(p, row.fields.hazard).waitFor();
  });

  it("D07 두 축으로 정하는 평가표는 가능성과 중대성을 편집한다", async () => {
    const row = risk(1);
    row.scaleId = "matrix";
    row.fields.due = row.scale.riskLevel = "";
    const { p, open, patches } = await setup([sheet("matrix", [row])]);
    await open("matrix");
    await card(p, row.fields.hazard).click();
    await p.getByRole("combobox", { name: /가능성|빈도/ }).first().selectOption("2");
    await p.getByRole("combobox", { name: /중대성|강도/ }).first().selectOption("3");
    await field(p, /기한$/).fill("2027-01-15");
    expect(patches()).toEqual([]);
    await button(p, "저장하고 다음 줄").click();
    await expect.poll(() => patches().find(w => w.body.scale)?.body.scale).toMatchObject({ likelihood: 2, severity: 3 });
  });
});
