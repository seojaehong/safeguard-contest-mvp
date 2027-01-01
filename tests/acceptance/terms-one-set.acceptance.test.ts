import { randomUUID } from "node:crypto";
import { Workbook } from "exceljs";
import { expect, it } from "vitest";
import { artifactPath } from "@/lib/risk-v0/file-store";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import type { SheetDecision, SheetProposal } from "@/lib/risk-v0/proposal";
import type { QualityFinding } from "@/lib/risk-v0/quality";
import { TARGET_LABEL } from "@/lib/risk-v0/result-view";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import { buildV0WorkbookSpec } from "@/lib/risk-v0/workbook-spec";
import { fixture, workbook } from "./helpers/delta11";
import { walkXlsxEngine } from "./helpers/delta11-xlsx-engine";
import { draftCycle } from "./helpers/delta13-upload";
import { buildV0WorkbookSpec as historicalSpec } from "./helpers/main-workbook-spec";

const meta = { siteName: "QA 창고", cycle: "QA 정기", basisAt: "2027-01-02", status: { label: "초안" } } as const;
const row: RiskV0Row & { acceptanceCondition: string } = {
  location: "가동", process: "포장", task: "운반", equipment: "운반대", hazardCategory: "기계", cause: "과적",
  accidentType: "떨어짐", hazard: "물건이 떨어져 발을 다친다", identificationMethod: "현장 확인", workerReported: true,
  currentControls: "안전화", method: "", scaleId: "three_level_v1", raw: { level: "중" }, residualRaw: { level: "하" },
  acceptable: "conditional", acceptanceCondition: "출입 통제 시", controlMeasure: "난간 설치", controlStage: "engineering",
  legalRequirement: "QA 근거", interimMeasure: "출입 통제", owner: "김담당", due: "2027-01-09", completedDate: "2027-01-08",
  verificationChecker: "박확인", verificationDate: "2027-01-10", workerRepConfirmed: true,
  sourceAnchor: { fileSha256: "a".repeat(64), sheet: "QA", row: 8, cell: "C8" },
};
const methods: RiskV0Row[] = [
  row,
  { ...row, scaleId: "checklist_v1", raw: { result: "부적합" }, residualRaw: undefined },
  { ...row, scaleId: "direct_v1", raw: {}, residualRaw: undefined },
  ...(["kosha_3x3_v1", "safeclaw_5x5", "kras_5x4", "chem_4x4"] as const).map(scaleId =>
    ({ ...row, scaleId, raw: { likelihood: 2, severity: 3, riskLevel: 6 }, residualRaw: { riskLevel: 2 } })),
];
const main = "3 위험성평가표";
const names = ["0 표지·결재", "1 판단기준·허용수준", "2 사전조사", main, "4 개선대책 실행", "5 참여 기록", "6 공유 기록", "7 회의·결정"];
const engine = walkXlsxEngine();

async function make(spec: XlsxSpec) {
  const { files, scope } = fixture();
  const path = artifactPath(scope, randomUUID(), randomUUID(), "xlsx");
  const outputUrl = (await files.store.signUpload(path)).url;
  await engine.worker(files, [])({ op: "xlsx.make", args: { spec }, outputUrl });
  return Buffer.from(files.get((await files.store.signDownload(path)).url));
}

// Keep the data and layout identical. Set legacy labels by column key, independently of the current labels.
function previous(rows: RiskV0Row[]) {
  const spec = buildV0WorkbookSpec(meta, rows);
  const action = spec.sheets[4];
  action.name = "4 감소대책 실행";
  action.title = "감소대책 실행";
  const labels: Record<string, string> = {
    accidentType: "사고유형", controlMeasure: "감소대책", acceptable: "허용 여부", due: "예정일", completedDate: "완료일",
    "residual:level": "개선 후 판단 단계", "residual:riskLevel": "개선 후 위험성 수준",
  };
  for (const sheet of spec.sheets) for (const column of sheet.columns) {
    if (labels[column.key]) column.header = labels[column.key];
  }
  for (const line of spec.sheets[1].rows ?? []) {
    if (line.rule === "값 없음(허용 가능 여부만)") line.rule = "값 없음(허용 여부만)";
  }
  return spec;
}

