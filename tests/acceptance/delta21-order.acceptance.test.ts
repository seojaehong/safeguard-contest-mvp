// @vitest-environment node
import ExcelJS from "exceljs";
import { expect, it } from "vitest";
import { fixture, workbook } from "./helpers/delta11";
import { draftCycle, restoreAssessment } from "./helpers/delta13-upload";

type Ledger = ReturnType<typeof fixture>;
type Column = { col: string; header: string; target: string };
type Saved = { id: string; acceptable: string; scale: Record<string, unknown>; fields: Record<string, string | undefined> };
const own = "조건부 허용 조건", bound = "field:acceptanceCondition", free = "unbound";
const sheetName = "3 위험성평가표";
/** 우리 기본 서식에에 적힌 순서. 허용 여부와 조건 사이의 열은 비면 빠질 수 있다. */
const between = ["감소대책", "담당", "예정일", "완료일", "장소", "대책 단계", "법령 사항", "잠정조치"];
const front = ["번호", "공정", "작업", "위험한 상황과 결과", "현재 안전조치", "위험성"];
const sample: Record<string, string> = {
  번호: "1", 공정: "QA 배선", 작업: "QA 결선", "위험한 상황과 결과": "QA 배선 중 감전", "현재 안전조치": "QA 절연 장갑", 위험성: "중", "허용 여부": "조건부 허용",
  감소대책: "QA 차단기 설치", 담당: "QA 김담당", 예정일: "2027-01-07", 완료일: "2027-01-05", 장소: "QA 1층", "대책 단계": "공학적 대책", "법령 사항": "QA 규칙", 잠정조치: "QA 출입 통제",
  [own]: "QA 전원을 끈 때만", 등급: "하",
};
const value = (header: string | null) => header === null ? null : sample[header] ?? "QA 사내 값";

