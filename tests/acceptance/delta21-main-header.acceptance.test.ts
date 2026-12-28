// @vitest-environment node
import ExcelJS from "exceljs";
import { expect, it } from "vitest";
import { toExtractResult } from "@/lib/risk-v0/extract-mapping";
import type { MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { InspectXlsxData } from "@/lib/risk-v0/office-contract";
import * as now from "@/lib/risk-v0/sheet-binding";
import { fixture } from "./helpers/delta11";
import { walkXlsxEngine } from "./helpers/delta11-xlsx-engine";
import { draftCycle } from "./helpers/delta13-upload";
import * as main from "./helpers/main-sheet-binding";

type Cell = string | number | null;
/** merges 는 [첫 열, 첫 줄, 끝 열, 끝 줄]. 줄은 표 안에서 1부터 센다. */
type Table = { rows: Cell[][]; merges?: [number, number, number, number][] };
const sheetName = "QA 평가표";
/** 엔진은 주소로 파일을 넣고 꺼내기만 한다. */
const kept = new Map<string, Uint8Array>();
const files = { get: (url: string) => kept.get(url)!, put: (url: string, bytes: Uint8Array) => { kept.set(url, bytes); } } as unknown as MemoryRiskFileStore;
const engine = walkXlsxEngine();

const above: Record<string, Table> = {
  "없음": { rows: [] },
  "제목만": { rows: [["위험성평가표"], []] },
  "한 줄 참고표": { rows: [["위험요인", "공정", "감소대책"], ["참고용 위험", "운반", "참고용 대책"], []] },
  // 아스트라 16차 1번.
  "제목과 병합 참고표": { rows: [["이전 점검 예시"], ["위험요인", "공정", "개선 후"], [null, null, "위험성", "허용 조건"], ["참고용 위험", "운반", "하", "분기마다 점검"], []],
    merges: [[1, 2, 1, 3], [2, 2, 2, 3], [3, 2, 4, 2]] },
  // 솔 16차 1번.
  "메모만 병합한 참고표": { rows: [[null, null, "개선 후", "메모"], ["위험요인", "공정", "허용 조건"], ["참고용 위험", "운반", "분기마다"], []], merges: [[4, 1, 4, 2]] },
  "판정 기준표": { rows: [["위험도", "허용 여부"], ["1~3", "허용 가능"], ["4~9", "허용 불가"], []] },
  "두 줄 판정 기준표": { rows: [["판정 기준", null, "조치"], ["위험성", "허용 여부"], ["상", "불가", "즉시"], []], merges: [[1, 1, 2, 1], [3, 1, 3, 2]] },
  "결재란": { rows: [["결재", "담당", "검토", "승인"], [null, "", "", ""], []], merges: [[1, 1, 1, 2]] },
};
const body: Record<string, Table> = {
  "한 줄 머리글": { rows: [["공정", "위험요인", "감소대책", "담당자"], ["배선", "실제 감전 위험", "차단기 점검", "김반장"], ["용접", "실제 화상 위험", "보호구", "이반장"]] },
  "한 줄 머리글과 허용 조건": { rows: [["공정", "위험요인", "감소대책", "개선 후 허용 조건"], ["배선", "실제 감전 위험", "차단기 점검", "분기마다"]] },
  "세 칸 머리글": { rows: [["공정", "위험요인", "감소대책"], ["배선", "실제 감전 위험", "차단기 점검"]] },
  "가로 병합 두 줄": { rows: [["작업 정보", null, "대책 및 확인 사항", null, "사내 메모"], ["공정", "위험요인", "감소대책", "개선 후 허용 조건"], ["배선", "실제 감전 위험", "차단기 점검", "분기마다", "메모"]],
    merges: [[1, 1, 2, 1], [3, 1, 4, 1], [5, 1, 5, 2]] },
  "현재와 개선 후 위험성": { rows: [["공정", "위험요인", "현재 위험성", null, null, "감소대책", "개선 후 위험성", null, null], [null, null, "가능성", "중대성", "위험성", null, "가능성", "중대성", "위험성"], ["배선", "실제 감전 위험", 3, 3, 9, "차단기 점검", 1, 3, 3], ["용접", "실제 화상 위험", 2, 2, 4, "보호구", 1, 2, 2]],
    merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 5, 1], [6, 1, 6, 2], [7, 1, 9, 1]] },
  "세 줄 머리글": { rows: [["공정", "유해·위험요인 파악", null, "감소대책"], [null, "위험분류", "위험발생 상황 및 결과", null], [null, "(4M)", null, null], ["배선", "전기", "실제 감전 위험", "차단기 점검"]],
    merges: [[1, 1, 1, 3], [2, 1, 3, 1], [3, 2, 3, 3], [4, 1, 4, 3]] },
  "위험요인이 있는 세 줄 머리글": { rows: [["공정", "위험성평가", null, "감소대책"], [null, "분류", "위험요인", null], [null, "(4M)", null, null], ["배선", "전기", "실제 감전 위험", "차단기 점검"]],
    merges: [[1, 1, 1, 3], [2, 1, 3, 1], [3, 2, 3, 3], [4, 1, 4, 3]] },
  "공정을 세로로 병합한 자료": { rows: [["공정", "위험요인", "감소대책", "담당자"], ["배선", "실제 감전 위험", "차단기 점검", "김반장"], [null, "실제 추락 위험", "안전대", "김반장"], ["용접", "실제 화상 위험", "보호구", "이반장"]], merges: [[1, 2, 1, 3]] },
  // 우리 기본 서식과 열 이름이 같아도 시트 이름이 다르면 운영과 같게 고른다.
  "우리 두 줄 머리글": { rows: [["번호", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", null, "감소대책", "개선 계획", null, null], [null, null, null, "위험성", "허용 여부", null, "담당", "예정일", "완료일"],
    [1, "실제 감전 위험", "덮개", "중", "허용 불가", "차단기 점검", "김반장", "2027-01-07", null], [2, "위험요인", "현재 안전조치", "위험성", "허용 여부", "감소대책", "담당자", "예정일", "완료일"], [3, "실제 추락 위험", "난간", "하", "허용 가능", "안전대", "이반장", "2027-01-07", null]],
    merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 3, 2], [4, 1, 5, 1], [6, 1, 6, 2], [7, 1, 9, 1]] },
  // 아스트라 17차 1번.
  "우리 이름의 세 줄 머리글": { rows: [["번호", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", null, null, "감소대책", "개선 계획", null, null], [null, null, null, "산정", null, "허용 여부", null, "담당", "예정일", "완료일"], [null, null, null, "가능성", "중대성"],
    [1, "실제 손 끼임 위험", "덮개", 2, 3, "불가", "비상정지", "김반장", "2027-01-07", null]],
    merges: [[1, 1, 1, 3], [2, 1, 2, 3], [3, 1, 3, 3], [4, 1, 6, 1], [4, 2, 5, 2], [6, 2, 6, 3], [7, 1, 7, 3], [8, 1, 10, 1], [8, 2, 8, 3], [9, 2, 9, 3], [10, 2, 10, 3]] },
  // 솔 17차 2번.
  "본표 아래에 붙인 우리 표": { rows: [["공정", "작업", "감소대책", "위험한 상황과 결과", "담당자"], ["배선", "점검", "차단기 점검", "실제 감전 위험", "김반장"], ["용접", "절단", "보호구", "실제 화상 위험", "이반장"], [],
    [null, null, null, null, "번호", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", null, "감소대책", "개선 계획", null, null], [null, null, null, null, null, null, null, "위험성", "허용 여부", null, "담당", "예정일", "완료일"],
    [null, null, null, null, 1, "예시 위험", "예시 조치", "중", "허용 불가", "예시 대책", "예시 담당", "2027-01-07", null]],
    merges: [[5, 5, 5, 6], [6, 5, 6, 6], [7, 5, 7, 6], [8, 5, 9, 5], [10, 5, 10, 6], [11, 5, 13, 5]] },
  "열 이름을 닮은 자료": { rows: [["공정", "위험요인", "감소대책"], ["공정", "위험요인", "감소대책"], ["배선", "실제 감전 위험", "담당자 지정"]] },
};

async function made(parts: Table[]) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet(sheetName);
  let base = 0;
  for (const part of parts) {
    part.rows.forEach((row, n) => { sheet.getRow(base + n + 1).values = row; });
    for (const [left, top, right, bottom] of part.merges ?? []) sheet.mergeCells(base + top, left, base + bottom, right);
    base += part.rows.length;
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
/** 실제 엑셀 엔진이 읽은 결과. 서비스와 같은 인자로 부른다. */
async function read(bytes: Buffer) {
  const inputUrl = "http://127.0.0.1/mem/" + crypto.randomUUID();
  files.put(inputUrl, bytes);
  const run = engine.worker(files, []);
  const info = (await run<InspectXlsxData>({ op: "xlsx.inspect", inputUrl })).data.sheets.find(item => item.name === sheetName)!;
  const result = await run({ op: "xlsx.extract", inputUrl, args: { sheet: sheetName, headerRow: 1, maxRows: 10000 } });
  return { info, data: toExtractResult(result as Parameters<typeof toExtractResult>[0]).data };
}
function chosen(code: Pick<typeof main, "proposeSheetBinding" | "classifyRows" | "lastRowOf">, { info, data }: Awaited<ReturnType<typeof read>>) {
  const binding = code.proposeSheetBinding(info, data);
  const rows = code.classifyRows(data, binding as never, code.lastRowOf(info, data), info.merges ?? []);
  return { headerRows: binding.headerRows, dataStartRow: binding.dataStartRow, adopted: rows.adopted };
}

const pairs = Object.keys(above).flatMap(top => Object.keys(body).map(table => ({ top, table })));
it.each(pairs)("delta 21 §49 · 위쪽 「$top」, 본표 「$table」에서 운영과 같은 머리행과 자료 행을 고른다", async ({ top, table }) => {
  const input = await read(await made([above[top], body[table]]));
  const expected = chosen(main, input);
  // 「세 줄 머리글」의 「위험발생 상황 및 결과」는 운영도 위험 열로 읽지 못해 자료 행이 없다. 그대로 같은지만 본다.
  if (table !== "세 줄 머리글") expect(expected.adopted.length, "운영이 읽은 자료 행").toBeGreaterThan(0);
  expect(chosen(now as never, input)).toEqual(expected);
});

// 두 검수의 재현 서식. 운영이 고른 행이 사람이 보기에도 본표인지 글자로 고정하고, 저장된 값까지 본다.
it.each([
  { name: "아스트라", top: "제목과 병합 참고표", table: "한 줄 머리글", header: [6], rows: [["배선", "실제 감전 위험", "차단기 점검"], ["용접", "실제 화상 위험", "보호구"]] },
  { name: "솔", top: "메모만 병합한 참고표", table: "세 칸 머리글", header: [5], rows: [["배선", "실제 감전 위험", "차단기 점검"]] },
  { name: "아스트라 17차", top: "제목만", table: "우리 이름의 세 줄 머리글", header: [3, 4, 5], rows: [["", "실제 손 끼임 위험", "비상정지"]] },
  { name: "솔 17차", top: "없음", table: "본표 아래에 붙인 우리 표", header: [1], rows: [["배선", "실제 감전 위험", "차단기 점검"], ["용접", "실제 화상 위험", "보호구"]] },
  { name: "15차 솔", top: "한 줄 참고표", table: "가로 병합 두 줄", header: [4, 5], rows: [["배선", "실제 감전 위험", "차단기 점검"]] },
])("delta 21 §49 · $name 서식을 올려 제안된 연결 그대로 저장하면 본표만 공정과 위험이 바뀌지 않고 들어간다", async ({ top, table, header, rows }) => {
  const f = fixture(), cycleId = await draftCycle(f, "QA 바깥 서식");
  const up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, await made([above[top], body[table]]));
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { headerRows: number[]; columns: { col: string; target: string }[] } }[]).find(item => item.sheet === sheetName)!;
  expect(binding.headerRows).toEqual(header);
  await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, scaleChoice: { kind: "none" } });
  expect((await f.rows(cycleId)).map(row => [row.fields.process ?? "", row.fields.hazard, row.fields.controlMeasure])).toEqual(rows);
});

it("delta 21 §49 · 아스트라 17차의 세 줄 머리글에서 가능성과 중대성을 함께 읽는다", async () => {
  const input = await read(await made([above["제목만"], body["우리 이름의 세 줄 머리글"]]));
  const binding = now.proposeSheetBinding(input.info, input.data);
  expect(binding.columns.map(column => column.target)).toEqual(expect.arrayContaining(["scale:likelihood", "scale:severity", "field:owner", "field:due"]));
});
