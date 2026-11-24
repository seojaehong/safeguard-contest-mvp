// 천장크레인 모델 사업장 견본 3종 — 교육용 모델 사업장의 평가표를 구조째 옮긴 시험 입력(사업장명·인원·수치는 예시, 실명 아님).
//   사례 A: 빈도·강도법 5×4(곱) 12행 · 사례 B: 위험성 수준 3단계 판단법 8행(도급인·수급인 공동평가)
//   사례 C: 체크리스트 12항목 + 핵심요인 기술법(OPS) 한 장
// 칸 글자는 서식 표기 그대로 둔다(「1·4·4」「12. 15.」「즉시」「매일/ 수급인반장」). 모듈 입력 모양으로 바꾸는 일은 시험 파일이 한다.
// 예외: 사례 A 의 「담당/기한」 한 칸은 담당(owner)·기한(due)으로 미리 나눠 두었다(기한 글자는 그대로). 「개선 후 = 가·중·위」와
// 사례 B 의 「확인주기/ 담당」은 한 칸 그대로 두고 시험 파일이 나눈다 — 실제 서식 바인딩에는 이런 합친 칸을 나누는 기능이 없다.
// 날짜가 원 서식에 없는 곳(평가일 「2026. 11. .」, 참여·공유 일자)은 시험 파일에서 합성값으로 채우고 그렇게 표시한다.

// ── 사례 A ─────────────────────────────────────────────

/** 판단 기준(사전 마련): 위험성 = 가능성(1~5) × 중대성(1~4). 8 은 조건부 허용 */
export const CASE_A_SCALE = {
  name: "빈도·강도 5×4(곱, 조건부 8)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성(빈도) 5최상~1최하", values: [1, 2, 3, 4, 5] },
    { label: "중대성(강도) 4대~1최소", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 3, grade: "매우낮음" },
    { min: 4, max: 6, grade: "낮음" },
    { min: 8, max: 8, grade: "보통" },
    { min: 9, max: 12, grade: "높음" },
    { min: 15, max: 20, grade: "매우높음" }
  ],
  acceptableGrades: ["매우낮음", "낮음"]
} as const;

/** 허용 불가 등급(9~12 높음 · 15~20 매우높음) · 조건부 허용 등급(8 보통) */
export const CASE_A_UNACCEPTABLE_GRADES = ["높음", "매우높음"] as const;
export const CASE_A_CONDITIONAL_GRADES = ["보통"] as const;

export type CaseARow = {
  no: number;
  task: string;
  hazard: string;
  accidentType: string;
  legal: string;
  current: string;
  likelihood: number;
  severity: number;
  /** 서식에 적힌 위험성(계산값과 같아야 한다) */
  risk: number;
  measure: string;
  /** 「개선 후 = 가·중·위」 한 칸 표기 그대로 */
  after: string;
  owner: string;
  due: string;
};

