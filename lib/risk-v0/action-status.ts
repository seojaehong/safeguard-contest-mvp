// 조치 상태 전이(FR-07) — ra_actions 의 6상태(013 의 5상태 + 015 의 보류). 상태 변경은 ra_action_events 에 한 줄 추가하는 길 하나뿐이다
// (DB 트리거 ra_apply_action_event 가 조치의 현재 칸을 갱신한다). 이 표가 허용하는 전이만 서비스가 넣는다.
//   예정 → 진행 → 증빙 제출 → 효과 확인
//                         ↘ 재조치 → 진행
//   효과 확인 → 재조치(재발·효과 없음)
//   보류(2026-11-23 결정): 아직 끝나지 않은 일(예정·진행·재조치)만 멈춘다 → 다시 예정 또는 진행으로.
//     증빙 제출·효과 확인은 보류로 가지 않는다(증빙 뒤 멈춤은 재조치로). 보류에서 바로 증빙 제출·효과 확인으로도 가지 않는다.
export const ACTION_STATUSES = ["planned", "in_progress", "evidence_submitted", "effect_verified", "redo", "on_hold"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  planned: "예정",
  in_progress: "진행",
  evidence_submitted: "증빙 제출",
  effect_verified: "효과 확인",
  redo: "재조치",
  on_hold: "보류"
};

export const ACTION_TRANSITIONS: Record<ActionStatus, readonly ActionStatus[]> = {
  planned: ["in_progress", "on_hold"],
  in_progress: ["evidence_submitted", "on_hold"],
  evidence_submitted: ["effect_verified", "redo"],
  effect_verified: ["redo"],
  redo: ["in_progress", "on_hold"],
  on_hold: ["planned", "in_progress"]
};

export const CONTROL_STAGES = ["elimination", "engineering", "administrative", "ppe"] as const;
export type ControlStage = (typeof CONTROL_STAGES)[number];

export function isActionStatus(value: unknown): value is ActionStatus {
  return (ACTION_STATUSES as readonly unknown[]).includes(value);
}

export type TransitionInput = { from: ActionStatus; to: unknown; existingEvidence: number; newEvidence: number; checkedBy?: string | null; checkedOn?: string | null };

/** 허용 전이와 DB 전제(증빙 제출·효과 확인엔 증빙, 효과 확인엔 확인자·확인일)를 DB 보다 먼저 본다. 오류 글이면 거절. */
export function transitionError(input: TransitionInput): string | null {
  if (!isActionStatus(input.to)) return `모르는 상태: ${String(input.to)}`;
  if (!ACTION_TRANSITIONS[input.from].includes(input.to)) {
    return `「${ACTION_STATUS_LABELS[input.from]}」에서 「${ACTION_STATUS_LABELS[input.to]}」(으)로 바꿀 수 없다(가능: ${ACTION_TRANSITIONS[input.from].map((s) => ACTION_STATUS_LABELS[s]).join("·")})`;
  }
  if ((input.to === "evidence_submitted" || input.to === "effect_verified") && input.existingEvidence + input.newEvidence === 0) return "증빙이 하나 이상 필요하다";
  if (input.to === "effect_verified") {
    if (!String(input.checkedBy ?? "").trim()) return "효과 확인자 이름이 필요하다";
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(input.checkedOn ?? ""))) return "효과 확인일(YYYY-MM-DD)이 필요하다";
  }
  return null;
}

export const CONTROL_STAGE_LABELS: Readonly<Record<ControlStage, string>> = {
  elimination: "① 제거·대체",
  engineering: "② 공학적",
  administrative: "③ 관리적",
  ppe: "④ 개인보호구"
};
