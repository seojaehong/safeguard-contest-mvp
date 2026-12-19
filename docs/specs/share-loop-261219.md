# 공유·취합·정리 루프 (SafeClaw, 드랍 뒤 첫 업데이트) — 명세 v1 (261219)

## 목표 (대표 지시 원문 요지)
위험성평가 결과를 **근로자에게 공유하는 일, 근로자 확인·의견을 취합하는 일, 그것을 법정 기록으로 정리하는 일**을 SafeClaw가 대신한다. 사업주는 버튼 하나, 근로자는 폰에서 한 화면. 토스처럼: 한 화면 한 일, 입력 최소, 쉬운 말.
순회 점검(사람이 현장을 도는 참여)은 도구가 대신할 수 없다 — 그것은 사업주가 「했어요」 한 번 누르는 기록으로만 남긴다.

## 법 기준 (원문 확인 261219, 시행 2026-12-08)
- 시행규칙 제37조의2: 참여는 사업장 순회 점검이 기본, 설문·면담·의견 수렴은 병행. 순회가 불가한 특별한 사정이 있을 때만 그 방법들로 대신.
- 시행규칙 제37조의3: 공유 = 실시 전 「실시 일정」, 실시 후 「파악한 유해·위험요인, 위험성 수준 결정 결과, 개선대책 수립 내용 및 이행 결과」.
- 고시 제2026-73호 제17조①6: 「전자적인 방법을 통한 전달」은 공유 방법으로 인정. ②: 신규 채용·작업 변경 근로자는 작업 시작 전 공유.
- 시행규칙 제37조의4①: 기록에 「위험성평가에 참여한 근로자 및 근로자대표」 포함, 3년 보존.

## 사용자 흐름
1. 사업주(로그인, 사업장 주인) — 평가표 회차 화면에서 「근로자에게 보내기」 → 실시 전(일정)/실시 후(결과) 중 고름 → 링크 1개가 생긴다(복사 버튼, 카톡·문자에 붙여넣기). 받는 사람 명단을 미리 입력하지 않는다.
   - 처음 보낼 때 처리위탁 동의(기존 026 `processing_agreements`, 버전 "2026-12-24")가 없으면 동의 카드를 먼저 띄운다. 동의 없이는 링크를 만들 수 없다(409 `processing_agreement_required`).
2. 근로자(비로그인, 폰) — 링크를 열면 한 화면:
   - 실시 전: 사업장명·회차·실시 일정.
   - 실시 후: 위험요인 목록 — 요인 이름, 위험성 수준, 개선대책, 이행 결과(완료일 또는 「진행 중」).
   - 맨 아래: 이름 칸(필수, 1~20자) · 「이것도 위험해요」 한 줄(선택, 300자) · 「확인했어요」 버튼. 신규·작업 변경 근로자 체크박스(선택, 「이번에 새로 왔거나 일이 바뀌었어요」).
   - 보낸 뒤: 「확인됐어요」 화면. 같은 기기에서 다시 열면 확인한 상태를 보여 준다.
3. 정리(자동, 사업주 입력 0):
   - 링크 하나 = 공유 기록 하나. 첫 확인이 들어오면 공유 기록이 생기고, 확인이 더 오면 인원이 갱신된다: timing = 링크의 시점, method = `electronic`, shared_at = 첫 확인 시각, audience_count = 확인한 사람 수, for_new_or_changed_workers = 체크한 사람이 1명 이상, evidence_refs 에 `{ shareLinkId }` 와 (실시 후면) `{ resultConfirmed: true }`.
   - 근로자 의견(「이것도 위험해요」)이 1건 이상이면 참여 기록 하나: stage = `hazard_identification`, method = `survey`(설문 병행), participant_count = 의견을 낸 사람 수, method_detail = 「SafeClaw 공유 링크 의견 회신」. **method 는 절대 `site_walkthrough` 가 아니다.** 이 기록만으로 RQ-P03(순회 점검 기록·사정 없음) 경고가 사라지면 안 된다.
   - 확인한 근로자 이름·확인 시각 목록은 회차 화면 「확인한 사람」과 엑셀(참여·공유 기록 시트)에 나온다 — 제37조의4①2 「참여한 근로자」 기록. 이름은 공유 링크 확인 표에만 저장하고, 기존 참여 기록 본문(NAME_KEYS 금지)에는 넣지 않는다.
   - 의견은 회차 화면 「근로자 의견」 목록으로 모이고, 각 의견에 「위험요인으로 추가」 버튼(누르면 다음 회차 후보 행). 자동으로 평가표 행을 만들지 않는다.

## 공개 인터페이스 (수락 시험이 기대는 것)
새 모듈 `lib/risk-v0/share-loop.ts` — 순수 함수(입출력만, DB·네트워크 없음):

