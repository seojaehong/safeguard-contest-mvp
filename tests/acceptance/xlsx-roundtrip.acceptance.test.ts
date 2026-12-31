import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { AssessmentRow, ScaleRow } from "@/lib/risk-v0/ledger-store";
import type {
  ExtractedXlsxCell, ExtractXlsxRowsResult, FillValue, XlsxSpec, XlsxSpecSheet,
} from "@/lib/risk-v0/office-contract";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import { gradeFor, specFromRow } from "@/lib/risk-v0/scale-spec";
import { buildRowDrafts, classifyRows, proposeSheetBinding, type TargetKey } from "@/lib/risk-v0/sheet-binding";
import { buildV0WorkbookSpec, type V0WorkbookMeta } from "@/lib/risk-v0/workbook-spec";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo, type FakeWorkbook } from "../helpers/risk-ledger-fakes";

const meta: V0WorkbookMeta = {
  siteName: "합성 물류센터", cycle: "정기 합성 평가", basisAt: "2026-12-23", status: { label: "초안" },
};
const assessmentName = "3 위험성평가표";
const surveyName = "2 사전조사";
const sha256 = "a".repeat(64);

function risk(patch: Partial<RiskV0Row> = {}): RiskV0Row {
  return {
    location: "", process: "", task: "상자 운반", equipment: "", hazardCategory: "", cause: "",
    accidentType: "", hazard: "상자가 손에서 떨어져 발을 다친다", identificationMethod: "",
    workerReported: null, currentControls: "", method: "3단계 판단", scaleId: "three_level_v1",
    acceptable: "conditional", raw: { level: "중" }, controlMeasure: "상자 손잡이 부착", controlStage: null,
    legalRequirement: "", interimMeasure: "", owner: "", due: "", completedDate: "",
    verificationChecker: "", verificationDate: "", workerRepConfirmed: null, ...patch,
  };
}

// Optional keys are read from the public workbook contract. The intersection also lets
// this suite compile against the older service types before those keys were added.
type ReportSheet = XlsxSpecSheet & {
  style?: "report";
  info?: { label: string; value: string }[];
  notes?: string[];
};
type ReportColumn = XlsxSpecSheet["columns"][number] & { group?: string };

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + (n - 1) % 26) + name;
  }
  return name;
}