export const CASE_A_ROWS: readonly CaseARow[] = [
  { no: 1, task: "입고·하역(줄걸이)", hazard: "마모·절단·소선 단선된 섬유벨트·와이어로프 슬링을 그대로 사용", accidentType: "맞음·깔림", legal: "안전보건규칙 제163·166·169조", current: "작업자 육안 확인(기록 없음)", likelihood: 4, severity: 4, risk: 16, measure: "사용 전 점검표·월별 색상 태그 도입, 폐기기준 게시, 불량 슬링 즉시 절단 폐기", after: "1·4·4", owner: "생산팀장", due: "12. 15." },
  { no: 2, task: "양중(No.1)", hazard: "훅 해지장치가 파손된 채 사용 → 슬링 이탈", accidentType: "맞음", legal: "제137조, 별표3", current: "없음(파손 방치)", likelihood: 3, severity: 4, risk: 12, measure: "해지장치 교체, 작업시작 전 점검표에 해지장치 항목 추가", after: "1·4·4", owner: "설비보전", due: "11. 30." },
  { no: 3, task: "양중이동", hazard: "인양 하물 아래·이동경로로 근로자가 지나감", accidentType: "깔림·맞음", legal: "제146조", current: "구두 주의", likelihood: 4, severity: 4, risk: 16, measure: "주행구역 바닥 표시·출입금지, 인양 중 경광등·경보음, 신호수가 이동경로 통제", after: "2·4·8", owner: "관리감독자", due: "12. 15." },
  { no: 4, task: "장척물 양중", hazard: "짧은 슬링으로 줄걸이 각도 90° 이상 → 슬링 과부하 파단", accidentType: "맞음", legal: "제163조", current: "작업자 경험에 의존", likelihood: 3, severity: 4, risk: 12, measure: "부재 길이별 슬링 선정표 게시, 각도 60° 이내 원칙, 장척물은 리프팅빔 사용", after: "1·4·4", owner: "생산팀장", due: "'27. 1. 31." },
  { no: 5, task: "신호", hazard: "신호수 미지정, 작업자마다 수신호가 다름", accidentType: "끼임·맞음", legal: "제40조", current: "관행적 수신호", likelihood: 3, severity: 3, risk: 9, measure: "크레인별 신호수 지정(조끼), 표준 신호방법 게시·교육, 무전기 지급", after: "1·3·3", owner: "안전관리자", due: "12. 15." },
  { no: 6, task: "설비상태", hazard: "권과방지·과부하방지·비상정지·제동장치 확인이 서명만으로 끝남", accidentType: "맞음·충돌", legal: "제134·135조, 별표3", current: "안전검사 합격(2025), 점검표 서명", likelihood: 2, severity: 4, risk: 8, measure: "작업시작 전 실제 작동시험 후 서명, 점검표 크레인별 현장 비치", after: "1·4·4", owner: "운전원", due: "즉시" },
  { no: 7, task: "리모컨 조작", hazard: "크레인 번호 표시 없는 무선 리모컨 혼동·오조작", accidentType: "끼임·충돌", legal: "산안법 제38조", current: "리모컨 공용 보관", likelihood: 2, severity: 4, risk: 8, measure: "리모컨·크레인 번호·색상 일치 표시, 사용 후 키 회수, 비상정지 시험", after: "1·4·4", owner: "설비보전", due: "11. 30." },
  { no: 8, task: "조립정반", hazard: "하물 흔들림·회전으로 주변 작업자·적치물과 충돌", accidentType: "부딪힘", legal: "산안법 제38조, 제146조", current: "손으로 하물을 잡아 유도", likelihood: 3, severity: 3, risk: 9, measure: "보조로프(태그라인) 사용, 저속 주행, 이동경로 적치물 정리", after: "1·3·3", owner: "관리감독자", due: "12. 15." },
  { no: 9, task: "적치·하강", hazard: "받침목 없이 내린 뒤 슬링을 빼다가 손·발 끼임", accidentType: "끼임", legal: "산안법 제38조", current: "없음", likelihood: 3, severity: 3, risk: 9, measure: "받침목 미리 배치, 슬링 회수용 갈고리 사용, 하강 중 손 넣지 않기", after: "1·3·3", owner: "관리감독자", due: "12. 15." },
  { no: 10, task: "완료품 이동", hazard: "바닥의 하물을 비스듬히 끌어올림(사선인양) → 진자운동·와이어로프 난권", accidentType: "맞음·부딪힘", legal: "제146조", current: "없음", likelihood: 3, severity: 4, risk: 12, measure: "훅을 무게중심 바로 위로 옮긴 뒤 인양, 사선인양 금지 교육", after: "1·4·4", owner: "운전원", due: "즉시" },
  { no: 11, task: "3동 양중(5t)", hazard: "중량을 모르고 인양 → 정격하중 초과", accidentType: "맞음·전도", legal: "제133·135조", current: "과부하방지장치 설치", likelihood: 2, severity: 4, risk: 8, measure: "부재 중량표 비치·부재에 중량 표기, 5t 초과품은 10t 크레인 동에서 처리", after: "1·4·4", owner: "생산팀장", due: "12. 31." },
  { no: 12, task: "출하상차", hazard: "트레일러 적재함 위 고박 작업자와 하강 하물 사이 협착·추락", accidentType: "끼임·떨어짐", legal: "제146조, 제187조", current: "없음", likelihood: 3, severity: 3, risk: 9, measure: "하물 하강 중 적재함 탑승 금지, 고박은 지상 또는 승강설비에서", after: "1·3·3", owner: "출하반장", due: "12. 15." }
];

