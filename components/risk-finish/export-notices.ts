// MOEL guide pp. 58–60: a downloaded deck can omit or overflow individual hazards.
export type ExportFeedback = {
  omitted?: string[];
  omittedLabels?: Record<string, string>;
  picks?: { omitted: string[] }[];
  overflowEstimates?: unknown[];
  warnings?: (string | { code: string; message: string; at?: string })[];
};

export function exportNotices(feedback: ExportFeedback): string[] {
  const readable = (value: string) => feedback.omittedLabels?.[value] ?? (/^(?:추가-|[a-f0-9]{8}(?:$|-)|[a-f0-9]{12}:)/iu.test(value) ? "위험 요인 확인 필요" : value);
  const omitted = [...(feedback.omitted ?? []), ...(feedback.picks ?? []).flatMap(pick => pick.omitted)].map(readable);
  const notices = omitted.length ? [`자료에서 제외된 항목 · ${omitted.join(", ")}. 평가표에서 함께 확인하세요.`] : [];
  const fields: Record<string, string> = { measures: "대책", measure: "대책", situation: "위험 요인", cause: "원인", consequence: "재해 형태", owner: "담당자", due: "기한" };
  for (const estimate of feedback.overflowEstimates ?? []) {
    if (estimate && typeof estimate === "object") {
      const { slide, ref, field } = estimate as Record<string, unknown>;
      const where = [slide && `${slide}쪽`, typeof ref === "string" && readable(ref), fields[String(field)]].filter(Boolean).join(" · ");
      notices.push(`글자가 넘칠 수 있어요 · ${where || "자료 내용을 확인해 주세요"}`);
    } else notices.push(`글자가 넘칠 수 있어요 · ${estimate}`);
  }
  for (const warning of feedback.warnings ?? []) {
    notices.push(typeof warning === "string" ? warning : [warning.at, warning.message || warning.code].filter(Boolean).join(" · "));
  }
  return notices;
}