```ts
export type ShareLoopTiming = "before" | "after";
export type ShareLoopCycleSnapshot = {
  siteName: string; cycleLabel: string; scheduleText: string | null;
  rows: { hazard: string; riskLevel: string | null; controls: string | null; completedAt: string | null; status: string | null }[];
  // 아래는 스냅숏에 섞여 들어와도 공유 내용에 나오면 안 되는 값들
  ownerEmail?: string; ownerId?: string; internalNote?: string;
};
export type ShareLoopContent =
  | { timing: "before"; siteName: string; cycleLabel: string; scheduleText: string }
  | { timing: "after"; siteName: string; cycleLabel: string; items: { hazard: string; riskLevel: string; controls: string; result: string }[] };

/** before = 일정만(일정이 없으면 throw 또는 오류 반환 — 일정 없는 실시 전 공유는 만들지 않는다), after = 4항목. result = 완료일(YYYY-MM-DD) 또는 「진행 중」. 빈 값은 「-」. ownerEmail·ownerId·internalNote 는 어디에도 나오지 않는다. */
export function buildShareLoopContent(snapshot: ShareLoopCycleSnapshot, timing: ShareLoopTiming): ShareLoopContent | { error: string };

export type ShareLoopAckInput = { displayName: string; hazardNote: string | null; newOrChanged: boolean };
/** displayName: 앞뒤 공백 제거 후 1~20자 필수. hazardNote: 300자 초과면 오류, 빈 문자열은 null. 주민등록번호 모양(######-#######)이나 휴대전화 번호 모양(01#-####-####)이 이름·의견에 있으면 오류(개인정보를 받지 않는다). 알 수 없는 키는 무시. */
export function validateShareLoopAck(body: unknown): { value: ShareLoopAckInput } | { errors: { field: string; message: string }[] };

export type ShareLoopAck = ShareLoopAckInput & { ackedAt: string };
/** 확인 목록 → 공유 기록 1건(기존 SharingInput 모양). 확인 0건이면 null. 같은 이름(앞뒤 공백·대소문자 무시)은 1명으로 센다. */
export function summarizeShareLoopAcks(acks: ShareLoopAck[], link: { id: string; timing: ShareLoopTiming }): {
  timing: ShareLoopTiming; method: "electronic"; shared_at: string; audience: string; audience_count: number;
  for_new_or_changed_workers: boolean; evidence_refs: ({ shareLinkId: string } | { resultConfirmed: true })[]; note: string;
} | null;
/** 의견이 있는 확인 → 참여 기록 1건 또는 null. stage hazard_identification, method survey 고정. */
export function shareLoopParticipation(acks: ShareLoopAck[], link: { id: string }): {
  stage: "hazard_identification"; method: "survey"; method_detail: string; held_at: string; participant_count: number;
  participant_roles: string; walkthrough_exception_reason: null; worker_rep_requested: null; worker_rep_participated: null; note: string;
} | null;
```

기존 `lib/risk-v0/quality.ts` `evaluateQuality(input)` 의 동작 계약(바꾸지 않는다):
- 참여 기록이 `method: "survey"` 만 있고 순회 점검 기록·순회 못 한 사정이 없으면 RQ-P03 이 그대로 나온다.
- 공유 입력에 `{ timing: "after", forNewOrChangedWorkers: true, resultSharingMethod: true }` 가 있으면 RQ-S03 이 나오지 않는다.

## 범위 밖 (이번에 하지 않음)
- 문자·카톡 자동 발송(우리는 링크만 만든다), 작업자 명부 화면 재개, 다국어 번역(기존 공유 세션의 언어 기능은 다음 판), 순회 점검 기록 화면 개편.
- 운영 DB 반영·운영 배포 — 드랍(2026-12-24) 전에는 병합하지 않는다. 마이그레이션 파일만 만든다(027).

## 엣지 케이스 (수락 시험에 넣는다)
- 이름 공백만 / 21자 / 이모지 포함 이름(허용, 글자 수는 화면 글자 기준이 아니라 코드포인트 기준 20개).
- 의견 300자 정확히(허용) / 301자(오류) / 줄바꿈·CRLF 포함 / 전각 숫자로 쓴 전화번호(０１０-１２３４-５６７８ → 오류).
- 같은 사람 두 번 확인(「 홍길동 」, 「홍길동」) → 1명.
- 확인 0건 → 공유 기록 null. 의견 0건 → 참여 기록 null.
- 실시 전 링크인데 일정 없음 → 오류.
- 이행 결과: completedAt 이 있으면 날짜, 없고 status 가 있으면 「진행 중」, 둘 다 없으면 「-」.
- 스냅숏의 ownerEmail 이 위험요인 이름 등 어디에도 새지 않는다(JSON 문자열 전체 검색).

## QA 해석 확정 (261219)
QA-Spec 질문 15건(qa_out/questions.md)의 해석을 그대로 확정한다. 요지: 실시 전 일정이 빈 문자열·공백이면 누락, 선택 항목 생략 시 null/false, 공백뿐인 의견은 null·줄바꿈 보존, shared_at = 가장 이른 확인, held_at = 가장 이른 의견 확인, 참여 인원도 이름 중복 제거, 동일인 체크는 한 번이라도 체크면 true, 위험요인 0개인 실시 후 공유는 빈 items.