/** 요약 쪽에 적힌 값(행 자료로 다시 세어 대조한다) */
export const CASE_A_SUMMARY = { unacceptableBefore: 9, unacceptableAfter: 0, averageBefore: 10.7, averageAfter: 4.0, reductionPercent: 63, conditionalResidual: 1, conditionalResidualNo: 3 } as const;

// ── 사례 B ─────────────────────────────────────────────

/** 판단 기준: 상(허용불가·작업 종료까지 매일 확인) · 중(허용불가·주 1회 이상 확인) · 하(허용 가능) */
export const CASE_B_ACCEPTABLE_LEVELS = ["하"] as const;

export type CaseBRow = { no: number; task: string; hazard: string; legal: string; before: "상" | "중" | "하"; measure: string; after: "상" | "중" | "하"; /** 「확인주기/ 담당」 한 칸 표기 그대로 */ cycleOwner: string };

export const CASE_B_ROWS: readonly CaseBRow[] = [
  { no: 1, task: "거더·런웨이 위 작업", hazard: "점검통로 난간 일부 없음, 안전대 걸 곳 없이 이동 → 떨어짐(약 9m)", legal: "제42조, 제44조", before: "상", measure: "수평 구명줄 설치·안전대 체결, 고소작업대 병행, 난간 보수(1월)", after: "중", cycleOwner: "매일/ 수급인반장" },
  { no: 2, task: "정비 중", hazard: "주전원 미차단 상태에서 불시 기동·오조작 → 끼임", legal: "제92조", before: "상", measure: "주전원 차단·잠금·표지(LOTO), 리모컨 키 회수 보관", after: "하", cycleOwner: "작업전/ 설비보전" },
  { no: 3, task: "같은 주행로", hazard: "인접 크레인 No.2 접근 → 충돌, 거더와 기둥 사이 끼임", legal: "제139조", before: "상", measure: "주행로 스토퍼 설치, 감시인 배치, No.2 운행중지 공지", after: "하", cycleOwner: "작업전/ 관리감독자" },
  { no: 4, task: "급전설비", hazard: "주행 급전 트롤리선 충전부 접촉 → 감전", legal: "제301조", before: "상", measure: "정전 후 잠금·검전, 절연보호구, 충전부 절연커버", after: "하", cycleOwner: "작업전/ 전기담당" },
  { no: 5, task: "와이어로프 교체", hazard: "로프 반발·드럼 회전 → 맞음·끼임", legal: "산안법 제38조, 제166조", before: "중", measure: "로프 끝단 고정, 교체 절차서, 저속(인칭) 운전", after: "하", cycleOwner: "작업중/ 수급인반장" },
  { no: 6, task: "고소정비", hazard: "공구·부품 낙하 → 아래 근로자 맞음", legal: "제14조", before: "상", measure: "하부 출입통제구역, 공구 낙하방지끈, 감시인", after: "하", cycleOwner: "작업중/ 감시인" },
  { no: 7, task: "부품운반", hazard: "브레이크·감속기 부품 수작업 운반 → 요통·손 끼임", legal: "산안법 제38조", before: "중", measure: "체인블록으로 보조 인양, 2인 1조", after: "하", cycleOwner: "작업중/ 수급인반장" },
  { no: 8, task: "시운전·인계", hazard: "권과방지·과부하방지장치 미복구 상태로 인계 → 다음 작업 낙하", legal: "제134조, 별표3", before: "중", measure: "시운전 점검표(무부하·정격하중 시험), 인수인계 서명", after: "하", cycleOwner: "종료시/ 설비보전" }
];

