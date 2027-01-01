import { expect } from "vitest";
import type { Page } from "playwright";
import { button, cover, disclosure, fixture, restaurant, start, title, workbook, xlsxMime, type browserTests } from "./delta11";

type Ledger = ReturnType<typeof fixture>;
const fileName = "QA 표준 수시.xlsx";

export async function draftCycle(f: Ledger, label: string) {
  const result = await f.post("cycles", { assessmentType: "regular", cycleLabel: label });
  return (result.cycle as { id: string }).id;
}

export async function sourcedAssessment(f: Ledger, cycleId: string, bytes: Buffer) {
  const upload = await f.post("uploads", { cycleId, fileName }, 200);
  f.files.put((upload.upload as { url: string }).url, bytes);
  const source = await f.post("sources", { cycleId, fileName, path: upload.path });
  expect(source.standard).toBe(true);
  const binding = (source.proposals as { sheet: string; binding: { columns: { col: string; header: string; target: string }[] } }[])
    .find(proposal => proposal.sheet === "3 위험성평가표")?.binding;
  if (!binding) throw Error("표준 위험성평가표의 열 연결이 없습니다.");
  return { source, binding };
}

/** 우리 엑셀을 다시 올려 저장한다. pick 이면 열 확인 화면에서 「허용 조건」 열을 직접 고른 것으로 한다(delta_21 37항). */
export async function restoreAssessment(f: Ledger, cycleId: string, bytes: Buffer, pick = false) {
  const { source, binding } = await sourcedAssessment(f, cycleId, bytes);
  const conditions = binding.columns.filter(column => column.header === "허용 조건");
  if (pick) expect(conditions, "직접 고를 「허용 조건」 열").toHaveLength(1);
  const chosen = pick ? conditions[0].col : "";
  await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target: col === chosen ? "field:acceptanceCondition" : target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, useCoverType: true });
  return { binding, rows: await f.rows(cycleId) };
}

export async function adHocExcel() {
  const donor = fixture();
  const id = await donor.make({ ...restaurant, jobs: ["T07285"] });
  await donor.record(id, { assessmentType: "ad_hoc" });
  const bytes = await donor.exportBytes(id);
  expect(cover(await workbook(bytes), "평가 종류").text).toBe("수시");
  return bytes;
}

export async function chooseUpload(p: Page, bytes: Buffer) {
  await button(p, /^쓰던 서식이 있어요/u).click();
  await p.getByTestId("start-upload").setInputFiles({ name: fileName, mimeType: xlsxMime, buffer: bytes });
}

export async function reviewUpload(p: Page) {
  await title(p, "시트·영역·열 확인").waitFor();
  return p.getByRole("combobox", { name: "이번 회차 평가 종류", exact: true });
}

/** delta_18 4항 원문. 빠지는 값의 예는 delta_21 115항. */
export const sameFormatNotice = "「같은 서식」은 위험성평가표 시트만 바꿔요. 표지와 개선대책 실행, 참여 기록 같은 다른 시트는 올린 파일 그대로예요. 모두 맞추려면 「기본 서식」으로 받아 주세요. 대신 올린 파일에만 적은 값(확인자 등)은 빠져요.";
export const coverFields = { personInCharge: "QA 표지 담당", conductedFrom: "2026-12-10", conductedTo: "2026-12-12" };
export const hazard = "QA 이송 중 손 끼임";

export async function standardExcel(assessmentType = "initial") {
  const f = fixture();
  const { cycle } = await f.post("cycles", { assessmentType, cycleLabel: "QA 파일 원본" });
  const id = (cycle as { id: string }).id;
  await f.record(id, coverFields);
  const row = await f.post("assessments", { cycleId: id, fields: {
    process: "QA 가공", task: "QA 이송", hazard, controlMeasure: "QA 방호판", owner: "QA 원래 담당", due: "2027-01-10",
  }, scale: { riskLevel: "중" } });
  expect((await f.write("assessments/" + row.assessmentId, { acceptable: "unacceptable" }, "PATCH")).status).toBe(200);
  return f.exportBytes(id);
}

export async function openGeneral(f: Awaited<ReturnType<ReturnType<typeof browserTests>>>, id: string) {
  await start(f.p);
  const select = f.p.getByRole("combobox", { name: /^(회차|평가표)$/u });
  const stored = disclosure(f.p, "저장한 평가표 열기");
  await select.or(stored).first().waitFor();
  if (!(await select.isVisible())) await stored.click();
  await select.selectOption(id);
  await expect.poll(() => (f.calls("assessments", "GET").at(-1)?.reply.cycle as { id?: string } | undefined)?.id).toBe(id);
}
