# 명세 ②: 「처음 만들어요」 바로 제안본 (기본 진입)

## G0 필요성
- 제품지도 자리: SafeClaw 위험성평가표(처음 만들어요).
- 지금의 대안: 컨설턴트·KRAS 화면·남의 엑셀 서식 베끼기. 우리 화면은 질문 수십 개에 답해야 초안이 나온다.
- 증거: 재홍님 판단(261207 — 「업종별로 위험성평가표를 한 번에 제안받는 것이 가장 편하다」). 사용자 행동 증거는 아직 없음.
- 가장 작은 다음 관찰: 비회원 미리보기·제안본의 사용량(어디서 그만두나)을 본 뒤 질문 방식을 남길지 정한다.

## 목표
업종을 고르면 **질문 없이 바로 위험성평가표 제안본**이 나온다. 위험 묶음(카테고리)별로 보이고, 사용자는 빼거나 「우리 사업장에 있어요」로 표시한 뒤 만든다. 질문에 하나씩 답하는 기존 방식은 「질문으로 하나씩 확인하기」 선택지로 남는다. 회원·비회원 모두 같은 흐름.

## 상태어 (G2) — 새 엔진 상태를 만들지 않는다
| 화면 말 | 엔진 값(presence) | 뜻 | 아닌 것 |
|---|---|---|---|
| 제안(현장에서 확인해 주세요) | `"unknown"` 또는 답 없음 | 업종 자료로 제안했고 사업장이 아직 확인하지 않음 → 행은 남고 현장 확인 표시 | 「위험 있음 확정」이 아니다 |
| 우리 사업장에 있어요 | `"yes"` | 사업장이 있다고 확인 | |
| 빼기 | `"no"` | 사업장에 없다고 확인 → 행 제외(제외 수에 셈) | 「모름」이 아니다 |

## 공개 인터페이스 (수락 시험이 부르는 것)

```ts
// lib/risk-v0/first-time/proposal.ts — 순수 함수, 화면과 시험이 같이 쓴다
export const PROPOSAL_DIRECT_MAX_JOBS = 12;

/** 일 목록을 받아 처음 담을 일과 일 고르기 단계를 건너뛸지 정한다. */
export function initialProposalJobs(options: { id: string }[]): { jobs: string[]; skipJobStep: boolean };
// 규칙: jobs = options 의 id 전부(원래 순서). skipJobStep = options.length >= 1 && options.length <= 12.
// options 가 0개면 { jobs: [], skipJobStep: false } (일 직접 적기로 보낸다).

export type PreviewRow = { key: string; job: string; group: string; question: string; hazard: string; controlMeasure: string; harmLabel?: string };
export type ProposalCategory = { id: string; label: string; rows: PreviewRow[] };

/** 미리보기 행을 위험 묶음으로 나눈다. label = harmLabel(있고 비어 있지 않으면) 아니면 group. 묶음 순서 = 처음 나온 순서, 묶음 안 행 순서 = 원래 순서. id 는 label 로 정한다(같은 label 은 한 묶음). 행을 잃거나 중복하지 않는다. */
export function proposalCategories(rows: PreviewRow[]): ProposalCategory[];

export type ProposalMark = "suggested" | "present" | "removed";
/** 화면 표시 → 엔진 presence. suggested 는 키를 넣지 않는다(답 없음 = unknown). present → "yes", removed → "no". marks 에 없는 rows 키도 넣지 않는다. rows 에 없는 marks 키는 버린다. */
export function presenceFromProposal(rows: PreviewRow[], marks: Record<string, ProposalMark>): Record<string, "yes" | "no">;

/** 묶음 단위 일괄 표시: 그 묶음의 모든 행 키에 mark 를 넣은 새 객체(원본 불변). */
export function markCategory(category: ProposalCategory, marks: Record<string, ProposalMark>, mark: ProposalMark): Record<string, ProposalMark>;

/** 요약: 남는 행 수(removed 아닌 것), 현장 확인 수(suggested 이거나 표시 없음), 뺀 수 */
export function proposalSummary(rows: PreviewRow[], marks: Record<string, ProposalMark>): { kept: number; needsCheck: number; removed: number };
```

