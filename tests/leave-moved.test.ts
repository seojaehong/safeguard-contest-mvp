import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { leaveMovedTo, rosterSheet } from "@/lib/leave-moved";
import { buildText, parseLines, readGrid } from "@/lib/leave-sheet";
import { buildWorkbook } from "@/lib/leave-xlsx";

it("세 연차 화면을 일의 무늬의 같은 화면으로 보낸다", () => {
  expect(leaveMovedTo("/tools/leave")).toBe("https://yellowenvelope.kr/tools/leave");
  expect(leaveMovedTo("/tools/leave/settlement")).toBe("https://yellowenvelope.kr/tools/leave/settlement");
  expect(leaveMovedTo("/tools/leave/advanced/")).toBe("https://yellowenvelope.kr/tools/leave/advanced");
});

it("여러 사업장의 명부를 첫 시트에 빠짐없이 담고, 사업장 이름이 연차일수로 읽히지 않는다", async () => {
  const workbook = await buildWorkbook([rosterSheet([
    { workspace: "합성상사", members: [{ name: "합성가", hireDate: "2019-03-02" }, { name: "합성나", hireDate: "2024-01-08" }] },
    { workspace: "2공장", members: [{ name: "합성다", hireDate: "2026-03-16" }] },
  ])]);
  const grid = readGrid(workbook.worksheets[0] as never);
  expect(grid.map((row) => row[3])).toEqual(["사업장", "합성상사", "합성상사", "2공장"]);
  expect(parseLines(buildText(grid, true, 0, 1, 2)).map(({ name, hireDate, recordedDays, recordedRaw, error }) => [name, hireDate, recordedDays, recordedRaw, error])).toEqual([
    ["합성가", "2019-03-02", null, undefined, undefined],
    ["합성나", "2024-01-08", null, undefined, undefined],
    ["합성다", "2026-03-16", null, undefined, undefined],
  ]);
});

it("검색엔진에도 옮긴 주소를 알린다", () => {
  for (const path of ["", "/settlement", "/advanced"]) {
    expect(readFileSync(`app/tools/leave${path}/page.tsx`, "utf8")).toContain(`canonical: "https://yellowenvelope.kr/tools/leave${path}"`);
  }
});
