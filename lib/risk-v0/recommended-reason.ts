/** 처음 만든 평가표 추천값의 이유 한 줄(261201). 초안·고치기 화면이 같은 문장을 쓴다 — 화면에서도 불러 쓰도록 의존성 없음 */
export function recommendedReason(riskLevel: string, severity: number): string {
  return `추천값 ${riskLevel} — 이 위험의 중대성 ${severity}(4단계 중)에서 정했어요. 현장 사정에 맞게 바꿀 수 있어요.`;
}
