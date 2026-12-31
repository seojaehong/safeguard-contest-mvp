import { describe, expect, it } from "vitest";
import { field, finish, sheet, text, workspace } from "./acceptance/one-path-fixture";

describe("평가표 확인과 직원 참여 표시", () => {
  const setup = workspace();
  it.each([false,true])("D11-15 390px 재업로드와 표지 종류 복원 retry=%s", async retry => {
    const { p, member, state } = await setup();
    await p.setViewportSize({ width: 390, height: 844 });
    await member();
    await p.getByRole("button", { name: /쓰던 서식/ }).click();
    const fresh = sheet("upload", []);
    await p.route("**/cycles", route => {
      state.sheets.push(fresh);
      return route.fulfill({ json: { cycle: fresh.cycle } });
    });
    await p.route("**/uploads", route => route.fulfill({ json: { path: "form.xlsx", upload: { url: "/fixture-upload" } } }));
    let fail = retry; await p.route("**/fixture-upload", route => { const status = fail ? 503 : 200; fail = false; return route.fulfill({ status }); });
    if (retry) {
      fresh.cycle.assessment_type = "regular";
      await p.getByTestId("start-upload").setInputFiles({ name: "form.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("fixture") });
      await p.getByText(/서식을 읽지 못했습니다/).first().waitFor();
    }
    const main = "3 위험성평가표";
    await p.route("**/sources", route => route.fulfill({ json: {
      standard: true, sourceFile: { id: "source" },
      sheetDecisions: [{ name: main, status: "adopted" }, { name: "1 사전조사", status: "excluded", reason: "표준 서식의 참고 시트" }],
      proposals: [{ sheet: main, sourceAssessmentType: "ad_hoc", sourceCriteria: [], samples: {}, warnings: [],
        binding: { headerRows: [1], dataStartRow: 2, dataEndRow: 2, columns: [] },
        rows: { aboveHeader: [], header: [1], adopted: [2], excluded: [], unresolved: [], outside: [], lastRow: 2 } }]
    } }));
    await p.getByTestId("start-upload").setInputFiles({ name: "form.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("fixture") });
    const reason = p.getByLabel("1 사전조사 제외 사유");
    const summary = p.getByText("참고 시트 1개는 평가표가 아니라 뺐어요");
    await summary.waitFor();
    expect(await reason.isVisible()).toBe(false);
    await summary.click();
    await reason.waitFor({ timeout: 5000 });
    expect(await reason.evaluate(input => {
      const rect = input.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= 390 && input.scrollWidth <= input.clientWidth;
    })).toBe(true);
    expect(await p.locator("#risk-step-review select").evaluateAll(fields => fields.some(field => field instanceof HTMLSelectElement && field.value === "ad_hoc"))).toBe(true);
  }, 30000);

  it("인원이 있을 때만 날짜와 방법을 보여 준다", async () => {
    const { p, open, calls } = await setup([sheet("check")]);
    await open("check");
    await finish(p);
    const count = field(p, /함께 본 직원 수/);
    for (const value of ["", "3", "0", "2", ""]) {
      await count.fill(value);
      expect((await text(p)).includes("현장을 함께 둘러봤어요")).toBe(Number(value) > 0);
    }
    expect(calls("participation")).toHaveLength(0);
  }, 30000);
});