async function file(rows: (string | null)[][], merges: string[] = [], name = sheetName) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet(name);
  rows.forEach(row => sheet.addRow(row));
  merges.forEach(range => sheet.mergeCells(range));
  return Buffer.from(await book.xlsx.writeBuffer());
}
/** 올리고, 제안된 연결 그대로(또는 직접 고른 열만 바꿔) 저장한다. */
async function upload(bytes: Buffer, name = sheetName, pick = "") {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 서식");
  const up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, bytes);
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { columns: Column[] } }[]).find(item => item.sheet === name)!;
  await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target: col === pick ? bound : target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, scaleChoice: { kind: "none" } });
  const rows = async () => await f.rows(cycleId) as unknown as Saved[];
  return { f, cycleId, columns: binding.columns, rows, target: (col: string) => binding.columns.find(column => column.col === col)?.target ?? free };
}
const letter = (index: number) => String.fromCharCode(65 + index);
const oneLine = (headers: (string | null)[]) => file([headers, headers.map(value)]);
/** 같은 서식으로 받은 파일의 평가표 시트 */
async function sameFormat(f: Ledger, cycleId: string, name = sheetName) {
  const result = await f.post("exports", { cycleId });
  return (await workbook(Buffer.from(f.files.get((result.download as { url: string }).url)))).getWorksheet(name)!;
}
async function change(f: Ledger, id: string, body: Record<string, unknown>) {
  const result = await f.write("assessments/" + id, body, "PATCH");
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

/** 저절로는 연결하지 않고 같은 서식에서도 그대로다. 직접 고르면 원장에 들어가고 고친 조건은 그 칸에 되쓴다. */
async function onlyWhenPicked(headers: (string | null)[]) {
  const bytes = await oneLine(headers), at = headers.indexOf(own), col = letter(at);
  const auto = await upload(bytes);
  expect(auto.target(col)).toBe(free);
  expect(auto.columns.filter(column => column.target === bound)).toEqual([]);
  expect(auto.target(letter(headers.indexOf("허용 여부")))).toBe("acceptable");
  const [row, ...rest] = await auto.rows();
  expect(rest).toEqual([]);
  expect([row.acceptable, row.fields.acceptanceCondition ?? ""]).toEqual(["conditional", ""]);
  await change(auto.f, row.id, { acceptable: "acceptable", fields: { acceptanceCondition: "" } });
  expect((await sameFormat(auto.f, auto.cycleId)).getCell(2, at + 1).text).toBe("QA 전원을 끈 때만");
  const picked = await upload(bytes, sheetName, col);
  const [saved] = await picked.rows();
  expect([saved.acceptable, saved.fields.acceptanceCondition]).toEqual(["conditional", "QA 전원을 끈 때만"]);
  await change(picked.f, saved.id, { fields: { acceptanceCondition: "QA 두 사람이 있을 때만" } });
  expect((await sameFormat(picked.f, picked.cycleId)).getCell(2, at + 1).text).toBe("QA 두 사람이 있을 때만");
}

it.each([
  { label: "모두 있음", kept: between }, ...between.map(gone => ({ label: gone + " 빠짐", kept: between.filter(name => name !== gone) })),
  { label: "감소대책만", kept: ["감소대책"] }, { label: "사이 열이 모두 빠짐", kept: [] }, { label: "드문드문", kept: ["담당", "완료일", "법령 사항"] },
])("delta 21 §37 · 기본 서식의 순서 그대로여도 저절로는 연결하지 않고, 직접 고르면 들어가고 되쓴다 · $label", async ({ kept }) => {
  await onlyWhenPicked([...front, "허용 여부", ...kept, own]);
});

const head = [...front, "허용 여부"];
it.each([
  { label: "바로 앞이 빈 열", headers: [...head, ...between, null, own] },
  { label: "허용 여부 뒤가 빈 열", headers: [...head, null, own] },
  { label: "오른쪽 기준표", headers: [...head, "감소대책", null, "등급", "허용 여부", own] },
  { label: "빈 열 없이 붙인 기준표", headers: [...head, "감소대책", "등급", "허용 여부", own] },
  { label: "감소대책 뒤 사내 열", headers: [...head, "감소대책", "사내 비고", own] },
  { label: "조건 바로 앞 사내 열", headers: [...head, ...between, "사내 비고", own] },
  { label: "순서를 바꿈", headers: [...head, "담당", "감소대책", own] },
  { label: "장소와 대책 단계를 바꿈", headers: [...head, "감소대책", "대책 단계", "장소", own] },
  { label: "허용 여부보다 앞", headers: [...front, own, "허용 여부", "감소대책"] },
])("delta 21 §37 · 사이에 다른 열이 끼거나 순서가 달라도 저절로는 연결하지 않고 직접 고를 수 있다 · $label", async ({ headers }) => {
  await onlyWhenPicked(headers);
});

it.each([own, "허용 조건"])("delta 21 §37 · 윗머리글 「개선 후」를 못 읽어도 「%s」을 현재 조건으로 저장하거나 같은 서식에서 지우지 않는다", async name => {
  const headers = ["공정", "위험요인", "위험성", "허용 여부", "감소대책", "담당", "예정일", "완료일", name, "위험성"];
  const { target, rows, f, cycleId } = await upload(await file([
    [...Array<null>(8).fill(null), "개선 후", null], headers,
    ["QA 배선", "QA 배선 중 감전", "중", "조건부 허용", "QA 차단기 설치", "QA 김담당", "2027-01-07", null, "QA 분기마다 점검", "하"],
  ], ["I1:J1"]));
  expect(target("I")).toBe(free);
  const row = (await rows()).find(item => item.fields.hazard === "QA 배선 중 감전")!;
  expect([row.acceptable, row.fields.acceptanceCondition ?? ""]).toEqual(["conditional", ""]);
  expect(JSON.stringify([row.fields, row.scale])).not.toContain("분기마다");
  await change(f, row.id, { acceptable: "acceptable" });
  const sheet = await sameFormat(f, cycleId);
  expect([sheet.getCell("D3").text, sheet.getCell("I3").text]).toEqual(["허용", "QA 분기마다 점검"]);
});

const after = ["허용 조건", own].flatMap(name => [true, false].map(level => ({ name, level })));
it.each(after)("delta 21 §37 · 「개선 후」 아래 「$name」은 현재 조건으로도 개선 후 위험성으로도 읽지 않는다 (개선 후 위험성 열=$level)", async ({ name, level }) => {
  const main = [...head, "감소대책"], tail = [...(level ? ["위험성"] : []), name];
  const { target, columns, rows, f, cycleId } = await upload(await file([
    [...main, "개선 후", ...tail.slice(1).map(() => null)], [...main.map(() => null), ...tail],
    [...main.map(value), ...(level ? ["하"] : []), "QA 분기마다 검사"],
  ], [...main.map((_, i) => `${letter(i)}1:${letter(i)}2`), ...(level ? [`${letter(main.length)}1:${letter(main.length + 1)}1`] : [])]));
  expect(target(letter(main.length + tail.length - 1))).toBe(free);
  if (level) expect(columns.find(column => column.target === "scale:residualRiskLevel")?.col).toBe(letter(main.length));
  const [row] = await rows();
  expect([row.acceptable, row.fields.acceptanceCondition ?? ""]).toEqual(["conditional", ""]);
  expect(JSON.stringify([row.fields, row.scale])).not.toContain("분기마다");
  // 현재 조건을 고친 뒤 같은 서식으로 받아도 개선 후 칸은 그대로다.
  await change(f, row.id, { fields: { acceptanceCondition: "QA 매일 점검" } });
  const sheet = await sameFormat(f, cycleId);
  expect(sheet.getCell(3, main.length + tail.length).text).toBe("QA 분기마다 검사");
});

it.each([own, "허용 조건"])("delta 21 §37 · 오른쪽 기준표의 「%s」은 허용 여부나 조건을 고쳐 같은 서식으로 받아도 바뀌지 않는다", async name => {
  const headers = [...head, "감소대책", null, "등급", "허용 여부", name];
  const line = [...head, "감소대책"].map(value), right = ["하", "허용", "QA 정기 점검"];
  const second = line.map((text, i) => i === 3 ? "QA 손 끼임" : text);
  for (const edit of [{ acceptable: "acceptable" }, { fields: { acceptanceCondition: "QA 매일 점검" } }]) {
    const { rows, f, cycleId } = await upload(await file([headers, [...line, null, ...right], [...second, null, "상", "불허", "QA 작업 중지"]]));
    const [row] = await rows();
    expect(row.fields.acceptanceCondition ?? "").toBe("");
    await change(f, row.id, edit);
    const sheet = await sameFormat(f, cycleId);
    const beside = (n: number) => [10, 11, 12].map(col => sheet.getCell(n, col).text);
    expect([beside(1), beside(2), beside(3)]).toEqual([["등급", "허용 여부", name], right, ["상", "불허", "QA 작업 중지"]]);
    expect(sheet.getCell(2, 7).text).toBe("acceptable" in edit ? "허용" : "조건부 허용");
  }
});

// 원장에서 만드는 엑셀에는 대책 단계 열이 나오지 않는다. 그 열은 위의 손으로 만든 서식에서 본다.
const details = {
  location: { location: "QA 1층" }, legalRequirement: { legalRequirement: "QA 규칙" },
  interimMeasure: { interimMeasure: "QA 출입 통제" }, completedDate: { completedDate: "2026-12-23" },
};
const oneScale = [{ riskLevel: "중" }, { riskLevel: "상" }], threeAxes = [{ likelihood: "3", severity: "2", riskLevel: "6" }, { likelihood: "1", severity: "2", riskLevel: "2" }];
it.each([
  { label: "빈 열이 모두 빠짐", extra: {}, scales: oneScale },
  ...Object.entries(details).map(([name, extra]) => ({ label: name + "만 있음", extra, scales: oneScale })),
  { label: "사이 열이 모두 있음", extra: Object.assign({}, ...Object.values(details)), scales: oneScale },
  { label: "대책·담당·기한이 비어 있음", extra: { controlMeasure: "", owner: "", due: "" }, scales: oneScale },
  { label: "점수 세 칸", extra: details.location, scales: threeAxes },
  { label: "줄마다 다른 척도", extra: details.legalRequirement, scales: [oneScale[0], threeAxes[0]] },
  { label: "위험성을 안 정한 줄이 섞임", extra: {}, scales: [{}, { riskLevel: "중" }] },
])("delta 21 §37 · 우리가 만든 엑셀은 모양이 달라도 저절로 조건을 연결하지 않고, 고르면 들어가고 고친 조건은 그 칸에 되쓴다 · $label", async ({ extra, scales }) => {
  const f = fixture();
  const from = await draftCycle(f, "QA 받기"), to = await draftCycle(f, "QA 다시 올리기");
  const wanted = [["QA 감전", "conditional", "QA 전원을 끈 때만"], ["QA 넘어짐", "acceptable", ""]];
  for (const [i, [hazard, acceptable, acceptanceCondition]] of wanted.entries()) {
    const added = await f.post("assessments", { cycleId: from, scale: scales[i], fields: { process: "QA 가공", task: "QA 운반", hazard,
      controlMeasure: "QA 덮개", owner: "QA 김담당", due: "2027-01-07", acceptanceCondition, ...(i ? {} : extra) } });
    await change(f, String(added.assessmentId), { acceptable });
  }
  const bytes = await f.exportBytes(from);
  const { binding, rows: plain } = await restoreAssessment(f, to, bytes);
  const target = binding.columns.filter(column => /허용\s*조건$/u.test(column.header));
  expect(target.map(column => [column.header, column.target])).toEqual([["허용 조건", free]]);
  expect(binding.columns.filter(column => column.target === bound)).toEqual([]);
  // 시험하려는 모양의 엑셀이 맞는지 본다.
  const names = binding.columns.map(column => column.header.split(" / ").at(-1));
  const optional = { location: "장소", legalRequirement: "법령 사항", interimMeasure: "잠정조치" };
  expect(names.filter(name => Object.values(optional).includes(name!))).toEqual(Object.entries(optional).filter(([key]) => key in extra).map(([, name]) => name));
  expect(names.some(name => name?.startsWith("가능성"))).toBe(scales.some(scale => "likelihood" in scale));
  const read = (rows: unknown) => (rows as Saved[]).map(row => [row.fields.hazard, row.acceptable, row.fields.acceptanceCondition ?? ""]);
  expect(read(plain)).toEqual(wanted.map(([hazard, acceptable]) => [hazard, acceptable, ""]));
  const lines = async (id: string) => {
    const found: string[] = [];
    (await sameFormat(f, id)).getColumn(target[0].col).eachCell(cell => found.push(cell.text));
    return found;
  };
  // 연결하지 않은 열은 허용 여부를 바꿔 같은 서식으로 받아도 그대로다.
  await change(f, plain[0].id, { acceptable: "acceptable" });
  expect(await lines(to)).toContain("QA 전원을 끈 때만");
  const again = await draftCycle(f, "QA 직접 고르기");
  const { rows } = await restoreAssessment(f, again, bytes, true);
  expect(read(rows)).toEqual(wanted);
  await change(f, rows[0].id, { fields: { acceptanceCondition: "QA 두 사람이 있을 때만" } });
  const changed = await lines(again);
  expect(changed).toContain("QA 두 사람이 있을 때만");
  expect(changed).not.toContain("QA 전원을 끈 때만");
});
