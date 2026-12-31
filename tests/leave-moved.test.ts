import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { leaveMovedTo, rosterSheet, storedRosters } from "@/lib/leave-moved";
import { buildText, parseLines, readGrid } from "@/lib/leave-sheet";
import { buildWorkbook } from "@/lib/leave-xlsx";

it("세 연차 화면을 일의 무늬의 같은 화면으로 보낸다", () => {
  expect(leaveMovedTo("/tools/leave")).toBe("https://yellowenvelope.kr/tools/leave");
  expect(leaveMovedTo("/tools/leave/settlement")).toBe("https://yellowenvelope.kr/tools/leave/settlement");
  expect(leaveMovedTo("/tools/leave/advanced/")).toBe("https://yellowenvelope.kr/tools/leave/advanced");
});

it("사업장 하나의 명부를 이름과 입사일 그대로 담는다", async () => {
  const workbook = await buildWorkbook([rosterSheet({ workspace: "2공장", members: [{ name: "합성가", hireDate: "2019-03-02" }, { name: "=1+1", hireDate: "2024-01-08" }] })]);
  const grid = readGrid(workbook.worksheets[0] as never);
  expect(grid[0]).toEqual(["이름", "입사일"]);
  expect(parseLines(buildText(grid, true, 0, 1, null)).map(({ name, hireDate, error }) => [name, hireDate, error])).toEqual([
    ["합성가", "2019-03-02", undefined],
    ["=1+1", "2024-01-08", undefined],
  ]);
});

it("화면에 나오지 않는 명부도 세고, 저장소를 못 읽으면 비었다고 하지 않는다", () => {
  const store = (items: Record<string, string>) => ({ length: Object.keys(items).length, key: (i: number) => Object.keys(items)[i], getItem: (k: string) => items[k] ?? null }) as Storage;
  const one = '[{"name":"합성가","hireDate":"2019-03-02"}]';
  expect(storedRosters(() => [store({ "safeclaw.leave.workspaces.v1": "[]", "safeclaw.leave.members.v1:a": "[]" }), store({})])).toBe(0);
  expect(storedRosters(() => [store({ "safeclaw.leave.workspaces.v1": "{깨짐" }), store({ "safeclaw.leave.members.v1:a": one })])).toBe(1);
  expect(storedRosters(() => { throw new Error("차단"); })).toBeNull();
});

it("검색엔진에도 옮긴 주소를 알린다", () => {
  for (const path of ["", "/settlement", "/advanced"]) {
    expect(readFileSync(`app/tools/leave${path}/page.tsx`, "utf8")).toContain(`canonical: "https://yellowenvelope.kr/tools/leave${path}"`);
    expect(readFileSync(`app/tools/leave${path}/page.tsx`, "utf8")).toContain(`url: "https://yellowenvelope.kr/tools/leave${path}"`);
  }
});
