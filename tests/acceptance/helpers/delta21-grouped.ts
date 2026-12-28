import { expect, it } from "vitest";
import { columns, defaults, workbook } from "./delta11";
import { ledger } from "./delta18-marks";
import { codesOf, firstOf, jobsOf, library, linesOf, reviewed, title } from "./delta21-library";

/** 한 번 끝난 일 이름이 뒤에 다시 나오면 그 이름. */
const split = (jobs: string[]) => [...new Set(jobs.filter((job, at) => at > 0 && jobs[at - 1] !== job && jobs.indexOf(job) < at))];

/** delta_21 99항을 검수한 유형과 나머지 업종·유형 전부에서 본다. 엑셀까지 만들어 오래 걸리므로 여러 파일로 나눈다. */
export function groupedSweep(index: number, count: number) {
  const mine = [...library, ...reviewed].filter((_, at) => at % count === index);
  it("§99 · 표·저장본·엑셀에서 같은 이름의 일은 연속으로만 나오고 셋의 순서가 같다", async () => {
    const wrong: string[] = [], source = ledger();
    let excel = 0;
    for (const selection of mine) {
      const name = title(selection), menu = await jobsOf(selection), all = menu.flatMap(codesOf), first = firstOf(menu).flatMap(codesOf);
      const lines = await linesOf(selection, all), expected = lines.map(row => [row.job, row.hazard, row.measure]);
      const check = (where: string, table: string[][], base = expected) => {
        const again = split(table.map(([job]) => job));
        if (again.length) wrong.push(name + " · " + where + " · 떨어져 나온 일 " + again.join());
        if (JSON.stringify(table) !== JSON.stringify(base)) wrong.push(name + " · " + where + " · 초안과 다름");
      };
      check("초안", expected);
      const initial = (await linesOf(selection, first)).map(row => [row.job, row.hazard, row.measure]);
      check("처음 초안", initial, initial);
      const site = source.fresh(), answers = { ...selection, jobs: all, presence: {} };
      const preview = await site.previewResponse(answers);
      check("화면 표", (preview.body.rows as { job: string; hazard: string; controlMeasure: string }[]).map(row => [row.job, row.hazard, row.controlMeasure]),
        lines.filter(row => !row.blank).map(row => [row.job, row.hazard, row.measure]));
      const id = String((await site.post("first-time", { answers, defaults })).cycleId);
      check("저장본", (await site.rows(id)).map(({ fields }) => [fields.process ?? "", fields.hazard ?? "", fields.controlMeasure ?? ""]));
      const { header, rows } = columns(await workbook(await site.exportBytes(id)));
      const job = [...header.keys()].find(column => /^(?:공정|작업|일|공정명)/u.test(column))!;
      expect(job, "엑셀의 일 열").toBeDefined();
      check("엑셀", rows.map(row => [row[job], row["위험한 상황과 결과"]]), lines.map(row => [row.job, row.hazard]));
      excel += rows.length;
    }
    expect(excel).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  }, 600_000);
}
