// @vitest-environment node
import { expect, it } from "vitest";
import { add, arrange, blank, byNow, drop, flat, guides, hazardName, hazards, leaf, parts, places, read, renamed, rewrite, same, saved, scales, sheetName, specHeader, stack, type Table, wanted } from "./helpers/delta21-own-book";
import ExcelJS from "exceljs";
import * as now from "@/lib/risk-v0/sheet-binding";
import * as main from "./helpers/main-sheet-binding";

it.each(Object.keys(scales))("delta 21 §58 · %s 우리 엑셀에서 어느 열을 지워도 자료 행이 빠지지 않는다", async scaleId => {
  const { info, table } = await parts(scaleId), failures: Record<string, unknown> = {};
  const names = leaf(table).filter((name): name is string => typeof name === "string" && ![hazardName, "감소대책"].includes(name));
  expect(names).toEqual(expect.arrayContaining(["번호", "완료일"]));
  for (const first of ["", ...names]) for (const second of ["", "번호", "완료일", "담당"]) {
    if (first === second && first) continue;
    let body = table;
    for (const name of [first, second]) if (name) body = drop(body, name);
    const whole = stack([info, body]), got = byNow(await read(await rewrite(scaleId, whole)));
    if (!same([got.headerRows, got.hazards], [[whole.starts[1], whole.starts[1] + 1], hazards])) failures[first + "," + second] = got.headerRows.concat(got.adopted);
  }
  expect(failures).toEqual({});
}, 120_000);

it.each(Object.keys(scales).flatMap(scaleId => (["앞", "뒤"] as const).flatMap(where => [[2, 3], [1, 3], [2, 4]].map(span => ({ scaleId, where, span: span as [number, number] })))))(
  "delta 21 §58 · $scaleId 우리 엑셀의 $where에 더한 메모 열의 병합($span)이 자료 행에 걸쳐도 자료가 빠지지 않는다", async ({ scaleId, where, span }) => {
    const { info, table } = await parts(scaleId);
    const got = byNow(await read(await rewrite(scaleId, stack([info, add(table, where, "사내 메모", span)]))));
    expect(got.headerRows).toHaveLength(2);
    expect(got.hazards).toEqual(hazards);
  });

it.each(Object.keys(scales))("delta 21 §58 · %s 우리 엑셀의 본표만 1행부터 올려도 우리 머리글을 고르고 자료 행이 빠지지 않는다", async scaleId => {
  const { table } = await parts(scaleId), whole = stack([blank, table]), sheet = await read(await rewrite(scaleId, whole));
  expect(byNow(sheet).headerRows).toEqual(specHeader(whole));
  expect(byNow(sheet).hazards).toEqual(hazards);
});

it.each(Object.keys(scales).flatMap(scaleId => ["두 줄 참고표", "머리글이 둘인 참고표", "다른 칸만 병합한 참고표", "위험요인이라고 쓴 참고표"].map(guide => ({ scaleId, guide }))))(
  "delta 21 §58 · $scaleId 우리 엑셀의 본표 위에 「$guide」를 끼워 올리고 제안대로 저장하면 위험이 공정 이름으로 바뀌지 않는다", async ({ scaleId, guide }) => {
    const { info, table } = await parts(scaleId);
    const { rows } = await saved(await rewrite(scaleId, stack([info, guides[guide], blank, table])));
    expect(rows).toEqual(wanted);
  });

it("delta 21 §58 · 솔 19차 1번처럼 본표 아래에 열이 많은 참고표를 붙여 올려도 본표의 모든 줄이 저장된다", async () => {
  const { info, table } = await parts("three_level_v1");
  const { rows } = await saved(await rewrite("three_level_v1", stack([info, table, blank, guides["열이 많은 참고표"]])));
  expect(rows.slice(0, wanted.length)).toEqual(wanted);
});

