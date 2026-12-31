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

const MEMBERS_PREFIX = "safeclaw.leave.members.v1:";

/**
 * 저장소에 실제로 남은 명부 수. 사업장 목록이 깨졌거나 다른 탭에서 기억하기를 바꾸면 화면에 안 나오는 명부가 생긴다.
 * 그런 명부가 있는데 넘겨 버리면 되찾을 화면을 잃는다. 읽지 못하면 null.
 */
export function storedRosters(stores: () => Storage[]): number | null {
  try {
    return stores().reduce((sum, store) => sum + Array.from({ length: store.length }, (_, i) => store.key(i))
      .filter((key) => key?.startsWith(MEMBERS_PREFIX) && !["", "[]"].includes(store.getItem(key) ?? "")).length, 0);
  } catch {
    return null;
  }
}

/** 일의 무늬가 읽는 칸만 담는다. 파일 하나를 사업장 하나로 읽으므로 사업장마다 따로 받는다. */
export function rosterSheet({ members }: KeptRoster): SheetSpec {
  return { name: "명부", header: ["이름", "입사일"], widths: [16, 14], rows: members.map((m) => [m.name, m.hireDate]) };
}