### 엔진과의 일치(합격 기준)
1. 같은 rows·marks 로 `presenceFromProposal` 을 만들어 로그인판 `first-time`(회차 생성)에 넣으면 응답 `rowCount` = `proposalSummary.kept`, `excluded` = `removed`, `needsCheck` ≥ `proposalSummary.needsCheck`(「있어요」 행도 대책 문장이 없으면 현장 확인이 될 수 있어 같음이 아니라 이상). (자리 행·직접 적은 일 행이 없는 일반 경우. 시험은 fixtures 의 가짜 판독기로 만든다.)
2. `proposalCategories` 의 모든 rows 를 펼치면 원래 rows 와 같은 키 집합·같은 개수.
3. 묶음 일괄 `removed` 뒤 `presenceFromProposal` 은 그 묶음 키 전부 `"no"`, 다른 묶음 키는 그대로.

## 화면 흐름
1. 업종 고르기(지금 그대로). 음식점 3종은 일 목록이 이미 정해져 있다.
2. 일 목록을 받으면 `initialProposalJobs` 로 전부 담는다.
   - `skipJobStep` 이면 일 고르기 화면 없이 바로 3으로. 제안본 위에 「일 고치기」 링크(일 고르기 화면, 전부 체크된 상태).
   - 아니면 일 고르기 화면을 **전부 체크된 상태로** 보여 주고 안내 「우리 사업장에서 안 하는 일은 빼 주세요」.
3. **제안본 화면** — `preview` 응답 rows 를 `proposalCategories` 로 묶어 보여 준다.
   - 맨 위 요약: 「위험 N개를 제안했어요. 없는 것은 빼고, 있는 것은 표시해 주세요.」 + `proposalSummary`.
   - 묶음마다 제목·행 수, 「우리 사업장에 있어요」·「모두 빼기」 버튼. 행마다 위험 문장·대책(접기)·[있어요][빼기] 토글. 기본 표시는 「제안」.
   - 390px 에서 가로 넘침 없이(카드형). 묶음은 접기·펼치기, 처음에는 앞 3개 묶음만 펼침.
   - 아래: 「질문으로 하나씩 확인하기」 링크(기존 질문 흐름으로, 같은 일 선택 유지).
4. 만들기
   - 회원: 기존 `first-time` 생성 요청에 `presenceFromProposal` 결과를 presence 로 보낸다. 이미 평가한 회차가 있을 때 정기·수시를 묻는 기존 단계는 그대로 둔다.
   - 비회원(①의 비회원 미리보기가 켜졌을 때): `draft` 결과 표 + 로그인 안내(① 그대로).
5. 직접 적은 일(customJob) 흐름은 그대로 동작해야 한다.

## 바꾸지 않는 것
- 엔진(`draft.ts`·`questions.ts`)·판정표·API 응답 모양. 로그인판 질문 흐름은 「질문으로 하나씩 확인하기」로 그대로 들어갈 수 있어야 한다.
- 전수 재현(`scripts/first-time-repro-all.mjs`) 표가 master 와 같아야 한다.

## 엣지 케이스
- 일 0개 업종(50106·50109) → skipJobStep false, 직접 적기 안내
- 일 정확히 12개 → skip, 13개 → 일 고르기
- harmLabel 이 빈 문자열인 행 → group 으로 묶임
- 같은 label 이 떨어져 나와도 한 묶음
- marks 에 rows 에 없는 키 → 버림
- 전부 removed → kept 0 (만들기 버튼은 막고 「하나 이상 남겨 주세요」)
- 묶음 일괄 표시 후 한 행만 되돌리기
