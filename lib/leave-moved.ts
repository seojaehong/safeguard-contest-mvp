/**
 * 연차 도구를 일의 무늬로 옮김(2026-12-31) — 옮긴 주소와, 이 브라우저에 남은 명부를 엑셀로 옮길 때 쓰는 값.
 * 명부는 브라우저 저장소에만 있어 다른 주소로 따라가지 않는다. 그래서 명부가 있으면 자동으로 넘기지 않는다.
 */
import { MEMBERS_PREFIX } from "./leave-workspaces";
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

const text = (value: unknown) => typeof value === "string" ? value : "";

/**
 * 저장소에 남은 명부를 그대로 모은다. 사업장 목록이나 기억하기 설정을 거치지 않으므로, 목록이 깨졌거나 다른 탭에서
 * 기억하기를 바꿔 화면에 안 나오는 명부도 빠지지 않는다. 읽지 못한 것이 있으면 unreadable 로 알린다.
 */
export function storedRosters(stores: (() => Storage)[], names: Map<string, string>): { rosters: KeptRoster[]; unreadable: boolean } {
  const rosters: KeptRoster[] = [];
  const seen = new Set<string>();
  const used = new Set<string>();
  let unreadable = false;
  for (const open of stores) {
    try {
      const store = open();
      for (const key of Array.from({ length: store.length }, (_, i) => store.key(i))) {
        const raw = key?.startsWith(MEMBERS_PREFIX) ? store.getItem(key) : null;
        if (!key || !raw || seen.has(key + raw)) continue;
        seen.add(key + raw);
        try {
          const rows: unknown = JSON.parse(raw);
          if (!Array.isArray(rows)) throw new Error("명부가 아님");
          if (rows.length === 0) continue;
          const members = rows.map((row) => ({ name: text(row?.name), hireDate: text(row?.hireDate) }));
          const name = names.get(key.slice(MEMBERS_PREFIX.length)) ?? "이름 없는 사업장";
          let label = name;
          for (let nth = 2; used.has(label); nth += 1) label = `${name} (${nth})`;
          used.add(label);
          rosters.push({ workspace: label, members });
        } catch {
          unreadable = true;
        }
      }
    } catch {
      unreadable = true;
    }
  }
  return { rosters, unreadable };
}

/** 일의 무늬가 읽는 칸만 담는다. 파일 하나를 사업장 하나로 읽으므로 사업장마다 따로 받는다. */
export function rosterSheet({ members }: KeptRoster): SheetSpec {
  return { name: "명부", header: ["이름", "입사일"], widths: [16, 14], rows: members.map((m) => [m.name, m.hireDate]) };
}
