# 명세: 「처음 만들어요」 비회원 미리보기 (가벼운 안)

## 목표
로그인하지 않은 사람도 위험성평가표 화면에서 「처음 만들어요」를 끝까지 해 볼 수 있다.
업종 고르기 → 일 고르기 → 위험 질문 답하기 → **평가표 초안을 화면에서 본다.**
저장·엑셀 내려받기·사업자번호 조회는 하지 않는다. 그 자리에는 「저장하고 엑셀로 받으려면 로그인」 안내를 둔다.
로그인하면 답은 이어지지 않는다(처음부터 다시). 화면 문구로 이것을 알린다.

## 기능 플래그
- `SAFECLAW_FIRST_TIME_GUEST === "true"` 일 때만 켜진다. 꺼져 있으면 비회원 API 는 404, 비회원 화면은 지금과 똑같다.
- 업종 전체(282개)는 기존 플래그 `SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true"` 를 따른다. 꺼져 있으면 음식점 선택지만.

## 공개 인터페이스 (수락 시험이 부르는 것)

```ts
// lib/risk-v0/first-time/guest.ts
import type { HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import type { RateLimiter } from "@/lib/rate-limit";

export type GuestRequest = { method: string; action: string; body: unknown; clientKey: string };
export type GuestExtras = {
  enabled: boolean;              // SAFECLAW_FIRST_TIME_GUEST
  allIndustries: boolean;        // SAFECLAW_FIRST_TIME_ALL_INDUSTRIES
  hazards?: HazardSuggestionReader;
  limiter?: RateLimiter;         // 없으면 모듈 기본 제한기(clientKey 별)
};
export const GUEST_MAX_BODY_BYTES: number; // 32 * 1024
export function handleGuestFirstTime(req: GuestRequest, extras: GuestExtras): Promise<{ status: number; body: Record<string, unknown> }>;
```

HTTP 경로 = `POST /api/risk-v0/first-time-guest/<action>` (route 는 위 함수를 부르는 얇은 껍데기, clientKey = 요청 IP 의 해시).

### 동작(action)
| action | 본문 | 응답 |
|---|---|---|
| `jobs` | `{ business: string }` | `{ ok: true, jobs: [{ id, label, displayLabel? }] }` — 로그인판 `first-time-jobs` 와 같은 모양. allIndustries=false 면 404 `NO_ROUTE` |
| `preview` | `{ answers: { business, jobs: string[], customJob?, customOnly? } }` | 로그인판 `first-time-preview` 응답과 같은 모양(`qsetVersion`, `rows[]`, `customJobCandidates?`) 에 `hasEarlierCycles: false` 고정 |
| `draft` | `{ answers: { business, jobs, presence: Record<rowKey, "yes"\|"no"\|"unknown">, customJob?, customOnly?, customConcept? } }` | `{ ok: true, rowCount, needsCheck, rows: [{ job, hazard, controlMeasure, needsCheck: boolean }] }` |

### 지켜야 할 것(합격 기준)
1. **같은 답이면 같은 결과** — 같은 `hazards` 판독기와 같은 답으로
   - `preview` 의 `rows` 는 로그인판 `handleLedgerApi(..."first-time-preview")` 의 `rows` 와 **깊은 비교로 같다.**
   - `draft` 의 `rowCount`·`needsCheck` 는 로그인판 `"first-time"`(회차 생성)의 `rowCount`·`needsCheck` 와 같다. `presence` 가 빠지면 400.
2. **조직·사업장 없음** — 본문에 `organizationId`·`siteId` 가 있어도 쓰지 않는다(무시). 응답에 조직·사업장 값이 없다.
3. **저장·외부 조회 없음** — 저장소·파일·작업자(엑셀 변환)·사업자번호 조회·사용량 기록을 부르지 않는다. 받는 의존성은 위 `GuestExtras` 뿐이다.
4. **플래그** — `enabled=false` 면 모든 action 이 404 `NOT_FOUND`, `hazards` 를 한 번도 부르지 않는다.
5. **입력 상한** — 본문 JSON 문자열이 `GUEST_MAX_BODY_BYTES` 를 넘으면 413 `BODY_TOO_LARGE`(판독기 호출 0). 모르는 action 은 404 `NO_ROUTE`. POST 외 방법은 405. 잘못된 답(모르는 업종 등)은 400 `BAD_INPUT`.
6. **속도 제한** — 같은 `clientKey` 가 제한을 넘으면 429 `RATE_LIMITED` 와 `retryAfterSeconds`. 다른 `clientKey` 는 영향 없음. 기본 제한 = 10분에 60회.
7. **내부 코드 비노출** — 판독기 내부 연결 코드(`libraryLinks` 의 `ref`, 예 `T07287`)가 `preview`·`draft` 응답에 새지 않는다. 일 ID 는 로그인판 `first-time-jobs` 와 같은 값을 쓴다(교정 261207: 로그인판도 일 ID 로 공정 코드를 쓰므로 비회원판만 바꾸지 않는다).
8. **hazards 없음** — `hazards` 가 없으면 `preview`·`draft` 는 503 `UNCONFIGURED`.

## 화면
- 비회원이 「처음 만들어요」를 누르면(플래그 켜짐) 로그인 안내 대신 처음 만들어요 흐름이 열린다. 사업자번호 단계는 없다.
- 마지막 단계는 「평가표 초안」 표(일·위험·대책·현장 확인 표시)와 안내: 「저장하고 엑셀로 받으려면 로그인하세요. 로그인하면 처음부터 다시 답해요.」 + 로그인 링크(`/login?next=/tools/risk-ledger`).
- 로그인한 사람의 화면·동작은 바뀌지 않는다.

## 엣지 케이스(수락 시험에 넣는다)
- 음식점 업종(`korean`)과 KRAS 업종(`00001` 등, allIndustries) 각각
- `jobs` 빈 배열 + `customOnly: true` + `customJob`
- `presence` 일부만 있음 / 전부 `"no"` / 비어 있음 `{}`
- 본문 정확히 상한 바이트 / 상한+1
- 본문이 JSON 이 아님(문자열 "{" 등)은 route 에서 400 `BAD_JSON` — 함수 시험에서는 `body` 가 객체가 아님(null·숫자·배열) → 400 `BAD_INPUT`
- `organizationId`·`siteId` 가 섞인 본문
- 공정 0개 업종(KRAS 에 공정이 없는 업종 — 실제 50106·50109): 오류 없이 처리
