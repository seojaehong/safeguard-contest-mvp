// 위험요인 추천 응답(GET hazard-suggestions)을 화면 글로 바꾼다 — 순수 함수, 브라우저·서버 공용.
//   · 근거 조문은 「법령 제N조 제목」, 주소가 http(s) 일 때만 링크.
//   · 중대성 힌트(1~4)는 숫자 대신 짧은 말(경미~사망 가능).
//   · 내부 값(source·status·restricted·분류 코드·대문자 열거값)은 화면 글에 싣지 않는다.
import type { HazardSuggestResult, HazardSuggestion, LegalBasisRef, SourceRef } from "@/lib/risk-v0/hazard-suggest";

/** 우리 기준 중대성 힌트 1~4 → 짧은 말. 현장 평가가 우선이라 참고 표시만 한다 */
export const SEVERITY_WORDS: Readonly<Record<number, string>> = { 1: "경미", 2: "휴업 필요", 3: "중상", 4: "사망 가능" };

export type LinkText = { text: string; href: string | null };
export type SuggestionView = {
  key: string;
  hazard: string;
  measures: string[];
  /** 기인물·작업·재해 형태 낱말(코드 없이) */
  about: string | null;
  severity: string | null;
  /** 라이브러리에 아직 흡수되지 않은 확인대기 행 */
  pending: boolean;
  legal: LinkText[];
  sources: LinkText[];
};
export type SuggestionsView = { items: SuggestionView[]; summary: string };

const INTERNAL_CODE = /^[A-Z0-9_.:-]+$/u;

/** 코드·대문자 열거값이 아닌 사람 글만 */
function plain(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text && !INTERNAL_CODE.test(text) ? text : null;
}

function safeHref(url: unknown): string | null {
  const text = typeof url === "string" ? url.trim() : "";
  return /^https?:\/\/[^\s]+$/iu.test(text) ? text : null;
}

/** 「149」「149의2」 → 「제149조」「제149조의2」, 이미 「제…조」면 그대로 */
function articleText(article: string | null | undefined): string | null {
  const bare = /^(\d+)(?:의(\d+))?$/u.exec(typeof article === "string" ? article.trim() : "");
  return bare ? `제${bare[1]}조${bare[2] ? `의${bare[2]}` : ""}` : plain(article);
}

export function legalText(ref: LegalBasisRef): LinkText | null {
  const head = [plain(ref.law), articleText(ref.article), plain(ref.paragraph), plain(ref.item)].filter(Boolean).join(" ");
  const title = plain(ref.title);
  const text = [head, title].filter(Boolean).join(" ");
  return text ? { text, href: safeHref(ref.url) } : null;
}

export function sourceText(ref: SourceRef): LinkText | null {
  const title = plain(ref.title);
  const publisher = plain(ref.publisher);
  const text = title && publisher && !title.includes(publisher) ? `${title} (${publisher})` : (title ?? publisher);
  return text ? { text, href: safeHref(ref.url) } : null;
}

export function severityWord(value: unknown): string | null {
  return typeof value === "number" ? (SEVERITY_WORDS[value] ?? null) : null;
}

export function presentSuggestion(item: HazardSuggestion): SuggestionView {
  const about = [item.agent?.label, item.task?.label, item.harm?.label].map(plain).filter((v): v is string => v !== null);
  return {
    key: item.id,
    hazard: item.hazard,
    measures: item.measures.filter((m) => typeof m === "string" && m.trim() !== ""),
    about: about.length ? [...new Set(about)].join(" · ") : null,
    severity: severityWord(item.severity),
    pending: item.statusLabel === "확인 중",
    legal: item.legalBasis.map(legalText).filter((v): v is LinkText => v !== null),
    sources: item.sources.map(sourceText).filter((v): v is LinkText => v !== null)
  };
}

export function presentSuggestions(result: HazardSuggestResult): SuggestionsView {
  const { library, pending, excludedRestricted } = result.counts;
  const parts = [`참고 위험요인 ${library}건`];
  if (pending) parts.push(`확인 중 ${pending}건`);
  if (excludedRestricted) parts.push(`이용 조건으로 뺀 ${excludedRestricted}건`);
  return { items: result.items.map(presentSuggestion), summary: parts.join(" · ") };
}
