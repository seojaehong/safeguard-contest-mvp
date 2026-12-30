"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { leaveMovedTo, rosterSheet } from "@/lib/leave-moved";
import type { KeptRoster } from "@/lib/leave-moved";
import { getMembers, listWorkspaces } from "@/lib/leave-workspaces";
import { downloadXlsx } from "@/lib/leave-xlsx";

function keptRosters(): KeptRoster[] {
  return listWorkspaces()
    .map((ws) => ({ workspace: ws.name, members: getMembers(ws) }))
    .filter(({ members }) => members.length > 0);
}

/** 연차 도구가 옮겨 간 곳으로 보낸다. 이 브라우저에 명부가 남아 있으면 넘기지 않고 먼저 받아 가게 한다. */
export function LeaveMoved() {
  const target = leaveMovedTo(usePathname());
  const [kept, setKept] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // 처음 들어왔을 때만 정한다. 쓰는 도중에는 넘기지 않는다
    const count = keptRosters().reduce((sum, { members }) => sum + members.length, 0);
    if (count === 0) window.location.replace(leaveMovedTo(window.location.pathname));
    else setKept(count);
  }, []);

  if (!kept) {
    return (
      <section className="lv-ws lv-moved">
        <p className="lv-moved__title">연차 계산은 일의 무늬로 옮겼어요</p>
        <p className="lv-ws__note">자동으로 넘어가지 않으면 <a href={target}>일의 무늬에서 열기</a>를 눌러 주세요.</p>
      </section>
    );
  }
  return (
    <section className="lv-ws lv-moved">
      <p className="lv-moved__title">연차 계산은 일의 무늬로 옮겼어요</p>
      <p className="lv-ws__note">
        이 브라우저에 직원 {kept}명의 명부가 있어요. 새 주소로는 따라가지 않아요. 엑셀로 받은 뒤 일의 무늬에서 열어 주세요.
      </p>
      <div className="lv-moved__actions">
        <button
          type="button"
          className="lv-input__btn"
          onClick={() => {
            setFailed(false);
            downloadXlsx("연차_직원명부", [rosterSheet(keptRosters())]).catch(() => setFailed(true));
          }}
        >
          명부 엑셀로 받기
        </button>
        <a className="lv-input__btn is-ghost" href={target}>일의 무늬로 가기</a>
      </div>
      {failed && <p role="alert" className="lv-ws__note">엑셀을 만들지 못했어요. 한 번 더 눌러 주세요.</p>}
    </section>
  );
}
