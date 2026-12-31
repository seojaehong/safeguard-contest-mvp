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

it("목록이나 기억하기와 상관없이 저장소에 남은 명부를 모두 내준다", () => {
  const store = (items: Record<string, string>) => ({ length: Object.keys(items).length, key: (i: number) => Object.keys(items)[i], getItem: (k: string) => items[k] ?? null }) as Storage;
  const key = "safeclaw.leave.members.v1:";
  const one = '[{"name":"합성가","hireDate":"2019-03-02"}]';
  const two = '[{"name":"합성나","hireDate":"2020-01-02"},{"name":"합성다"}]';
  const got = (stores: Storage[], names = {}) => { const { rosters, unreadable } = storedRosters(stores.map((s) => () => s), new Map(Object.entries(names))); return [rosters.map((r) => [r.workspace, r.members.map((m) => m.name).join()]), unreadable]; };
  expect(got([store({ "safeclaw.leave.workspaces.v1": "[]", [key + "a"]: "[]" }), store({})])).toEqual([[], false]);
  // 같은 사업장의 서로 다른 명부는 둘 다, 똑같은 사본은 한 번
  expect(got([store({ [key + "a"]: one }), store({ [key + "a"]: two })], { a: "합성상사" })).toEqual([[["합성상사", "합성가"], ["합성상사 (2)", "합성나,합성다"]], false]);
  expect(got([store({ [key + "a"]: one }), store({ [key + "a"]: one })], { a: "합성상사" })).toEqual([[["합성상사", "합성가"]], false]);
  expect(got([store({ [key + "a"]: one, [key + "b"]: "{깨짐" })])).toEqual([[["이름 없는 사업장", "합성가"]], true]);
  expect(got([store({ [key + "a"]: one, [key + "b"]: two, [key + "c"]: one })], { a: "서울", b: "서울 (2)", c: "서울" })[0]).toEqual([["서울", "합성가"], ["서울 (2)", "합성나,합성다"], ["서울 (3)", "합성가"]]);
  // 저장소 하나가 막혀도 다른 쪽 명부는 내준다
  const half = storedRosters([() => { throw new Error("차단"); }, () => store({ [key + "a"]: one })], new Map());
  expect([half.rosters.length, half.unreadable]).toEqual([1, true]);
});

it("검색엔진에도 옮긴 주소를 알린다", () => {
  for (const path of ["", "/settlement", "/advanced"]) {
    expect(readFileSync(`app/tools/leave${path}/page.tsx`, "utf8")).toContain(`canonical: "https://yellowenvelope.kr/tools/leave${path}"`);
    expect(readFileSync(`app/tools/leave${path}/page.tsx`, "utf8")).toContain(`url: "https://yellowenvelope.kr/tools/leave${path}"`);
  }
});