it("delta 21 §58 · 아스트라 18차 1번 서식을 우리 시트 이름으로 올려 저장하면 본표의 위험과 대책이 그대로다", async () => {
  const example: Table = { rows: [["작성 예", hazardName, "감소대책", "담당", "허용 여부", "처리 계획", null], [null, null, null, null, null, "예정일", "완료일"], [null, "끼임", "덮개", "예시", "불가"], []], merges: [[1, 1, 1, 2], [6, 1, 7, 1]] };
  const table: Table = { rows: [["공정", "작업", hazardName, "현재 안전조치", "감소대책", "위험성", "담당", "예정일", "완료일", "허용 여부"],
    ["용접", "배관 연결", "용접 화상", "보호구", "가림막", "상", "김반장", "2027-01-07", null, "불가"], ["정리", "장비 정비", "정비 중 감전", "차단", "점검", "중", "이반장", "2027-01-08", null, "불가"]], merges: [] };
  const { binding, rows } = await saved(await rewrite("three_level_v1", stack([{ rows: [[]], merges: [] }, example, table])), sheetName, { kind: "none" });
  expect(binding.headerRows).toEqual([6]);
  expect(rows).toEqual([["용접", "배관 연결", "용접 화상", "가림막", "김반장"], ["정리", "장비 정비", "정비 중 감전", "점검", "이반장"]]);
});

it.each(Object.keys(scales))("delta 21 §58 · 솔 19차 2번: %s 본표의 위험 열을 「위험요인」으로 바꾸고 위에 작성 예시를 끼워 저장해도 위험이 작업 이름으로 바뀌지 않는다", async scaleId => {
  const { info, table } = await parts(scaleId), normal = { ...renamed(table), rows: [...renamed(table).rows.slice(0, 3), table.rows[4]] };
  const { binding, rows } = await saved(await rewrite(scaleId, stack([info, guides["두 줄 참고표"], blank, normal])));
  expect(binding.columns.length).toBeGreaterThan(0);
  expect(rows).toEqual([wanted[0], wanted[2]]);
});

/** 55항. 바깥 서식을 새 파일로 만든다. */
async function outside(table: Table) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("공정평가표");
  table.rows.forEach((row, r) => { sheet.getRow(r + 1).values = row; });
  for (const [a, b, c, d] of table.merges) sheet.mergeCells(b, a, d, c);
  return Buffer.from(await book.xlsx.writeBuffer());
}
it.each(["등급(참고)", "원문 위치"])("delta 21 §55 · 「%s」는 홀로 있거나 「현재 위험성」 바로 아래에 있을 때만 연결하지 않고, 다른 묶음 아래에서는 운영처럼 읽는다", name => {
  for (const header of [name, "현재 위험성 / " + name, "평가 / 현재 위험성 / " + name, "현재위험성 / " + name]) expect(now.suggestTarget(header), header).toBe("unbound");
  for (const group of ["발생 가능성", "가능성", "빈도", "중대성", "위험성", "개선 후 위험성", "위험성 평가", "현재 위험성 / 가능성", "감소대책", "담당", "위험요인", "비고"])
    expect(now.suggestTarget(group + " / " + name), group).toBe(main.suggestTarget(group + " / " + name));
});

it("delta 21 §55 · 아스트라 18차 2번 서식에서 다음 공정의 위험까지 모두 저장된다", async () => {
  const table: Table = { rows: [["공정", "위험요인", "감소대책", "발생 가능성", "담당"], [null, null, null, "등급(참고)", null], ["배선", "감전", "차단", 2, "홍반장"], [], ["2공정"], ["조립", "끼임", "덮개", 3, "민반장"]],
    merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 3, 2], [5, 1, 5, 2], [1, 5, 5, 5]] };
  const { binding, rows } = await saved(await outside(table), "공정평가표", { kind: "none" });
  expect(binding.columns.find(column => column.col === "D")?.target).toBe("scale:likelihood");
  expect(rows).toEqual([["배선", "", "감전", "차단", "홍반장"], ["조립", "", "끼임", "덮개", "민반장"]]);
});

it.each(["kosha_3x3_v1", "safeclaw_5x5", "kras_5x4", "chem_4x4", "three_level_v1"])("delta 21 §55 · %s 우리 엑셀을 다시 읽을 때는 「등급(참고)」와 「원문 위치」를 잇지 않는다", async scaleId => {
  const { info, table } = await parts(scaleId), { info: about, data } = await read(await rewrite(scaleId, stack([info, table])));
  for (const column of now.proposeSheetBinding(about, data).columns) if (/등급\(참고\)$|원문 위치$/u.test(column.header)) expect(column.target, column.header).toBe("unbound");
});