/** Only the worker's row/merge transport. Header selection, binding and row adoption use the service. */
function asExtract(sheet: ReportSheet) {
  const columns: ReportColumn[] = sheet.columns;
  const width = columns.length;
  const lastCol = columnName(width - 1);
  const grid: FillValue[][] = [];
  const merges = [...(sheet.merges ?? [])];
  const mergedFrom = new Map<string, string>();
  function merge(firstCol: number, firstRow: number, endCol: number, endRow: number) {
    if (firstCol === endCol && firstRow === endRow) return;
    merges.push(`${columnName(firstCol)}${firstRow}:${columnName(endCol)}${endRow}`);
  }
  if (sheet.title) {
    grid.push([sheet.title]);
    merge(0, 1, width - 1, 1);
  }
  for (const { label, value } of sheet.info ?? []) {
    grid.push(width === 1 ? [`${label}: ${value}`] : [label, value]);
    if (width > 1) merge(1, grid.length, width - 1, grid.length);
  }
  grid.push(...(sheet.headerRows ?? []));
  const groupRow = columns.some(column => column.group) ? grid.length + 1 : null;
  if (groupRow !== null) {
    const cells: FillValue[] = [];
    for (let i = 0; i < width;) {
      const col = columns[i];
      if (!col.group) {
        cells[i] = col.header;
        merge(i, groupRow, i, groupRow + 1);
        i++;
      } else {
        const start = i++;
        cells[start] = col.group;
        while (i < width && columns[i].group === col.group) i++;
        merge(start, groupRow, i - 1, groupRow);
      }
    }
    grid.push(cells);
  }
  grid.push(columns.map(col => groupRow !== null && !col.group ? null : col.header));
  const firstDataRow = grid.length + 1;
  for (const row of sheet.rows ?? []) grid.push(columns.map(col => row[col.key] ?? null));
  if (sheet.notes?.length) {
    grid.push([]);
    for (const note of sheet.notes) {
      grid.push([note]);
      merge(0, grid.length, width - 1, grid.length);
    }
  }

  const addresses = columns.map((_, index) => columnName(index));
  for (const range of merges) {
    const bounds = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(range);
    if (!bounds) throw new Error(`합성 표의 병합 주소 오류: ${range}`);
    const [, left, top, right, bottom] = bounds;
    for (let row = Number(top); row <= Number(bottom); row++) {
      for (const col of addresses.slice(addresses.indexOf(left), addresses.indexOf(right) + 1)) {
        if (col !== left || row !== Number(top)) mergedFrom.set(`${col}${row}`, `${left}${top}`);
      }
    }
  }

  const headers = addresses.map((col, i) => {
    const candidate = mergedFrom.has(`${col}1`) ? col : String(grid[0][i] ?? "").trim() || col;
    return columns.slice(0, i).some((_, j) => !mergedFrom.has(`${addresses[j]}1`) && grid[0][j] === candidate)
      ? `${candidate}#${col}` : candidate;
  });
  const extract: ExtractXlsxRowsResult = {
    ok: true, sheet: sheet.name, headers, warnings: [],
    rows: grid.flatMap((values, i) => {
      const rowNumber = i + 1;
      if (rowNumber === 1 || !addresses.some((col, c) => !mergedFrom.has(`${col}${rowNumber}`) && values[c] != null)) {
        return [];
      }
      const cells = Object.fromEntries(addresses.map((col, c) => {
        const cell = `${col}${rowNumber}`;
        const master = mergedFrom.get(cell);
        const raw = master
          ? grid[Number(master.match(/\d+$/)?.[0]) - 1]?.[addresses.indexOf(master.replace(/\d+$/, ""))] ?? null
          : values[c] ?? null;
        const extracted: ExtractedXlsxCell = master ? { cell, raw, mergedFrom: master } : { cell, raw };
        return [headers[c], extracted];
      }));
      return [{ rowNumber, cells }];
    }),
  };
  return { extract, info: sheetInfo(sheet.name, `A1:${lastCol}${grid.length}`, { merges }), firstDataRow, groupRow };
}

function getSheet(spec: XlsxSpec, name: string): ReportSheet {
  const found = spec.sheets.find(sheet => sheet.name === name);
  if (!found) throw new Error(`시트가 없습니다: ${name}`);
  return found;
}

function readAssessment(input: readonly RiskV0Row[]) {
  const spec = buildV0WorkbookSpec(meta, input);
  const sheet = getSheet(spec, assessmentName);
  const transport = asExtract(sheet);
  const { info, extract } = transport;
  const binding = proposeSheetBinding(info, extract);
  const classified = classifyRows(extract, binding, Number(info.dims.match(/\d+$/)?.[0]), info.merges);
  const drafts = buildRowDrafts(extract, binding, { fileSha256: sha256, adoptedRows: classified.adopted });
  return { sheet, binding, classified, drafts, ...transport };
}

const userId = "00000000-0000-4000-8000-0000000000aa";
const scope = {
  organizationId: "00000000-0000-4000-8000-00000000a001",
  siteId: "00000000-0000-4000-8000-00000000a002",
};

async function ledgerFixture() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [{ id: scope.organizationId, name: "합성 조직", owner_id: userId }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: meta.siteName }],
  );
  const service = createLedgerService({
    store: ledger.store, scopeReader: ledger.reader, files: mem.store, runJob: fakeWorker(mem),
    today: () => meta.basisAt, newId: randomUUID,
  });
  const { cycle } = await service.createCycle(userId, scope, { cycleLabel: meta.cycle, assessmentType: "regular" });
  return { mem, ledger, service, cycleId: cycle.id };
}

