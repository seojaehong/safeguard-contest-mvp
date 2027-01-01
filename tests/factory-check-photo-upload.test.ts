import { expect, it } from "vitest";

import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { buildLedgerDraftWorkbook, ledgerDraftRows } from "@/lib/factory-check/ledger-draft";
import { photoHazardRows } from "@/lib/factory-check/photo-hazards";

import { fixture } from "./acceptance/helpers/delta11";
import { draftCycle } from "./acceptance/helpers/delta13-upload";

const press = { hazard: "프레스 금형 가까이 손이 들어감 · 손 끼임 가능성, 현장 확인 필요", measure: "방호장치 확인" };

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
