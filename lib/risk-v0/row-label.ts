/**
 * 평가표 행 이름. 올린 서식에서 온 행은 원본 엑셀 행 번호, 새로 만든 행(처음 만들어요·직접 추가)은 표의 순서.
 * 「추가」·「추가행」 같은 내부 말은 화면에 쓰지 않는다(261201 운영 고치기 화면 실측).
 */
export function rowLabel(anchorRow: number | null | undefined, order: number | null | undefined): string {
  if (anchorRow !== null && anchorRow !== undefined) return `${anchorRow}행`;
  return order !== null && order !== undefined ? `${order}번` : "새 행";
}
