// @vitest-environment node
import { expect, it } from "vitest";
import { toExtractResult } from "@/lib/risk-v0/extract-mapping";
import type { MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { InspectXlsxData, XlsxSpec } from "@/lib/risk-v0/office-contract";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import { classifyRows, lastRowOf, proposeSheetBinding } from "@/lib/risk-v0/sheet-binding";
import { buildV0WorkbookSpec } from "@/lib/risk-v0/workbook-spec";
import { fixture } from "./helpers/delta11";
import { walkXlsxEngine } from "./helpers/delta11-xlsx-engine";
import { draftCycle, restoreAssessment } from "./helpers/delta13-upload";
import * as main from "./helpers/main-sheet-binding";

const sheetName = "3 위험성평가표";
const required = ["번호", "위험한 상황과 결과", "현재 안전조치", "허용 가능 여부", "개선대책", "담당", "예정일", "완료일"];
/** 엔진은 주소로 파일을 넣고 꺼내기만 한다. */
const kept = new Map<string, Uint8Array>();
const files = { get: (url: string) => kept.get(url)!, put: (url: string, bytes: Uint8Array) => { kept.set(url, bytes); } } as unknown as MemoryRiskFileStore;
const engine = walkXlsxEngine();
const scales: Record<string, RiskV0Row["raw"]> = {
  three_level_v1: { level: "중" },
  checklist_v1: { result: "부적합" },
  kosha_3x3_v1: { likelihood: 2, severity: 3, riskLevel: 6 },
  safeclaw_5x5: { likelihood: 4, severity: 5, riskLevel: 20 },
  kras_5x4: { likelihood: 4, severity: 4, riskLevel: 16 },
  chem_4x4: { likelihood: 2, severity: 3, riskLevel: 6 },
  direct_v1: {},
};
type Risk = RiskV0Row & { acceptanceCondition: string };
function risk(scaleId: string, patch: Partial<Risk> = {}): Risk {
  return {
    location: "창고", process: "상자", task: "운반", equipment: "", hazardCategory: "", cause: "", accidentType: "",
    hazard: "상자가 떨어져 발을 다친다", identificationMethod: "", workerReported: null, currentControls: "안전화 착용",
    method: "", scaleId: scaleId as RiskV0Row["scaleId"], acceptable: "conditional", raw: scales[scaleId], controlMeasure: "손잡이 부착", controlStage: "engineering", sourceAnchor: { fileSha256: "a".repeat(64), sheet: "QA 원본", row: 9, cell: "D9" },
    legalRequirement: "안전보건규칙", interimMeasure: "통로 막기", owner: "김반장", due: "2027-01-07", completedDate: "2026-12-24",
    verificationChecker: "", verificationDate: "", workerRepConfirmed: null, acceptanceCondition: "분기마다 점검", ...patch,
  };
}
/** 자료의 앞 세 줄이 열 이름을 닮았다. 위험 칸이 열 이름과 글자까지 똑같은 줄은 맨 아래에서 따로 본다(delta_21 61항). 마지막 줄은 보통 자료다. */
const mixed = "척도를 섞은";
const rowsOf = (scaleId: string): Risk[] => scaleId === mixed ? ["kosha_3x3_v1", "three_level_v1"].flatMap(rowsOf) : [
  risk(scaleId, { process: "공정", task: "작업", hazard: "유해위험요인", currentControls: "현재 안전조치", controlMeasure: "감소대책", owner: "담당", location: "장소", legalRequirement: "법령 사항", interimMeasure: "잠정조치", acceptanceCondition: "허용 조건" }),
  risk(scaleId, { process: "공정명", task: "작업내용", hazard: "유해·위험요인", currentControls: "현재 안전보건조치", controlMeasure: "개선대책", owner: "담당자" }),
  risk(scaleId, { process: "공정", task: "작업", hazard: "위험한 상황: 끼임", currentControls: "현재 안전조치", controlMeasure: "감소대책", owner: "담당" }),
  risk(scaleId, { process: "공정", task: "작업", hazard: "위험요인", controlMeasure: "감소대책", owner: "담당자" }),
  // 솔 17차 1번의 자료 줄.
  risk(scaleId, { process: "제품 포장 공정", task: "포장 설비 청소", hazard: "위험 상황: 컨베이어에 손이 끼임", currentControls: "현재 조치로 주전원을 잠근 뒤 청소", controlMeasure: "추가 조치로 비상정지 장치 설치", location: "포장 작업장", legalRequirement: "산업안전보건법령 안전기준" }),
  risk(scaleId),
];
const specOf = (rows: Risk[]) => buildV0WorkbookSpec({ siteName: "QA 창고", cycle: "QA 정기", basisAt: "2026-12-24", status: { label: "초안" } }, rows);
type Sheet = NonNullable<XlsxSpec["sheets"]>[number];
async function reread(scaleId: string, change: (sheet: Sheet) => void = () => {}, rows = rowsOf(scaleId)) {
  const spec = specOf(rows);
  const sheet = spec.sheets.find(item => item.name === sheetName)!;
  // 열을 바꾸면 선택 목록의 자리도 달라지므로 이 시험에서는 목록을 뺀다.
  delete (sheet as { validations?: unknown }).validations;
  change(sheet);
  const url = "http://127.0.0.1/mem/" + crypto.randomUUID(), run = engine.worker(files, []);
  await run({ op: "xlsx.make", outputUrl: url, args: { spec } } as unknown as Parameters<typeof run>[0]);
  const info = (await run<InspectXlsxData>({ op: "xlsx.inspect", inputUrl: url })).data.sheets.find(item => item.name === sheet.name)!;
  const data = toExtractResult(await run({ op: "xlsx.extract", inputUrl: url, args: { sheet: sheet.name, headerRow: 1, maxRows: 10000 } }) as Parameters<typeof toExtractResult>[0]).data;
  const binding = proposeSheetBinding(info, data);
  const adopted = classifyRows(data, binding, lastRowOf(info, data), info.merges ?? []).adopted;
  const col = binding.columns.find(column => column.target === "field:hazard")?.col;
  const hazards = adopted.map(n => Object.values(data.rows.find(row => row.rowNumber === n)!.cells).find(cell => cell.cell === col + String(n))?.raw);
  return { rows, info, data, bytes: kept.get(url)!, adopted, binding, hazards, headers: binding.columns.map(column => column.header.split(" / ").at(-1)) };
}
/** 척도마다 기본 서식에 나오는 열 이름 가운데 지워 볼 것 전부. 두 열은 49항이 우리 서식을 알아보는 열이라 뺀다. */
const erasable = (scaleId: string) => specOf(rowsOf(scaleId)).sheets.find(item => item.name === sheetName)!.columns
  .map(column => column.header).filter(header => !["위험한 상황과 결과", "개선대책"].includes(header));

it.each(Object.keys(scales))("delta 21 §49 · %s 기본 서식을 그대로 다시 읽으면 열 이름을 닮은 자료 행도 모두 자료다", async scaleId => {
  const { rows, hazards, binding, headers } = await reread(scaleId);
  expect(headers).toEqual(expect.arrayContaining(required));
  expect(binding.headerRows).toHaveLength(2);
  expect(hazards).toEqual(rows.map(row => row.hazard));
});

it.each(Object.keys(scales).flatMap(scaleId => erasable(scaleId).map(gone => ({ scaleId, gone }))))(
  "delta 21 §49 · $scaleId 기본 서식에서 「$gone」 열을 빼고 올려도 자료 행이 빠지지 않는다", async ({ scaleId, gone }) => {
    const { rows, hazards, headers } = await reread(scaleId, sheet => {
      sheet.columns = sheet.columns.filter(column => column.header !== gone);
      for (const row of sheet.rows ?? []) for (const key of Object.keys(row)) if (!sheet.columns.some(column => column.key === key)) delete row[key];
    });
    expect(headers).not.toContain(gone);
    expect(hazards).toEqual(rows.map(row => row.hazard));
  });

it.each(Object.keys(scales).flatMap(scaleId => [["맨 앞", 0], ["가운데", 4], ["맨 뒤", 99]].flatMap(([where, at]) =>
  ["사내 메모", "담당 부서"].map(header => ({ scaleId, where, at: at as number, header })))))(
  "delta 21 §49 · $scaleId 기본 서식의 $where에 「$header」 열을 더해 올려도 자료 행이 빠지지 않는다", async ({ scaleId, at, header }) => {
    const { rows, hazards, headers } = await reread(scaleId, sheet => {
      sheet.columns.splice(at, 0, { key: "extra", header, width: 10 });
      for (const row of sheet.rows ?? []) row.extra = header;
    });
    expect(headers).toContain(header);
    expect(hazards).toEqual(rows.map(row => row.hazard));
  });

it("delta 21 §49 · 척도를 섞어 「방법」 열이 있는 기본 서식도, 그 열을 뺀 서식도 자료 행이 빠지지 않는다", async () => {
  const whole = await reread(mixed);
  expect(whole.headers).toContain("방법");
  expect(whole.hazards).toEqual(whole.rows.map(row => row.hazard));
  const less = await reread(mixed, sheet => {
    sheet.columns = sheet.columns.filter(column => column.key !== "method");
    for (const row of sheet.rows ?? []) delete row.method;
  });
  expect(less.headers).not.toContain("방법");
  expect(less.hazards).toEqual(less.rows.map(row => row.hazard));
});

it("delta 21 §49 · 열 이름을 닮은 위험을 적은 평가표를 받아 다른 회차에 올리면 같은 줄이 모두 저장된다", async () => {
  const f = fixture(), first = await draftCycle(f, "QA 원본"), second = await draftCycle(f, "QA 다시 올림");
  const wanted = [["공정", "작업", "위험요인", "감소대책", "담당자"], ["공정명", "작업내용", "유해위험요인", "개선대책", "담당"], ["상자", "운반", "상자가 떨어진다", "손잡이 부착", "김반장"]];
  for (const [process, task, hazard, controlMeasure, owner] of wanted) await f.post("assessments", { cycleId: first, fields: { process, task, hazard, controlMeasure, owner, due: "2027-01-10" }, scale: { riskLevel: "중" } });
  const { rows } = await restoreAssessment(f, second, await f.exportBytes(first));
  expect(rows.map(({ fields }) => [fields.process, fields.task, fields.hazard, fields.controlMeasure, fields.owner])).toEqual(wanted);
});

it("delta 21 §49 · 지울 열에 번호부터 원문 위치까지 모두 들어 있다", () => {
  for (const scaleId of Object.keys(scales)) expect(erasable(scaleId)).toEqual(expect.arrayContaining(
    ["번호", "공정", "작업", "현재 안전조치", "허용 가능 여부", "담당", "예정일", "완료일", "장소", "대책 단계", "법령 사항", "잠정조치", "허용 조건", "원문 위치"]));
});

it.each(["번호", "완료일"])("delta 21 §49 · 솔 17차 재현: 체크리스트 기본 엑셀에서 「%s」 열을 지워 올리고 그대로 저장하면 모든 줄과 담당이 남는다", async gone => {
  const { rows, bytes } = await reread("checklist_v1", sheet => {
    sheet.columns = sheet.columns.filter(column => column.header !== gone);
    for (const row of sheet.rows ?? []) for (const key of Object.keys(row)) if (!sheet.columns.some(column => column.key === key)) delete row[key];
  });
  const f = fixture(), cycleId = await draftCycle(f, "QA 지운 열");
  const up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, Buffer.from(bytes));
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { columns: { col: string; target: string }[] } }[]).find(item => item.sheet === sheetName)!;
  await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions });
  expect((await f.rows(cycleId)).map(row => [row.fields.hazard, row.fields.controlMeasure, row.fields.owner])).toEqual(rows.map(row => [row.hazard, row.controlMeasure, row.owner]));
});

