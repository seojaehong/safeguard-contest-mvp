import { expect, it } from "vitest";

import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { buildLedgerDraftWorkbook, ledgerDraftRows } from "@/lib/factory-check/ledger-draft";
import { addPhotoHazard, parsePhotoHazards, photoHazardRows } from "@/lib/factory-check/photo-hazards";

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
  expect(at("개선대책", row).value).toBe(press.measure);
  expect(at("비고", row).value).toBe("사진에서 찾음, 현장 확인");
  for (const label of ["작업", "현재 안전조치", "위험성", "허용 가능 여부"]) {
    expect(at(label, row).value || null, label).toBeNull();
    expect(at(label, row).fill, label).toMatchObject({ type: "pattern" });
  }
  // 답에서 온 줄은 작업이 채워져 있어 칠하지 않는다
  expect(at("작업", head + 1).value).toBeTruthy();
  expect(at("작업", head + 1).fill).not.toEqual(at("작업", row).fill);
});

it("같은 위험은 한 번만 넣고, 망가진 저장 값은 버린다", () => {
  const once = addPhotoHazard([], press);
  expect(addPhotoHazard(once, { ...press, measure: "다른 조치" })).toEqual(once);
  expect(addPhotoHazard([], { hazard: "  ", measure: "" })).toEqual([]);
  expect(parsePhotoHazards(JSON.stringify([press, press, null, 3, { hazard: 7 }, { hazard: "말림" }]))).toEqual([press, { hazard: "말림", measure: "" }]);
  for (const raw of [null, "", "{", "{}", "3"]) expect(parsePhotoHazards(raw)).toEqual([]);
});
