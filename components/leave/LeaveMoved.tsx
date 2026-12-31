"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { leaveMovedTo, rosterSheet, storedRosters } from "@/lib/leave-moved";
import type { KeptRoster } from "@/lib/leave-moved";
import { listWorkspaces, WORKSPACES_CHANGED } from "@/lib/leave-workspaces";
import { downloadXlsx } from "@/lib/leave-xlsx";

const stored = () => storedRosters(
  () => [window.localStorage, window.sessionStorage],
  Object.fromEntries(listWorkspaces().map((ws) => [ws.id, ws.name])),
);

/** 연차 도구가 옮겨 간 곳으로 보낸다. 이 브라우저에 명부가 남아 있으면 넘기지 않고 먼저 받아 가게 한다. */
export function LeaveMoved() {
  const target = leaveMovedTo(usePathname());
  const [kept, setKept] = useState<KeptRoster[]>([]);
  const [unreadable, setUnreadable] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // 처음 들어왔을 때만 넘긴다. 쓰는 도중에는 넘기지 않는다
    const first = stored();
    if (first.rosters.length === 0 && !first.unreadable) {
      window.location.replace(leaveMovedTo(window.location.pathname));
      return;
    }
    const sync = () => {
      const now = stored();
      setKept(now.rosters);
      setUnreadable(now.unreadable);
    };
    sync();
    window.addEventListener(WORKSPACES_CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WORKSPACES_CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return (
    <section className="lv-ws lv-moved">
      <p className="lv-moved__title">연차 계산은 일의 무늬로 옮겼어요</p>
      {kept.length > 0 && (
        <p className="lv-ws__note">
          이 브라우저에 직원 명부가 있어요. 새 주소로는 따라가지 않아요. 엑셀로 받은 뒤 일의 무늬에서 열어 주세요.
        </p>
      )}
      {unreadable && (
        <p className="lv-ws__note">읽지 못한 명부가 있을 수 있어요. 필요한 명단이 아래에 다 있는지 확인해 주세요.</p>
      )}
      <div className="lv-moved__actions">
        {kept.map((roster, index) => (
          <button
            key={index}
            type="button"
            className="lv-input__btn"
            onClick={() => {
              setFailed(false);
              downloadXlsx(`연차_직원명부_${roster.workspace.replace(/[\\/:*?"<>|]/g, "_")}`, [rosterSheet(roster)]).catch(() => setFailed(true));
            }}
          >
            「{roster.workspace}」 {roster.members.length}명 엑셀로 받기
          </button>
        ))}
        <a className="lv-input__btn is-ghost" href={target}>일의 무늬로 가기</a>
      </div>
      {failed && <p role="alert" className="lv-ws__note">엑셀을 만들지 못했어요. 한 번 더 눌러 주세요.</p>}
    </section>
  );
}
