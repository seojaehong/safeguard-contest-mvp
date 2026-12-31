import { expect, it } from "vitest";
import { browserTests, button, columns, openCycle, workbook } from "./helpers/delta11";
import { choices, openJobs, preview, saveVisibleRows, setJobs, startProposal } from "./helpers/delta17-proposal";
import { sameName } from "./helpers/delta18-marks";

const browser = browserTests();

// delta_20 6항. 앞의 것은 짧은 이름이 겹치지 않는 경우, 뒤의 것은 겹쳐서 온전한 이름을 쓰는 경우다.
it.each([
  // 「도장과 건조」는 106항에서 목재 펠릿 공장이 하지 않는 일로 빠져 남은 일로 본다.
  { typeId: "pellet", picked: "목가구 공장 · 입고와 출하", raw: "입고/출하" },
  { typeId: "box", picked: "목재 조립공장 · 입고와 출하", raw: "입고/출하" },
])("delta 20 §6 · 20401/$typeId 「$picked」 이름이 고르기·제안·정하기·평가표·엑셀에서 글자까지 같다", async ({ typeId, picked, raw }) => {
  const f = await startProposal(await browser(), "20401", typeId);
  const picker = await openJobs(f);
  expect(await picker.getByRole("checkbox", { name: picked, exact: true }).count()).toBe(1);
  expect((await choices(f.p).innerText())).not.toContain(raw);
  const codes = f.jobOptions.filter(option => option.label === picked || (option as { displayLabel?: string }).displayLabel === picked)
    .flatMap(option => option.codes ?? [option.id]);
  expect(codes.length).toBeGreaterThan(0);
  await button(f.p, "다음").click();
  await setJobs(f, { [picked]: true });
  const mine = preview(f).filter(row => codes.includes(row.key.split(":")[0]));
  const names = [...new Set(mine.map(row => row.job))];
  expect(names).toHaveLength(1);
  expect(sameName(picked, names[0]), names[0]).toBe(true);
  expect(await f.p.getByRole("button", { name: new RegExp("^" + names[0] + " · 위험 \\d+개", "u") }).count()).toBe(1);

  const { saved } = await saveVisibleRows(f);
  const hazards = mine.map(row => row.hazard);
  const processes = saved.filter(row => hazards.includes(row.fields.hazard)).map(row => row.fields.process);
  expect(processes).toEqual(hazards.map(() => names[0]));
  const id = f.db.tables.cycles.at(-1)!.id;
  await openCycle(f.p, id);
  expect(await f.p.locator("body").innerText()).toContain(names[0]);
  expect(await f.p.locator("body").innerText()).not.toContain(raw);
  const sheet = columns(await workbook(await f.exportBytes(id))).rows as Record<string, string>[];
  expect(new Set(sheet.filter(row => hazards.includes(row["위험한 상황과 결과"])).map(row => row["공정"]))).toEqual(new Set(names));
});