async function upload(bytes: Buffer) {
  const f = fixture(), cycleId = await draftCycle(f, "QA 재업로드"), fileName = "QA.xlsx";
  const up = await f.post("uploads", { cycleId, fileName }, 200);
  f.files.put((up.upload as { url: string }).url, bytes);
  const source = await f.post("sources", { cycleId, fileName, path: up.path });
  const proposals = source.proposals as SheetProposal[], decisions = source.sheetDecisions as SheetDecision[];
  async function save(sheet: string) {
    const { binding } = proposals.find(item => item.sheet === sheet)!;
    await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
      sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: decisions });
    return f.rows(cycleId);
  }
  return { source, proposals, decisions, save, f, cycleId };
}

function standard(result: Awaited<ReturnType<typeof upload>>) {
  expect.soft(result.source.standard, "업로드 응답의 표준 서식 표시").toBe(true);
  expect.soft(result.decisions.map(d => d.status)).toEqual(names.map(name => name === main ? "adopted" : "excluded"));
  expect(result.decisions[3].name).toBe(main);
}

const cases = [...methods.map(item => ({ label: item.scaleId, rows: [item] })), {
  label: "혼합", rows: [row, { ...methods[3], hazard: "바닥에서 미끄러진다", owner: "이담당", acceptable: "acceptable" as const }],
}];

it.each(cases)("$label 기본 엑셀의 모든 시트에서 새 이름을 쓰고, 3번과 4번의 개선 계획을 구분한다", async ({ rows }) => {
  const spec = buildV0WorkbookSpec(meta, rows);
  const book = await workbook(await make(spec));
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(names);
  const old = /감소\s*대책|허용\s*여부|사고\s*유형|완료\s*예정일/u;
  for (const sheet of book.worksheets) {
    sheet.eachRow(line => line.eachCell(cell => expect(cell.text, sheet.name + " " + cell.address).not.toMatch(old)));
  }
  const survey = book.worksheets[2], table = book.worksheets[3], action = book.worksheets[4];
  const header = (sheet: typeof table, offset = 0) => {
    const head = sheet.getRows(1, sheet.rowCount)!.find(r => r.getCell(1).text === "번호")!;
    return Array.from({ length: sheet.columnCount }, (_, i) => sheet.getCell(head.number + offset, i + 1).text);
  };
  expect(header(survey)).toContain("재해형태");
  const upper = header(table), plan = upper.indexOf("개선 계획"), lower = header(table, 1);
  expect(lower).toEqual(expect.arrayContaining(["허용 가능 여부", "개선대책"]));
  const levelled = rows.some(r => !["direct_v1", "checklist_v1"].includes(r.scaleId));
  const expected = ["담당", "예정일", "완료일", ...(levelled ? ["개선 후 위험성"] : [])];
  expect(upper.filter(h => h === "개선 계획")).toHaveLength(expected.length);
  expect(lower.slice(plan, plan + expected.length)).toEqual(expected);
  expect(action.getCell("A1").text).toBe("개선대책 실행");
  const actions = header(action);
  expect(actions).toEqual(expect.arrayContaining(["개선대책", "개선 예정일", "개선 완료일"]));
  expect(actions).not.toContain("예정일");
  expect(actions).not.toContain("완료일");
  if (levelled && rows.length === 1) expect(actions.filter(h => h.startsWith("개선 후"))).toEqual(["개선 후 위험성"]);
});

