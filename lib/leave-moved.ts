/**
 * 연차 도구를 일의 무늬로 옮김(2026-12-31) — 옮긴 주소와, 이 브라우저에 남은 명부를 엑셀로 옮길 때 쓰는 값.
 * 명부는 브라우저 저장소에만 있어 다른 주소로 따라가지 않는다. 그래서 명부가 있으면 자동으로 넘기지 않는다.
 */
import type { SheetSpec } from "./leave-xlsx";

const MOVED: Record<string, string> = {
  "/tools/leave": "https://yellowenvelope.kr/tools/leave",
  "/tools/leave/settlement": "https://yellowenvelope.kr/tools/leave/settlement",
  "/tools/leave/advanced": "https://yellowenvelope.kr/tools/leave/advanced",
};

export function leaveMovedTo(pathname: string): string {
  return MOVED[pathname.replace(/\/+$/, "")] ?? MOVED["/tools/leave"];
}

export type KeptRoster = { workspace: string; members: { name: string; hireDate: string }[] };

/**
 * 일의 무늬가 읽는 순서(이름·입사일·연차일수)대로 한 시트에 담는다. 일의 무늬는 첫 시트만 읽는다.
 * 셋째 칸은 연차일수로 읽히므로 비워 두고, 사업장은 읽지 않는 넷째 칸에 적는다.
 */
export function rosterSheet(rosters: KeptRoster[]): SheetSpec {
  return {
    name: "명부",
    header: ["이름", "입사일", "연차일수", "사업장"],
    widths: [16, 14, 12, 24],
    rows: rosters.flatMap(({ workspace, members }) => members.map((m) => [m.name, m.hireDate, null, workspace])),
  };
}