describe("SafeClaw 표준 엑셀 만들기 → 판독", () => {
  it("S1 머리 낱말로 가득한 첫 자료행을 포함해 125행의 순서와 값을 보존한다", () => {
    const keywords = "위험요인 현재 조치 담당자 예정일";
    const input = Array.from({ length: 125 }, (_, index) => {
      const tag = `합성 ${index + 1}번`;
      const text = (field: string) => index === 0 ? `${keywords} ${field} ${tag}` : `${field} ${tag}`;
      return { ...risk({
        location: text("장소"), process: text("공정"), task: text("작업"), hazard: text("위험"),
        currentControls: text("조치"), controlMeasure: text("대책"), owner: text("담당"),
        due: text("기한"), completedDate: text("완료"), legalRequirement: text("관련 규정"),
        interimMeasure: text("잠정"),
      }), acceptanceCondition: text("허용 조건") };
    });
    const { binding, classified, drafts, extract, firstDataRow, groupRow, info } = readAssessment(input);
    expect(groupRow).toBe(firstDataRow - 2);
    expect(info.merges.some(range => /^([A-Z]+)\d+:\1\d+$/.test(range))).toBe(true);
    expect(binding.headerRows).toEqual([firstDataRow - 2, firstDataRow - 1]);
    expect(binding.dataStartRow).toBe(firstDataRow);
    expect(binding.dataEndRow).toBe(firstDataRow + 124);
    expect(classified.adopted).toEqual(input.map((_, i) => firstDataRow + i));
    const fields = [
      "location", "process", "task", "hazard", "currentControls", "controlMeasure",
      "owner", "due", "completedDate", "legalRequirement", "interimMeasure",
    ] as const;
    // delta_21 37항: 저절로는 연결하지 않고, 사람이 고르면 첫 자료행까지 그대로 들어간다.
    const condition = (column: { header: string }) => column.header === "허용 조건";
    expect(binding.columns.filter(condition).map(column => column.target)).toEqual(["unbound"]);
    expect(drafts.map(draft => draft.fields.acceptanceCondition ?? "")).toEqual(input.map(() => ""));
    const picked = buildRowDrafts(extract, { ...binding, columns: binding.columns.map(column =>
      condition(column) ? { ...column, target: "field:acceptanceCondition" as TargetKey } : column) }, { fileSha256: sha256, adoptedRows: classified.adopted });
    expect(picked.map(draft => ({
      fields: fields.map(key => draft.fields[key]), level: draft.scale.riskLevel, acceptable: draft.acceptable,
      acceptanceCondition: draft.fields.acceptanceCondition,
    }))).toEqual(input.map(row => ({
      fields: fields.map(key => row[key]), level: row.raw.level, acceptable: row.acceptable,
      acceptanceCondition: row.acceptanceCondition,
    })));
  });

  it("S1 외부 한 줄 머리 표의 머리행·열 바인딩·행·원값은 종전과 같다", () => {
    const headers = ["공정", "작업", "위험요인", "현재 조치", "위험성", "감소대책", "담당자", "예정일"];
    const values = [
      ["절단", "판재 이동", "손 끼임", "방호판", 0, "지그 설치", "반장", "2026-12-24"],
      ["포장", "박스 이동", "발등 충돌", "안전화", "상", "운반대 도입", "관리자", "2026-12-25"],
    ];
    const extract: ExtractXlsxRowsResult = {
      ok: true, sheet: "협력사 한 줄 서식", headers, warnings: [],
      rows: values.map((valuesInRow, i) => ({
        rowNumber: i + 2,
        cells: Object.fromEntries(headers.map((header, j) => [header, { cell: `${columnName(j)}${i + 2}`, raw: valuesInRow[j] }])),
      })),
    };
    const info = sheetInfo("협력사 한 줄 서식", "A1:H3");
    const binding = proposeSheetBinding(info, extract);
    expect(binding.headerRows).toEqual([1]);
    expect([binding.dataStartRow, binding.dataEndRow, binding.idColumn]).toEqual([2, 3, null]);
    const targets: TargetKey[] = [
      "field:process", "field:task", "field:hazard", "field:currentControls", "scale:riskLevel",
      "field:controlMeasure", "field:owner", "field:due",
    ];
    expect(binding.columns).toEqual(headers.map((header, i) => ({ col: columnName(i), header, target: targets[i] })));
    const { adopted } = classifyRows(extract, binding, 3, info.merges);
    expect(adopted).toEqual([2, 3]);
    const drafts = buildRowDrafts(extract, binding, { fileSha256: sha256, adoptedRows: adopted });
    expect(drafts.map(draft => Object.values(draft.cells).map(cell => cell.raw))).toEqual(values);
    expect(drafts.map(draft => draft.scale.riskLevel)).toEqual([0, "상"]);
  });

  it("S2 감소대책이 모두 비어도 업로드 시 사전조사 대신 표준 평가표를 채택한다", async () => {
    const input = [
      risk({ controlMeasure: "", process: "집품", location: "통로 A", hazard: "미끄러짐" }),
      risk({ controlMeasure: "", process: "출고", location: "통로 B", hazard: "발등 충돌" }),
    ];
    const spec = buildV0WorkbookSpec(meta, input);
    const book: FakeWorkbook = { sheets: [], extracts: {} };
    for (const sheet of spec.sheets) {
      const { info, extract } = asExtract(sheet);
      book.sheets.push(info);
      book.extracts[sheet.name] = extract;
    }
    const { mem, service, cycleId } = await ledgerFixture();
    const fileName = "받은 표준 서식.xlsx";
    const { path, upload } = await service.createUpload(userId, scope, { cycleId, fileName });
    mem.put(upload.url, encodeWorkbook(book));
    const source = await service.registerSource(userId, scope, { cycleId, path, fileName });

    expect(source.proposals.find(p => p.sheet === surveyName)?.rows.adopted).toHaveLength(2);
    expect(source.sheetDecisions.filter(d => d.status === "adopted").map(d => d.name)).toEqual([assessmentName]);
    const proposal = source.proposals.find(p => p.sheet === assessmentName);
    if (!proposal) throw new Error("평가표 판독 제안이 없습니다");
    const drafts = buildRowDrafts(book.extracts[assessmentName], proposal.binding, {
      fileSha256: source.sourceFile.sha256, adoptedRows: proposal.rows.adopted,
    });
    expect(drafts.map(draft => [draft.fields.hazard, draft.fields.controlMeasure ?? ""])).toEqual(
      input.map(row => [row.hazard, row.controlMeasure]),
    );
  });

  it("S3 공정만·작업만·둘 다인 행을 별개 열로 읽고 공정이 전부 빈 경우에만 공정 열을 뺀다", () => {
    const input = [
      risk({ process: "분류 공정", task: "" }),
      risk({ process: "", task: "상자 표시" }),
      risk({ process: "출고 공정", task: "운반대 고정" }),
    ];
    const mixed = readAssessment(input);
    const workColumns = (mixed.sheet.columns as ReportColumn[]).filter(col => col.group === "작업");
    expect(workColumns).toHaveLength(2);
    expect(mixed.drafts.map(draft => [draft.fields.process, draft.fields.task])).toEqual(
      input.map(row => [row.process, row.task]),
    );
    expect(workColumns.map(col => mixed.sheet.rows?.map(row => row[col.key] ?? ""))).toEqual([
      input.map(row => row.process), input.map(row => row.task),
    ]);

    const processOnly = readAssessment([input[0]]);
    expect(processOnly.drafts.map(draft => [draft.fields.process, draft.fields.task ?? ""])).toEqual([["분류 공정", ""]]);

    const taskOnly = readAssessment([input[1]]);
    expect(taskOnly.sheet.columns.filter(col => /공정/.test(col.header))).toEqual([]);
    expect(taskOnly.binding.columns.filter(col => col.target === "field:process")).toEqual([]);
    expect(taskOnly.drafts.map(draft => [draft.fields.process ?? "", draft.fields.task])).toEqual([["", "상자 표시"]]);
  });

  it.each([
    { scaleId: "three_level_v1", raw: { level: "중" } },
    { scaleId: "kosha_3x3_v1", raw: { likelihood: 2, severity: 3, riskLevel: 6 } },
    { scaleId: "safeclaw_5x5", raw: { likelihood: 4, severity: 5, riskLevel: 20 } },
  ] as const)("S3 $scaleId 기본 평가표 열 너비 합은 170 이하", ({ scaleId, raw }) => {
    const { sheet, drafts } = readAssessment([risk({
      scaleId, raw, process: "출고", task: "고정", owner: "반장", due: "2026-12-24", completedDate: "2026-12-23",
    })]);
    const widths = sheet.columns.map(col => col.width ?? Number.NaN);
    expect(widths.every(width => Number.isFinite(width) && width > 0)).toBe(true);
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(170);
    expect(drafts.map(draft => [draft.fields.process, draft.fields.task])).toEqual([["출고", "고정"]]);
  });

  it("S4 계산 등급·원문 위치를 원래 위험성·장소로 연결하지 않고 0·false를 보존한다", () => {
    const blankOriginal = risk({ scaleId: "kosha_3x3_v1", raw: { likelihood: 2, severity: 3, riskLevel: null },
      sourceAnchor: { fileSha256: sha256, sheet: "협력사 평가", row: 9, cell: "D9" } });
    const { sheet, binding, drafts } = readAssessment([
      blankOriginal,
      risk({ scaleId: "kosha_3x3_v1", raw: { likelihood: 0, severity: false, riskLevel: "원문 위험 판정" } }),
    ]);
    const grade = sheet.columns.findIndex(col => col.header.includes("(참고)"));
    const source = sheet.columns.findIndex(col => col.header === "원문 위치");
    expect(grade).toBeGreaterThanOrEqual(0);
    expect(source).toBeGreaterThanOrEqual(0);
    const gradeCol = columnName(grade);
    const sourceCol = columnName(source);
    expect(binding.columns.find(col => col.col === gradeCol)?.target).toBe("unbound");
    expect(binding.columns.find(col => col.col === sourceCol)?.target).toBe("unbound");
    expect(drafts[0].cells[gradeCol].raw).toBe("높음");
    expect(drafts[0].cells[sourceCol].raw).toBe("aaaaaaaaaaaa:협력사 평가!D9");
    expect(drafts.map(draft => [draft.scale.likelihood, draft.scale.severity, draft.scale.riskLevel, draft.fields.location ?? ""])).toEqual([
      [2, 3, null, ""], [0, false, "원문 위험 판정", ""],
    ]);

    const blankOnly = readAssessment([blankOriginal]);
    const reference = blankOnly.binding.columns.find(col => col.header.includes("(참고)"));
    if (!reference) throw new Error("모든 원값 위험성이 비어 있어도 계산 등급을 표시해야 합니다");
    expect(blankOnly.drafts.map(draft => [draft.cells[reference.col].raw, draft.scale.riskLevel])).toEqual([["높음", null]]);
  });

  it("S5 등록한 사용자 기준으로 표지·평가표·판단 기준에 같은 등급을 쓰고 원값은 그대로 읽는다", async () => {
    const { mem, ledger, service, cycleId } = await ledgerFixture();
    const scale: ScaleRow = {
      id: randomUUID(), cycle_id: cycleId, scale_key: "fixture_custom", name: "합성 현장 기준",
      method: "합성 현장 판단", formula: "sum",
      axes: [
        { key: "likelihood", label: "가능성", values: [1, 2] },
        { key: "severity", label: "중대성", values: [1, 2] },
      ],
      bands: [{ min: 2, max: 2, grade: "주의" }, { min: 3, max: 4, grade: "작업 보류" }],
      grade_labels: ["주의", "작업 보류"],
      acceptable_boundary: { acceptableGrades: ["주의"] },
    };
    const expected = gradeFor(specFromRow(scale), { likelihood: 2, severity: 2 });
    expect(expected).toBe("작업 보류");
    const stored: AssessmentRow = {
      id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId, cycle_id: cycleId,
      scale_id: scale.id, hazard_id: null, source_file_id: null, anchor_sha256: null, anchor_sheet: null,
      anchor_row: null, anchor_cell: null, display_order: 1, location: "", process: "합성 공정", task: "가공",
      equipment: "", hazard_category: "", cause: "", accident_type: "", hazard_text: "모서리에 베임",
      current_controls: "", method: scale.method ?? "", acceptable: "unknown",
      raw_values: { scale: { likelihood: 2, severity: 2, riskLevel: null } }, residual_raw: null,
    };
    // 가짜 저장소는 회사·사업장으로 거른다
    ledger.tables.scales.push(Object.assign(scale, { organization_id: scope.organizationId, site_id: scope.siteId }));
    ledger.tables.assessments.push(stored);
    const { download } = await service.exportStandardWorkbook(userId, scope, { cycleId, siteName: meta.siteName });
    const { spec } = JSON.parse(new TextDecoder().decode(mem.get(download.url))) as { spec: XlsxSpec };
    const cover = getSheet(spec, "0 표지·결재");
    expect(cover.info?.find(item => item.label === "위험 수")?.value).toMatch(/작업 보류\s*1(?:건|\b|\s|$)/);
    const criteria = getSheet(spec, "1 판단기준·허용수준");
    const criteriaLines = (criteria.rows ?? []).map(row => criteria.columns.map(col => String(row[col.key] ?? "")).join(" · "));
    expect(criteriaLines.some(line => line.includes(scale.method ?? "") && line.includes("작업 보류"))).toBe(true);

    const sheet = getSheet(spec, assessmentName);
    const { extract, info, firstDataRow } = asExtract(sheet);
    const binding = proposeSheetBinding(info, extract);
    expect(binding.dataStartRow).toBe(firstDataRow);
    const { adopted } = classifyRows(extract, binding, Number(info.dims.match(/\d+$/)?.[0]), info.merges);
    expect(adopted).toEqual([firstDataRow]);
    const [draft] = buildRowDrafts(extract, binding, { fileSha256: sha256, adoptedRows: adopted });
    const gradeCol = binding.columns.find(col => col.header.includes("(참고)"));
    if (!gradeCol) throw new Error("계산 등급(참고) 열이 없습니다");
    expect(draft.cells[gradeCol.col].raw).toBe(expected);
    expect([draft.fields.hazard, draft.scale.likelihood, draft.scale.severity, draft.scale.riskLevel]).toEqual([
      "모서리에 베임", 2, 2, null,
    ]);
  });

  it("S6 사용자가 쓴 RQ-42 품번·등록 점검 코드 문자열·외부 UUID를 글자 그대로 읽는다", () => {
    const hazard = "부품 RQ-42 교체 중 손 끼임";
    const currentControls = "RQ-R02: 공급사 재고 코드";
    const controlMeasure = "외부 작업 지시 123e4567-e89b-42d3-a456-426614174000을 확인";
    const task = "123e4567-e89b-42d3-a456-426614174001";
    const internalId = "00000000-1111-4222-8333-444444444444";
    const { extract, drafts } = readAssessment([risk({ hazard, currentControls, controlMeasure, task, hazardId: internalId })]);
    expect(drafts.map(row => [row.fields.hazard, row.fields.currentControls, row.fields.controlMeasure, row.fields.task])).toEqual([
      [hazard, currentControls, controlMeasure, task],
    ]);
    expect(JSON.stringify(extract)).not.toContain(internalId);
  });

  it("S7 위험 문장이 전부 빈 초안의 위험 열과 물리 자료행을 남긴다", () => {
    const input = [risk({ hazard: "", task: "집품" }), risk({ hazard: "", task: "포장" })];
    const sheet = getSheet(buildV0WorkbookSpec(meta, input), assessmentName);
    const { extract, info, firstDataRow } = asExtract(sheet);
    const binding = proposeSheetBinding(info, extract);
    const hazard = binding.columns.find(col => col.target === "field:hazard");
    const task = binding.columns.find(col => col.target === "field:task");
    if (!hazard || !task) throw new Error("빈 초안도 위험 열과 작업 열이 있어야 합니다");
    const rows = [firstDataRow, firstDataRow + 1];
    expect(extract.rows.filter(row => rows.includes(row.rowNumber)).map(row => [
      row.rowNumber,
      Object.values(row.cells).find(cell => cell.cell === `${hazard.col}${row.rowNumber}`)?.raw ?? "",
      Object.values(row.cells).find(cell => cell.cell === `${task.col}${row.rowNumber}`)?.raw,
    ])).toEqual(input.map((row, i) => [rows[i], row.hazard, row.task]));
  });
});