it.each(cases)("$label 새 엑셀과 옛 이름 엑셀을 다시 올리면 전 열의 연결과 저장된 값이 같다", async ({ rows }) => {
  const spec = buildV0WorkbookSpec(meta, rows);
  const current = await upload(await make(spec)), legacy = await upload(await make(previous(rows)));
  standard(current);
  standard(legacy);
  expect(legacy.decisions[4].name).toBe("4 감소대책 실행");
  const mapping = (items: SheetProposal[]) => items.map(({ binding, rows }) => ({
    headerRows: binding.headerRows, adopted: rows.adopted, columns: binding.columns.map(({ col, target }) => [col, target]),
  }));
  expect(mapping(current.proposals)).toEqual(mapping(legacy.proposals));
  for (const i of [2, 3, 4]) {
    const columns = current.proposals[i].binding.columns;
    expect(columns.map(c => c.header.split(" / ").at(-1))).toEqual(spec.sheets[i].columns.map(c => c.header));
  }
  const read = (items: SheetProposal[], index: number, header: string) =>
    items[index].binding.columns.find(c => c.header.split(" / ").at(-1) === header)?.target;
  expect(read(current.proposals, 2, "재해형태")).toBe("field:accidentType");
  expect(read(current.proposals, 3, "허용 가능 여부")).toBe("acceptable");
  expect(read(legacy.proposals, 3, "허용 여부")).toBe("acceptable");
  expect(read(legacy.proposals, 3, "감소대책")).toBe("field:controlMeasure");
  expect(read(current.proposals, 3, "개선대책")).toBe("field:controlMeasure");
  expect(read(current.proposals, 4, "개선대책")).toBe("field:controlMeasure");
  expect(read(current.proposals, 4, "개선 예정일")).toBe("field:due");
  expect(read(current.proposals, 4, "개선 완료일")).toBe("field:completedDate");
  const saved = await current.save(main), before = await legacy.save(main);
  const values = (items: typeof saved) => items.map(({ fields, scale, acceptable }) => ({ fields, scale, acceptable }));
  expect(values(saved)).toEqual(values(before));
  expect(saved.map(r => [r.fields.hazard, r.fields.controlMeasure, r.fields.owner, r.fields.due, r.fields.completedDate, r.acceptable]))
    .toEqual(rows.map(r => [r.hazard, r.controlMeasure, r.owner, r.due, r.completedDate, r.acceptable]));
  for (const { f, cycleId } of [current, legacy]) {
    expect((await f.get("assessments", cycleId)).body.bindings).toMatchObject([{ sheet: main, standard: true }]);
  }
});

it("과거 기준판(b85723db5)의 한 줄 머리글 엑셀도 위험성평가표만 채택하고 위험요인·개선대책·허용 가능 여부를 그대로 저장한다", async () => {
  const legacy = await upload(await make(historicalSpec(meta, [row])));
  expect(legacy.decisions.map(d => d.name)).toEqual(names.map((name, i) => i === 4 ? "4 감소대책 실행" : name));
  expect(legacy.decisions.filter(d => d.status === "adopted").map(d => d.name)).toEqual([main]);
  expect(await legacy.save(main)).toMatchObject([{ fields: { hazard: row.hazard, controlMeasure: row.controlMeasure }, acceptable: row.acceptable }]);
});

it("고객이 적은 옛 머리글은 같은 서식에서 그대로 두고 수정한 대책만 반영한다", async () => {
  const original = new Workbook(), sheet = original.addWorksheet("사내 평가표");
  const headers = ["공정", "위험요인", "사고유형", "허용 여부", "감소대책", "완료 예정일", "완료일", "사내 비고"];
  const data = [row.process, row.hazard, row.accidentType, "불가", row.controlMeasure, row.due, row.completedDate, "보존"];
  sheet.addRows([headers, data]);
  const { f, cycleId, save } = await upload(Buffer.from(await original.xlsx.writeBuffer()));
  const saved = await save(sheet.name);
  expect(saved).toMatchObject([{ acceptable: "unacceptable", fields: { accidentType: row.accidentType, controlMeasure: row.controlMeasure, due: row.due } }]);
  expect((await f.write("assessments/" + saved[0].id, { fields: { controlMeasure: "방호벽 설치" } }, "PATCH")).status).toBe(200);
  const result = await f.post("exports", { cycleId });
  const book = await workbook(Buffer.from(f.files.get((result.download as { url: string }).url)));
  const output = book.getWorksheet(sheet.name)!;
  expect(headers.map((_, i) => output.getCell(1, i + 1).text)).toEqual(headers);
  expect(output.getCell("E2").text).toBe("방호벽 설치");
  expect(output.getCell("H2").text).toBe("보존");
});

it("열 연결 화면과 원장 점검 결과는 같은 용어로 누락된 칸을 안내한다", async () => {
  expect(TARGET_LABEL["field:controlMeasure"]).toBe("개선대책");
  expect(TARGET_LABEL["field:due"]).toBe("개선 예정일");
  expect(TARGET_LABEL.acceptable).toContain("허용 가능 여부");
  const f = fixture(), cycleId = await draftCycle(f, "QA 점검");
  await f.post("assessments", { cycleId, fields: { hazard: row.hazard } });
  const quality = await f.get("quality", cycleId);
  expect(quality.status).toBe(200);
  const findings = quality.body.findings as QualityFinding[];
  expect(findings.find(item => item.ruleId === "RQ-R02")?.message).toContain("개선대책");
  expect(findings.find(item => item.ruleId === "RQ-R09")?.message).toContain("허용 가능 여부");
  for (const item of findings) expect(item.message).not.toMatch(/감소\s*대책|허용\s*여부|완료\s*예정일/u);
});