it.each(Object.keys(scales).flatMap(scaleId => ["평가표", "3 위험성평가표 (2)", "위험성평가표"].map(name => ({ scaleId, name }))))(
  "delta 21 §49 · $scaleId 기본 서식의 시트 이름을 「$name」로 바꾸면 운영과 같은 머리행과 자료 행을 고른다", async ({ scaleId, name }) => {
    const { info, data, binding, adopted } = await reread(scaleId, sheet => { sheet.name = name; });
    expect(info.name).toBe(name);
    const expected = main.proposeSheetBinding(info, data);
    expect({ headerRows: binding.headerRows, dataStartRow: binding.dataStartRow, adopted }).toEqual({
      headerRows: expected.headerRows, dataStartRow: expected.dataStartRow,
      adopted: main.classifyRows(data, expected, main.lastRowOf(info, data), info.merges ?? []).adopted });
  });

// 위험 칸이 「위험한 상황과 결과」와 글자까지 똑같은 줄. 60항에서는 기존 한계였고 61항부터는 이 줄도 자료다.
it.each(Object.keys(scales).flatMap(scaleId => ["", ...erasable(scaleId)].map(gone => ({ scaleId, gone }))))(
  "delta 21 §61 · $scaleId 위험 칸이 열 이름과 똑같은 줄이 있어도 자료 행이 빠지지 않는다 (지운 열=$gone)", async ({ scaleId, gone }) => {
    const same = risk(scaleId, { process: "공정", task: "작업", hazard: "위험한 상황과 결과", currentControls: "현재 안전조치", controlMeasure: "감소대책", owner: "담당", location: "장소", legalRequirement: "법령 사항", interimMeasure: "잠정조치", acceptanceCondition: "허용 조건" }), usual = risk(scaleId);
    for (const rows of [[same, usual], [usual, same, usual], [usual, same]]) {
      const { binding, hazards } = await reread(scaleId, sheet => {
        sheet.columns = sheet.columns.filter(column => column.header !== gone);
        for (const row of sheet.rows ?? []) for (const key of Object.keys(row)) if (!sheet.columns.some(column => column.key === key)) delete row[key];
      }, rows);
      expect(binding.headerRows).toHaveLength(2);
      expect(hazards).toEqual(rows.map(row => row.hazard));
    }
  });
