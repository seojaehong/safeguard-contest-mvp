import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { defaults, fixture, overlapWorkspaceDeletes, workbook, type Preview } from "./helpers/delta11";
import { draftCycle } from "./helpers/delta13-upload";

const review = vi.hoisted(() => ({ copies: {}, drops: {}, hidden: {} as Record<string, string[]>, initial: {},
  // delta_21 86~88항에서 공용 검수 자료에 생긴 칸
  levels: {}, fills: {}, adds: {} }));
vi.mock("@/lib/risk-v0/first-time/library-review.json", () => ({ default: review }));

// 91067ae89 distinction: the old PATCH required both names and cannot preserve a concurrent rename with a partial payload.
it("§5 다른 창이 회사와 사업장 이름을 각각 저장하면 두 이름이 모두 남는다", async () => {
  const f = fixture();
  const first = await f.write("workspaces", { companyName: "  QA 바뀐 회사  " }, "PATCH");
  const second = await f.write("workspaces", { siteName: "  QA 바뀐 사업장  " }, "PATCH");
  expect.soft(first.status, JSON.stringify(first.body)).toBe(200);
  expect.soft(second.status, JSON.stringify(second.body)).toBe(200);
  expect(second.body.organizations).toEqual((await f.get("context")).body.organizations);
  expect(second.body.organizations).toEqual([{
    id: f.scope.organizationId, name: "QA 바뀐 회사", sites: expect.arrayContaining([
      { id: f.scope.siteId, name: "QA 바뀐 사업장" }, { id: f.second.siteId, name: "QA 둘째 사업장" },
    ]),
  }]);
  const before = await f.get("context");
  expect((await f.write("workspaces", {}, "PATCH")).status).toBe(400);
  expect((await f.get("context")).body.organizations).toEqual(before.body.organizations);
});

// 91067ae89 distinction: already deleted sites and duplicate company names have their own conflict codes.
it("§5 삭제된 사업장과 내가 소유한 동명 회사는 각각 정해진 409를 반환한다", async () => {
  const f = fixture();
  f.organizations.push({ id: randomUUID(), owner_id: f.user, name: "QA 내 다른 회사" });
  const before = structuredClone(f.organizations);
  expect.soft(await f.write("workspaces", { companyName: " QA 내 다른 회사 ", siteName: "QA 이름" }, "PATCH"))
    .toMatchObject({ status: 409, body: { code: "DUPLICATE_COMPANY" } });
  expect.soft(f.organizations).toEqual(before);
  const removed = await f.write("workspaces", f.second, "DELETE");
  expect(removed.status, JSON.stringify(removed.body)).toBe(200);
  const gone = await f.write("workspaces", { ...f.second, companyName: "QA 되돌리면 안 되는 이름", siteName: "QA 삭제된 곳" }, "PATCH");
  expect.soft(gone).toMatchObject({ status: 409, body: { code: "SITE_GONE" } });
  expect(f.organizations).toEqual(before);
  expect(f.sites.map(site => site.id)).toEqual([f.scope.siteId]);
});

// Delta 15 §1 supersedes delta 14 §6: the first site is protected before either request can remove it.
it("§6 두 삭제가 겹쳐도 처음 만든 곳을 지운 뒤 되살리는 일이 없다", async () => {
  const f = fixture();
  const { first, second, writes } = await overlapWorkspaceDeletes(f);
  expect.soft(first).toMatchObject({ status: 409, body: { code: "FIRST_SITE" } });
  expect.soft(second.status).toBe(200);
  expect.soft(writes).toEqual([f.second.siteId]);
  expect((await f.get("context")).body.organizations).toEqual([{
    id: f.scope.organizationId, name: "QA 회사", sites: [{ id: f.scope.siteId, name: "QA 첫 사업장" }],
  }]);
});

// 91067ae89 distinction: reading cell.text alone hides the old string-valued score.
it("§9 감소대책 실행 시트의 개선 후 3은 숫자이고 03과 상은 원문 문자열이다", async () => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 개선 후 점수 셀");
  for (const residualRiskLevel of ["3", "03", "상"]) {
    await f.post("assessments", { cycleId, scale: { riskLevel: "중", residualRiskLevel },
      fields: { process: "QA 운반", hazard: `QA 위험 ${residualRiskLevel}`, controlMeasure: `QA 대책 ${residualRiskLevel}` } });
  }
  const book = await workbook(await f.exportBytes(cycleId));
  const sheet = book.getWorksheet("4 감소대책 실행");
  if (!sheet) throw Error("감소대책 실행 시트가 없습니다.");
  const column = sheet.getRows(1, sheet.rowCount)?.flatMap(row => {
    const columns: number[] = [];
    row.eachCell((cell, index) => {
      if (/^개선 후\s*(?:위험성|위험|점수)(?:\s|$)/u.test(cell.text)) columns.push(index);
    });
    return columns;
  });
  expect(column).toHaveLength(1);
  for (const [input, expected] of [["3", 3], ["03", "03"], ["상", "상"]] as const) {
    const row = sheet.getRows(1, sheet.rowCount)?.find(row => row.values instanceof Array &&
      row.values.some(value => value === `QA 위험 ${input}` || value === `QA 대책 ${input}`));
    expect(row, `감소대책 실행 시트의 ${input} 행`).toBeDefined();
    expect.soft(row?.getCell(column![0]).value, `개선 후 ${input} 셀 값과 자료형`).toBe(expected);
  }
});

// 91067ae89 distinction: a single changed date must be compared against the other stored date.
it.each([
  { conductedFrom: "2026-12-22" }, { conductedTo: "2026-12-18" },
])("§10 한쪽 날짜만 수정한 역전 기간 %j를 400으로 거절하고 기존 기간을 보존한다", async change => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 기간 수정");
  const from = "2026-12-19", to = "2026-12-21";
  await f.record(cycleId, { conductedFrom: from, conductedTo: to });
  const result = await f.write(`cycles/${cycleId}`, change, "PATCH");
  expect.soft(result.status, JSON.stringify(result.body)).toBe(400);
  expect(f.db.tables.cycles.find(row => row.id === cycleId)).toMatchObject({ conducted_from: from, conducted_to: to });
});

// 91067ae89 distinction: hiding an item in new selections must also suppress risks from its old answer ID.
it("§12 공용 검수에서 숨긴 일은 옛 답에 있어도 미리보기와 생성 원장에 남지 않는다", async () => {
  const f = fixture();
  const hidden = "T00011";
  const old = { business: "10001", presence: {}, jobs: [hidden], customJob: "QA 함께 보존할 직접 적은 일" };
  const visible = await f.guest("preview", { answers: old });
  expect(visible.status).toBe(200);
  const visibleRows = (visible.body as { rows: Preview[] }).rows;
  const retired = visibleRows.filter(row => row.key.startsWith(`${hidden}:`));
  expect(retired.length).toBeGreaterThan(0);
  review.hidden[`${old.business}/all`] = [hidden];
  try {
    const offered = await f.guest("preview", { answers: old });
    expect(offered.status).toBe(200);
    expect.soft((offered.body as { rows: Preview[] }).rows.map(row => row.key)).toEqual([]);
    const result = await f.write("first-time", { answers: old, defaults });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const rows = await f.rows(String(result.body.cycleId));
    expect(rows.map(row => row.fields.process)).toContain(old.customJob);
    for (const row of retired) expect.soft(rows.map(item => item.fields.hazard)).not.toContain(row.hazard);
  } finally {
    delete review.hidden[`${old.business}/all`];
  }
});
