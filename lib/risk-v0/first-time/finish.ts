import { ConnectionError } from "@/lib/risk-v0/ledger-client";

export function remainingReason(rows: number, people: boolean, record = false) {
  return [
    rows && `현장 확인이 필요한 위험 ${rows}개는 확인한 뒤 적을 예정`,
    people && "근로자 참여 기록은 나중에 적을 예정",
    record && "위험성평가 실시일과 참여 근로자는 확인한 뒤 적을 예정"
  ].filter(Boolean).join(". ");
}

export async function finishSteps(
  state: { joined: boolean; confirmed: boolean; skipJoin?: boolean },
  actions: { record: () => Promise<void>; join: () => Promise<void>; confirm: () => Promise<void>; download: () => Promise<void> }
) {
  let stage = "아직 저장하지 못했어요. 다시 눌러 주세요.";
  try {
    if (!state.confirmed) {
      await actions.record();
      if (!state.joined && !state.skipJoin) {
        await actions.join();
        state.joined = true;
        stage = "참여 기록까지 저장했어요. 다시 누르면 확정부터 이어서 해요.";
      }
      await actions.confirm();
      state.confirmed = true;
    }
    stage = "평가는 확정했어요. 엑셀만 다시 받으면 돼요.";
    await actions.download();
  } catch (error) {
    throw new Error(error instanceof ConnectionError ? `인터넷 연결이 끊겼어요. ${stage}` : stage, { cause: error });
  }
}
