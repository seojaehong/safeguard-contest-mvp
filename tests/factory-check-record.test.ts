import ExcelJS from "exceljs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

import { CheckRecordPrint } from "@/components/CheckRecordPrint";
import { COLD_CHECK_AREAS } from "@/lib/cold-check/content";
import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { CHECK_PICTURES } from "@/lib/factory-check/pictures";
import { buildRecord, type RecordText } from "@/lib/factory-check/record";
import { buildRecordWorkbook, recordFileName } from "@/lib/factory-check/record-xlsx";
import type { FactoryCheckState } from "@/lib/factory-check/result";

const text: RecordText = { title: "제조업 6+1 자체 점검 기록", fileName: "제조업6+1_자체점검기록", source: "출처 한 줄", lawNote: "구분 한 줄" };
// 크레인: 괜찮아요·고쳐야 해요·모르겠어요·답하지 않음·해당 없음을 하나씩. 지게차는 고르지 않았지만 옛 답이 남아 있다
const state: FactoryCheckState = {
  areas: ["crane"],
  answers: { C1: "yes", C2: "no", C3: "unsure", C5: "skip", F1: "no" },
  answeredOn: "2027-01-04",
};
const record = buildRecord(state, FACTORY_CHECK_AREAS, text);
const item = (id: string) => FACTORY_CHECK_AREAS.flatMap((area) => area.items).find((candidate) => candidate.id === id)!;

async function reopen(target = record) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await (await buildRecordWorkbook(target)).xlsx.writeBuffer());
  return book;
}
const cells = (sheet: ExcelJS.Worksheet) => {
  const rows: string[][] = [];
  sheet.eachRow((row) => {
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell) => values.push(cell.master === cell ? cell.text : ""));
    rows.push(values);
  });
  return rows;
};

it("점검하지 않은 것까지 32문항을 모두 적고, 답을 판정으로 바꾸지 않는다", () => {
  expect(record.rows).toHaveLength(32);
  const answer = (id: string) => record.rows.find((row) => row.question === item(id).question)?.answer;
  expect(["C1", "C2", "C3", "C4", "C5", "F1"].map(answer)).toEqual(["괜찮음", "고칠 것", "모름", "답하지 않음", "해당 없음", "확인하지 않음"]);
  expect(record.counts).toEqual([["고칠 것", 1], ["모름", 1], ["괜찮음", 1], ["답하지 않음", 1], ["해당 없음", 1], ["확인하지 않음", 27]]);
});

it("개선 계획에는 고칠 것과 모르는 것만 넣고, 고르지 않은 위험의 옛 답은 넣지 않는다", () => {
  expect(record.plans.map((plan) => [plan.no, plan.question])).toEqual([[2, item("C2").question], [3, item("C3").question]]);
  expect(record.plans[0]).toMatchObject({ today: item("C2").today, fix: item("C2").fix, proof: item("C2").proof });
  // 모르는 것은 고칠 일이 아니라 확인할 일이다
  expect(record.plans[1].today).toContain(item("C3").how);
  expect(record.plans[1]).toMatchObject({ fix: "", proof: "" });
});

it("엑셀을 다시 열어도 점검표와 개선 계획이 그대로다", async () => {
  const book = await reopen();
  expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["점검 기록", "개선 계획"]);
  const [checklist, plan] = book.worksheets.map(cells);
  expect(checklist.filter((row) => /^\d+$/u.test(row[0]))).toEqual(record.rows.map((row) => [String(row.no), row.area, row.question, row.answer, "", ""]));
  // 한 건이 한 묶음이고, 회사가 채울 칸과 전·후 사진 칸은 비어 있다
  expect(plan.filter((row) => row.some(Boolean)).slice(2, -2)).toEqual(
    record.plans.flatMap((row) => [
      [`${row.no}번`, row.area, "", row.answer],
      ["점검 내용", row.question, "", ""],
      ["오늘 할 일", row.today, "", ""],
      ["개선 대책", row.fix, "", ""],
      ["남길 기록", row.proof, "", ""],
      ["관련 조문", row.laws, "", ""],
      ["담당자", "", "끝낼 날", ""],
      ["고치기 전 사진", "", "고친 뒤 사진", ""],
      ["끝낸 날", "", "확인자", ""],
    ]),
  );
  const all = checklist.flat().join("\n");
  for (const label of ["사업장", "점검한 사람", "참여 근로자", "담당", "검토", "승인", "2027-01-04", text.source]) expect(all).toContain(label);
  // 점검 기록은 한 장에 맞추고, 개선 계획은 묶음이 갈라지지 않게 쪽 나눔을 쓴다(쪽 맞춤을 켜면 엑셀이 무시한다)
  expect(book.worksheets.map(({ pageSetup }) => [pageSetup.paperSize, pageSetup.orientation, Boolean(pageSetup.fitToPage)])).toEqual([[9, "portrait", true], [9, "portrait", false]]);
  expect(recordFileName(record)).toBe("제조업6+1_자체점검기록_2027-01-04.xlsx");
});

it("고칠 것이 없으면 빈 표 대신 그렇게 적는다", async () => {
  const none = buildRecord({ areas: ["crane"], answers: { C1: "yes" } }, FACTORY_CHECK_AREAS, text);
  expect(none.plans).toEqual([]);
  expect(cells((await reopen(none)).worksheets[1]).flat().join("\n")).toContain("「고칠 것」이나 「모름」으로 답한 문항이 없습니다");
  expect(recordFileName(none)).toBe("제조업6+1_자체점검기록.xlsx");
});

it("인쇄물도 같은 기록을 쓴다", () => {
  const html = renderToStaticMarkup(createElement(CheckRecordPrint, { record }));
  const plain = html.replace(/<[^>]+>/gu, "\n").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  for (const row of record.rows) expect(plain).toContain(row.question);
  for (const plan of record.plans) expect(plain).toContain(plan.today);
  for (const label of ["고치기 전 사진", "고친 뒤 사진"]) expect(plain.split(label)).toHaveLength(record.plans.length + 1);
  for (const [label, count] of record.counts) expect(plain).toContain(`${label} ${count}`);
  expect(plain).toContain(text.source);
});

it("한파 점검도 같은 서식을 쓰고, 급한 안내가 빠지지 않는다", () => {
  const area = COLD_CHECK_AREAS.find((candidate) => "note" in candidate && candidate.note)!;
  const cold = buildRecord({ areas: COLD_CHECK_AREAS.map(({ id }) => id), answers: { [area.items[0].id]: "no" } }, COLD_CHECK_AREAS, text);
  expect(cold.notes.join("\n")).toContain(area.note);
});

it("그림 설명과 그림 파일이 문항과 하나씩 맞는다", () => {
  const ids = Object.keys(CHECK_PICTURES);
  for (const id of ids) {
    expect(item(id), id).toBeDefined();
    expect(existsSync(`public/check/${id}.webp`), id).toBe(true);
  }
  expect(readdirSync("public/check")).toHaveLength(ids.length);
});

it("정부 서식이나 판정으로 읽힐 말을 쓰지 않는다", async () => {
  const words = [cells((await reopen()).worksheets[0]), cells((await reopen()).worksheets[1])].flat(2).join("").replace(/\s/gu, "");
  expect(words).not.toMatch(/감독통과|면제|적법|이행됨|확률|적중률|적합|양호|별지|위험성평가기록/u);
});
