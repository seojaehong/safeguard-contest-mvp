import { expect, it } from "vitest";

import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { buildLedgerDraftWorkbook, ledgerDraftRows } from "@/lib/factory-check/ledger-draft";
import { addPhotoHazard, parsePhotoHazards, photoHazardRows } from "@/lib/factory-check/photo-hazards";

import { fixture } from "./acceptance/helpers/delta11";
import { draftCycle } from "./acceptance/helpers/delta13-upload";

const press = { hazard: "프레스 금형 가까이 손이 들어감 · 손 끼임 가능성, 현장 확인 필요", measure: "방호장치 확인" };

it("고른 위험은 초안의 한 줄이 되고, 사진으로 정할 수 없는 칸은 비워 둔다", async () => {
  const rows = [...ledgerDraftRows({ areas: ["crane"], answers: { C1: "no" } }, FACTORY_CHECK_AREAS), ...photoHazardRows([press])];
  const sheet = (await buildLedgerDraftWorkbook(rows)).worksheets[0];
  let head = 1;
  while (sheet.getCell(head, 1).value !== "번호") head += 1;
  const at = (label: string, row: number) => {
    let column = 1;
    while (sheet.getCell(head, column).value !== label) column += 1;
    return sheet.getCell(row, column);
  };
  const row = head + 2;
  expect(at("유해·위험요인", row).value).toBe(press.hazard);
  expect(at("감소대책", row).value).toBe(press.measure);
  expect(at("비고", row).value).toBe("사진에서 찾음, 현장 확인");
  for (const label of ["작업", "현재 안전조치", "위험성", "허용 여부"]) {
    expect(at(label, row).value || null, label).toBeNull();
    expect(at(label, row).fill, label).toMatchObject({ type: "pattern" });
  }
  // 답에서 온 줄은 작업이 채워져 있어 칠하지 않는다
  expect(at("작업", head + 1).value).toBeTruthy();
  expect(at("작업", head + 1).fill).not.toEqual(at("작업", row).fill);
});

it("초안을 평가표로 올려도 사진에서 온 줄에 다른 줄의 작업이 따라붙지 않는다", async () => {
  const [first, second] = ledgerDraftRows({ areas: ["crane"], answers: { C1: "no", C2: "no" } }, FACTORY_CHECK_AREAS);
  const book = await buildLedgerDraftWorkbook([first, ...photoHazardRows([press]), second]);
  const ledger = fixture();
  const cycleId = await draftCycle(ledger, "QA 사진"), fileName = "초안.xlsx";
  const bytes = Buffer.from(await book.xlsx.writeBuffer());
  const upload = await ledger.post("uploads", { cycleId, fileName }, 200);
  ledger.files.put((upload.upload as { url: string }).url, bytes);
  const source = await ledger.post("sources", { cycleId, fileName, path: upload.path });
  const { binding } = (source.proposals as { binding: { columns: { col: string; target: string }[] } }[])[0];
  await ledger.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions });
  const rows = await ledger.rows(cycleId);
  expect(rows.map(({ fields }) => fields.hazard)).toEqual([first.hazard, press.hazard, second.hazard]);
  expect(rows.map(({ fields }) => fields.task || "")).toEqual([first.task, "", second.task]);
  expect(rows[1].fields.controlMeasure).toBe(press.measure);
  expect(rows[1].fields.currentControls || "").toBe("");
});

it("같은 위험은 한 번만 넣고, 망가진 저장 값은 버린다", () => {
  const once = addPhotoHazard([], press);
  expect(addPhotoHazard(once, { ...press, measure: "다른 조치" })).toEqual(once);
  expect(addPhotoHazard([], { hazard: "  ", measure: "" })).toEqual([]);
  expect(parsePhotoHazards(JSON.stringify([press, press, null, 3, { hazard: 7 }, { hazard: "말림" }]))).toEqual([press, { hazard: "말림", measure: "" }]);
  for (const raw of [null, "", "{", "{}", "3"]) expect(parsePhotoHazards(raw)).toEqual([]);
});