export const CASE_B_SUMMARY = { before: { 상: 5, 중: 3 }, after: { 중: 1, 하: 7 } } as const;

/** 공동평가 참여 구성(소속별 인원) — 수급인 정비업체 3명 + 도급인 설비보전 2명 */
export const CASE_B_JOINT = { contractorWorkers: 3, principalWorkers: 2 } as const;

// ── 사례 C ─────────────────────────────────────────────

export type CaseCItem = { no: number; item: string; basis: string; result: "적합" | "부적합"; action: string };

export const CASE_C_ITEMS: readonly CaseCItem[] = [
  { no: 1, item: "정격하중을 크레인·호이스트에 보기 쉽게 표시", basis: "제133조", result: "적합", action: "—" },
  { no: 2, item: "권과방지장치 작동(작업시작 전 확인)", basis: "제134조, 별표3", result: "부적합", action: "리밋스위치 조정, 매일 작동 확인" },
  { no: 3, item: "과부하방지장치 설치·작동", basis: "제134·135조", result: "적합", action: "—" },
  { no: 4, item: "펜던트 비상정지 버튼·방향표시 판독 가능", basis: "제134조", result: "부적합", action: "펜던트 교체, 방향표시 부착" },
  { no: 5, item: "훅 해지장치 정상", basis: "제137조", result: "부적합", action: "해지장치 교체" },
  { no: 6, item: "와이어로프 폐기기준 점검(소선 단선 10%·지름 감소 7%·꼬임·변형·부식)", basis: "제166조", result: "적합", action: "—" },
  { no: 7, item: "슬링·샤클 사용하중 표시, 안전계수 충족", basis: "제163·168·169조", result: "부적합", action: "표시 없는 용구 폐기, 표시 제품 구매" },
  { no: 8, item: "안전검사 유효기간 내(2년 주기)", basis: "법 제93조, 규칙 제126조", result: "적합", action: "—" },
  { no: 9, item: "주행로·레일 상태 작업시작 전 점검", basis: "별표3", result: "적합", action: "—" },
  { no: 10, item: "크레인 작업 근로자 특별교육(1톤 이상)", basis: "시행규칙 별표5", result: "부적합", action: "특별교육 실시(외부 위탁)" },
  { no: 11, item: "일정한 신호방법 지정·게시", basis: "제40조", result: "부적합", action: "표준 신호도 게시" },
  { no: 12, item: "위험성평가 결과 공유(TBM·게시)·기록", basis: "법 제36조", result: "부적합", action: "OPS 게시, 매일 TBM" }
];

export const CASE_C_SUMMARY = { conforming: 5, total: 12, percent: 42 } as const;

/** OPS 한 장 — 핵심 위험 2개와 지켜야 할 다섯 가지. 서식은 규칙을 위험별로 나누지 않는다 */
export const CASE_C_OPS = {
  title: "금형 인양·이동(2.8t 전동 호이스트)",
  sharing: "매일 작업 전 TBM · 현장 게시",
  hazards: ["슬링 이탈·파단 → 금형 낙하·깔림", "펜던트 조작자가 하물과 벽 사이에 끼임"],
  rules: [
    "작업 전 3가지 확인: 권과방지장치·브레이크·훅 해지장치",
    "무게 먼저 확인: 금형 중량이 정격하중 2.8t 이하인지 표기로 확인",
    "조금 들고 멈추기: 바닥에서 살짝 들어 일단 정지 → 줄걸이·균형 확인 후 인양",
    "서는 위치: 하물 아래, 하물과 벽 사이에 서지 않는다. 측후방에서 조작",
    "사용 후 정리: 훅을 올려 두고 펜던트는 정해진 자리에 건다"
  ]
} as const;
