// 「산업안전법규사례연구」 기말과제 PPT 4건(과제 10·43·44·61)의 위험성평가 표를 옮긴 내부 시험 입력.
//   원본 = ra-samples-public/manual/telegram_261125/ 의 pptx 4개(과제 번호로만 부른다). 표는 pptx XML(<a:tbl>)에서,
//   과제 61 의 합동 위험성평가표·공정별 위험성평가표는 그림이라 슬라이드 그림을 열어 판독했다(「그림 판독」 표시).
// ★ 사람 이름은 넣지 않는다 — 담당 칸의 이름은 「담당A」처럼 가렸다. 회사·부대는 과제가 이미 가린 표기(A제철소·A사·B사·C사) 그대로.
// 칸 글자는 서식 표기 그대로 둔다. 한 칸 안의 줄바꿈은 "\n"(「12\n높음」·「물류반장\n11. 30.」). 슬래시로 바꾸지 않는다.
// 자료 성격 표시: real = 실제 기록(과제가 익명화) · reconstructed = 원자료를 재구성 · fictional = 교육용 가상 작성 예시 · author_example = 작성자 예시
// 발췌본(전체 행이 없는 것)의 합계는 *_SUMMARY 상수로만 둔다 — 행으로 다시 셀 수 없으므로 시험이 행에서 세지 않는다.

export type SourceKind = "real" | "reconstructed" | "fictional" | "author_example";

// ══ 과제 10 ═════════════════════════════════════════════════

/** 슬라이드 29 「교수님 서식」 빈도·강도법 평가표 3행(author_example — 공공 물놀이장 청소). 담당 칸 이름은 가렸다 */
export const CW10_PROF_FORM = {
  source: "author_example" as SourceKind,
  slide: 29,
  header: { site: "어린이물놀이장", company: "OO구청", process: "공원 물놀이장 청소", writtenOn: "2026.7.1.", managedFrom: "2026.11.01", managedTo: "2031.11.01" },
  /** 결재란 머리(사람 이름 없이 직위만) */
  approvals: ["근로자대표(공무직)", "담당자(주무관)", "관리감독자(담당 팀장)", "검토자(안전보건관리자)", "승인자(안전보건관리책임자)"],
  /** 머리글 — 2단 머리는 「위 / 아래」 */
  headers: ["공종", "단위 작업", "작업 장소", "사용 기계기구·장비", "유해·위험요인", "재해 형태", "위험성 수준 / 가능성", "위험성 수준 / 중대성", "위험성 수준 / 등급", "중점관리대상", "위험성 감소대책 / 감소대책", "위험성 감소대책 / 조치 담당자", "위험성 감소대책 / 조치 기한", "이행 확인 / 확인 일자", "이행 확인 / 확인자 서명"],
  rows: [
    { trade: "공원관리", task: "물놀이장 소독", place: "어린이 물놀이장", equipment: "소독약품", hazard: "소독약품 투입시 약품이 피부에 닿아 화상 위험", accidentType: "화상", likelihood: 3, severity: 4, grade: 12, focus: true, measure: "소독약품 취급시 보안경, 장갑 등 착용\n소독약품 물질안전보건자료 게시, 교육, 경고표시 부착, 공정별 관리요령 게시", owner: "담당A", due: "2026.7.10", checkedOn: "2026.7.10" },
    { trade: "공원관리", task: "물놀이장 청소", place: "어린이 물놀이장", equipment: "청소도구", hazard: "청소시 물기에 미끄러져 넘어질 위험", accidentType: "넘어짐", likelihood: 3, severity: 3, grade: 9, focus: false, measure: "청소시 물기 제거 후 진행\n미끄럼 방지 작업화 사용\n미끄럼주의 표지 게시", owner: "담당A", due: "2026.7.10", checkedOn: "2026.7.10" },
    { trade: "공원관리", task: "물놀이장 청소", place: "어린이 물놀이장", equipment: "청소도구", hazard: "허리를 구부리는 바닦 청소시 부적절한 자세로 요통의 위험", accidentType: "근골격계", likelihood: 2, severity: 3, grade: 6, focus: false, measure: "작업 전 스트레칭 실시\n주기적인 휴식 및 교대작업\n손잡이가 긴 청소도구 사용", owner: "담당A", due: "2026.7.10", checkedOn: "2026.7.10" }
  ]
} as const;

/** 슬라이드 20 빈도·강도법 조합 예시(author_example) — 4×4 곱, 높음 9~16 · 보통 4~8 · 낮음 1~3. 「판단기준과 허용 가능 수준은 사업장이 자체적으로 정할 수 있음」 */
export const CW10_EXAMPLE_4X4 = {
  name: "과제10 예시 4×4(곱)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성", values: [1, 2, 3, 4] },
    { label: "중대성", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 3, grade: "낮음" },
    { min: 4, max: 8, grade: "보통" },
    { min: 9, max: 16, grade: "높음" }
  ],
  acceptableGrades: ["낮음"]
} as const;

/**
 * 연구기관(FITI) 2025 하반기 빈도·강도법 3×3(real, 과제가 익명화하지 않은 기관명은 슬라이드 표기 그대로) — 슬라이드 37 발췌 7행.
 * 구간: 슬라이드 35 「2025 하반기 3×3(9점 개선)」 + 슬라이드 38 분포(낮음·보통·높음, 높음 7건 = 9점)에서 맞춘 「추정」 구간
 *   낮음 1~3 · 보통 4~6 · 높음 9. 원문 구간표는 과제에 없다(추정 표시).
 */
export const CW10_FITI_2025_SCALE = {
  name: "FITI 2025 3×3(곱, 구간 추정)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성", values: [1, 2, 3] },
    { label: "중대성", values: [1, 2, 3] }
  ],
  bands: [
    { min: 1, max: 3, grade: "낮음" },
    { min: 4, max: 6, grade: "보통" },
    { min: 9, max: 9, grade: "높음" }
  ],
  acceptableGrades: ["낮음", "보통"]
} as const;

export type Cw10FitiRow = { room: string; task: string; hazard: string; current: string; likelihood: number; severity: number; risk: number; measure: string; after: string };

export const CW10_FITI_2025_ROWS: readonly Cw10FitiRow[] = [
  { room: "무기전처리실 (803)", task: "핫플레이트 산분해", hazard: "산분해 시 유해가스 누출", current: "흄후드 배기속도 0.4 m/s 이상 유지, 배기덕트 한계치 내 시험", likelihood: 3, severity: 2, risk: 6, measure: "–", after: "–" },
  { room: "LC2실 (811)", task: "C-IC 분석", hazard: "900℃ 이상 전기로 고온 노출로 화상", current: "고온주의 표시, 관계자 외 조작 금지", likelihood: 3, severity: 2, risk: 6, measure: "–", after: "–" },
  { room: "유기전처리실2 (805)", task: "분산염료 추출", hazard: "고온 화재·화상, 유증기 노출", current: "내열장갑, 방독마스크, 흄후드 내 작업", likelihood: 2, severity: 3, risk: 6, measure: "–", after: "–" },
  { room: "가스실 (809)", task: "메탄가스 보관·취급", hazard: "가스 폭발", current: "가스실린더 안전캐비닛, 누출감지·자동차단장치", likelihood: 1, severity: 3, risk: 3, measure: "–", after: "–" },
  { room: "무기분석실 (804)", task: "폐액관리", hazard: "폐액통 수작업 운반 중 폐액 누출", current: "일정 수위 전 처리, 천천히 이동", likelihood: 3, severity: 3, risk: 9, measure: "덮개를 덮고 카트로 운반", after: "1×3=3" },
  { room: "유기전처리실1 (806)", task: "공통", hazard: "분전반 앞 적재금지 구획선 불명확 → 비상 접근 지연·감전·화재", current: "구획선 미표시", likelihood: 3, severity: 3, risk: 9, measure: "적재금지 구획선 명확히 표시", after: "1×3=3" },
  { room: "GC1실 (812)", task: "GC-MS 분석 준비", hazard: "바이알 장착 시 책상 모서리 충돌", current: "모서리 보호조치 미흡", likelihood: 3, severity: 3, risk: 9, measure: "책상 모서리 보호대 장착", after: "1×3=3" }
];

/** 슬라이드 38·42 — 103건 분포와 오기 사례(행이 없어 상수로만) */
export const CW10_FITI_2025_SUMMARY = { total: 103, spaces: 18, low: 42, medium: 54, high: 7, highAfter: 0, typicalReduction: { before: 9, after: 3 } } as const;
/** 슬라이드 42 「점수 산정 오기 사례(예: 1×2를 5로 기재)」 */
export const CW10_MISCALC = { likelihood: 1, severity: 2, written: 5 } as const;

/** 슬라이드 35 2026 하반기 5×4 — 「8 이상 감소대책 필수 · 8 미만 허용(관리 유지)」(real). 등급 글자는 판정 문구로 둔다 */
export const CW10_FITI_2026_SCALE = {
  name: "FITI 2026 5×4(곱, 8 이상 필수)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성 최하1~최상5", values: [1, 2, 3, 4, 5] },
    { label: "중대성 1~4", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 6, grade: "허용(관리 유지)" },
    { min: 8, max: 20, grade: "감소대책 필수" }
  ],
  acceptableGrades: ["허용(관리 유지)"]
} as const;

/** 슬라이드 39 체크리스트법(real) — 적정·보완·해당없음이 세 열로 갈라져 있고 표시는 「√」 */
export type Cw10ChecklistRow = { item: string; 적정: string; 보완: string; 해당없음: string; measure: string; basis: string };
export const CW10_CHECKLIST_ROWS: readonly Cw10ChecklistRow[] = [
  { item: "실험실 정리작업 시 장애물에 의한 미끄러짐·넘어짐 예방 — 바닥을 청결하게 유지하는가?", 적정: "√", 보완: "", 해당없음: "", measure: "–", basis: "제3조(전도의 방지)" },
  { item: "실험 종료 후 시약병 마개를 밀봉해 지정 장소에 보관하는가? (유해증기 노출 예방)", 적정: "√", 보완: "", 해당없음: "", measure: "–", basis: "제443조(관리대상 유해물질의 저장)" },
  { item: "용액이 담긴 비커 등에 모두 라벨이 붙어 있는가? (화학물질 노출 예방)", 적정: "", 보완: "√", 해당없음: "", measure: "화학물질이 담긴 모든 기구에 라벨 부착", basis: "제442조(명칭 등의 게시)" },
  { item: "초자 등 실험기구 운반 시 충분한 안전통로가 확보되어 있는가? (부딪힘 예방)", 적정: "", 보완: "√", 해당없음: "", measure: "시험실 정리정돈으로 안전통로 확보", basis: "제22조(통로의 설치) *" },
  { item: "중량물 취급기준을 준수하는가? (근골격계질환 예방)", 적정: "√", 보완: "", 해당없음: "", measure: "–", basis: "제663조(중량물의 제한)" },
  { item: "피펫을 입으로 빠는 행위 등 금지 — 화학물질 주의사항·안전수칙이 부착되어 있는가?", 적정: "√", 보완: "", 해당없음: "", measure: "–", basis: "제449조(유해성 등의 주지)" }
];
/** 슬라이드 41 — 12개 실험실 × 13문항 = 156건 중 보완 11건(7%) */
export const CW10_CHECKLIST_SUMMARY = { labs: 12, questions: 13, total: 156, needsAction: 11, percent: 7 } as const;

// ══ 과제 43 — 가상 제조사업장(수치 가정) 빈도·강도법 4×4 14행 ═══════════

/** 슬라이드 22 — 높음 9~16(허용 불가, 즉시 개선·잠정조치) · 보통 6~8(허용 불가, 연간계획 개선) · 낮음 1~4(허용 가능) */
export const CW43_SCALE = {
  name: "과제43 4×4(곱, 낮음만 허용)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성(빈도) 4최상~1하", values: [1, 2, 3, 4] },
    { label: "중대성(강도) 4최대(사망)~1소", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 4, grade: "낮음" },
    { min: 6, max: 8, grade: "보통" },
    { min: 9, max: 16, grade: "높음" }
  ],
  acceptableGrades: ["낮음"]
} as const;

export const CW43_HEADERS = ["No", "공정 · 작업", "분류", "위험발생 상황 및 결과", "관련 근거", "현재 안전보건조치", "빈도", "강도", "위험성", "감소대책 (위계)", "개선 후", "담당 · 기한"] as const;

export type Cw43Row = {
  no: string;
  process: string;
  category: string;
  hazard: string;
  legal: string;
  current: string;
  likelihood: number;
  severity: number;
  /** 「점수\n등급」 한 칸 */
  riskCell: string;
  /** 줄마다 ①근원 ②공학 ③관리 ④보호구 위계 표시 */
  measure: string;
  /** 「점수\n등급」, 잠정·1차 값이 붙은 행은 셋째 줄 */
  afterCell: string;
  /** 「담당\n기한」(기한 둘인 행 있음) */
  ownerDueCell: string;
  /** 도급(수급인과 공동 실시) 행 */
  contract?: true;
};

export const CW43_ROWS: readonly Cw43Row[] = [
  { no: "1-1", process: "① 입고·운반\n지게차 운반", category: "기계적", hazard: "지게차 후진 중 통로 보행자와 충돌 → 협착·골절, 사망 가능", legal: "안전보건규칙 제38조·제172조", current: "후진경보음, 제한속도 표지", likelihood: 3, severity: 4, riskCell: "12\n높음", measure: "② 통로 분리(펜스·바닥 도색)\n② 후방감지기·블루라이트\n③ 작업계획서·교차구역 유도자", afterCell: "4\n낮음", ownerDueCell: "물류반장\n11. 30." },
  { no: "1-2", process: "① 입고·운반\n봉재 인력운반", category: "육체적 부담", hazard: "25kg 봉재 반복 인력운반 → 요통(휴업 1월 미만)", legal: "안전보건규칙 제663조", current: "2인 운반 권고(준수 미흡)", likelihood: 3, severity: 2, riskCell: "6\n보통", measure: "② 리프트 테이블·운반대차\n③ 중량 표시·2인 1조 운반", afterCell: "2\n낮음", ownerDueCell: "물류반장\n12. 31." },
  { no: "2-1", process: "② 기계가공\nCNC 선반 칩 제거", category: "기계적", hazard: "인터록 무효화 상태로 칩 제거 중 척 회전부에 장갑 말림 → 손가락 절단", legal: "안전보건규칙 제87조·제92조", current: "덮개 설치(인터록 일부 무효화)", likelihood: 3, severity: 3, riskCell: "9\n높음", measure: "② 인터록 복구·무효화 방지\n③ 칩 제거 전 운전정지 절차\n③ 회전체 장갑 착용 제한 교육", afterCell: "3\n낮음", ownerDueCell: "가공반장\n11. 7." },
  { no: "2-2", process: "② 기계가공\n절삭 가공", category: "기계적", hazard: "절삭칩 비산 → 눈 상해(병원치료)", legal: "안전보건규칙 제32조", current: "보안경 지급(착용 미흡)", likelihood: 3, severity: 2, riskCell: "6\n보통", measure: "② 칩 비산방지 커버\n④ 보안경 착용 점검(TBM)", afterCell: "2\n낮음", ownerDueCell: "가공반장\n12. 15." },
  { no: "3-1", process: "③ 세척·탈지\n개방식 세척조 탈지", category: "화학적", hazard: "TCE 증기 흡입(노출수준 62%) → 발암성 등 건강장해", legal: "법 제39조①1, 안전보건규칙 제422조", current: "개방식 세척조, 방독마스크 지급", likelihood: 3, severity: 4, riskCell: "12\n높음", measure: "① 탄화수소계 세정제로 대체\n② 밀폐형 세척기 도입\n② (잠정) 국소배기 보강\n③ (잠정) 작업시간 단축", afterCell: "1\n낮음\n잠정 8", ownerDueCell: "생산팀장\n잠정 11. 15.\n대체 2027. 3." },
  { no: "4-1", process: "④ 조립·기밀시험\n기밀시험", category: "물리적 작용", hazard: "시험압력 초과·결함품 시험 중 파열 → 부품 비산, 사망 가능", legal: "법 제38조①3", current: "시험 절차서, 압력계", likelihood: 2, severity: 4, riskCell: "8\n보통", measure: "② 방호 시험챔버·릴리프밸브\n③ 시험 중 접근금지 구역", afterCell: "4\n낮음", ownerDueCell: "품질반장\n12. 31." },
  { no: "4-2", process: "④ 조립·기밀시험\n공압공구 조립", category: "작업환경", hazard: "임팩트렌치 소음 88dB(A) → 소음성 난청", legal: "안전보건규칙 제513조·제516조", current: "귀마개 비치(자율 착용)", likelihood: 2, severity: 3, riskCell: "6\n보통", measure: "② 저소음 공구·흡음 칸막이\n④ 귀마개 착용 관리", afterCell: "3\n낮음", ownerDueCell: "조립반장\n2027. 1." },
  { no: "5-1", process: "⑤ 고압 공기 충전\n용기 충전", category: "물리적 작용", hazard: "재검사 기한 경과·외관 손상 용기 충전 → 용기 파열, 사망 가능", legal: "법 제38조①3\n(고압가스 안전관리법 병행)", current: "충전 전 육안 확인(기록 없음)", likelihood: 3, severity: 4, riskCell: "12\n높음", measure: "② 방호 충전부스(파열 차폐)\n③ 용기 이력관리(기한·손상 확인)\n③ 충전압력 상한 설정", afterCell: "4\n낮음", ownerDueCell: "충전반장\n11. 30." },
  { no: "5-2", process: "⑤ 고압 공기 충전\n충전 호스 연결", category: "물리적 작용", hazard: "커플링 이탈 시 고압 호스 휘핑 → 타박·골절", legal: "법 제38조①3", current: "호스 육안 점검", likelihood: 2, severity: 3, riskCell: "6\n보통", measure: "② 휘핑 방지 케이블·잠금형 커플러\n③ 호스 교체주기 설정", afterCell: "3\n낮음", ownerDueCell: "충전반장\n12. 15." },
  { no: "5-3", process: "⑤ 고압 공기 충전\n압축기·저장탱크 운전", category: "화재·폭발", hazard: "안전밸브·압력스위치 기능 불량 → 저장탱크 과압 파열, 사망 가능", legal: "안전보건규칙 제261조,\n제35조②·별표 3", current: "안전검사 실시, 작업시작 전 점검(형식적)", likelihood: 2, severity: 4, riskCell: "8\n보통", measure: "② 압력 고(高) 경보·자동정지\n③ 작업시작 전 점검표(별표 3)\n③ 안전밸브 검사주기 관리", afterCell: "4\n낮음", ownerDueCell: "설비보전\n11. 30." },
  { no: "5-4", process: "⑤ 고압 공기 충전\n압축기실 출입", category: "작업환경", hazard: "압축기실 소음 96dB(A) → 소음성 난청", legal: "안전보건규칙 제513조·제516조", current: "귀마개 비치", likelihood: 4, severity: 3, riskCell: "12\n높음", measure: "② (1차) 방음 커버·격리\n③ (2차) 출입시간 제한·원격 감시\n④ (2차) 귀덮개 착용", afterCell: "3\n낮음\n1차 6", ownerDueCell: "설비보전\n1차 12. 31.\n2차 2027. 2." },
  { no: "5-5", process: "⑤ 고압 공기 충전\n압축기 제어반 점검", category: "전기적", hazard: "제어반 충전부 접촉 → 감전, 사망 가능", legal: "안전보건규칙 제301조·제304조", current: "제어반 시건, 누전차단기, 유자격자 점검", likelihood: 1, severity: 4, riskCell: "4\n낮음", measure: "현 상태 유지 — 정보 제공·교육 (표 1-5)", afterCell: "4\n낮음", ownerDueCell: "설비보전\n상시" },
  { no: "6-1", process: "⑥ 폐수처리\n집수조 청소(도급)", category: "작업환경", hazard: "집수조 내부 청소 중 산소결핍·황화수소 중독 → 사망 가능(수급인 근로자 포함)", legal: "안전보건규칙 제619조·\n제619조의2·제620조, 법 제63조", current: "가스농도 측정기 보유(측정 절차 미흡)", likelihood: 3, severity: 4, riskCell: "12\n높음", measure: "② 강제환기 설비\n③ 작업허가·작업 전 농도측정·감시인\n③ 도급인·수급인 공동 평가\n④ 송기마스크 비치", afterCell: "4\n낮음", ownerDueCell: "환경담당·수급인\n작업 전\n(11. 20.)", contract: true },
  { no: "6-2", process: "⑥ 폐수처리\npH 조정 약품 투입", category: "화학적", hazard: "황산·수산화나트륨 수동 투입 중 비산 → 눈·피부 화학화상", legal: "안전보건규칙 제451조", current: "보호장갑 지급", likelihood: 2, severity: 3, riskCell: "6\n보통", measure: "② 정량펌프 자동투입\n③ 세안설비 점검\n④ 안면보호구·내산장갑", afterCell: "3\n낮음", ownerDueCell: "환경담당\n2027. 1." }
];

/** 슬라이드 26·28 요약(행으로 다시 셀 수 있다) */
export const CW43_SUMMARY = {
  before: { 높음: 6, 보통: 7, 낮음: 1 },
  sumBefore: 119,
  sumAfter: 44,
  reductionPercent: 63,
  measures: { total: 36, elimination: 1, engineering: 15, administrative: 15, ppe: 5 },
  /** 잠정·1차 중간 위험성: 3-1 12 → 8 → 1, 5-4 12 → 6 → 3 */
  staged: [
    { no: "3-1", before: 12, interim: 8, after: 1 },
    { no: "5-4", before: 12, interim: 6, after: 3 }
  ]
} as const;

/** 슬라이드 20·21·28 — 회차·참여·공유 기록(가상 사례, 날짜는 슬라이드 표기) */
export const CW43_RECORDS = {
  conductedFrom: "2026-10-12",
  conductedTo: "2026-10-30",
  personInCharge: "공장장·안전관리자",
  contractMode: "joint",
  participation: { walkthrough: 12, survey: 87, interview: 6, workerRep: 1 },
  sharing: [
    { timing: "before", method: "posting", sharedAt: "2026-10-12", audience: "전 근로자(일정 게시)" },
    { timing: "after", method: "posting", sharedAt: "2026-10-30", audience: "전 근로자(게시판·사내 전자게시판)" },
    { timing: "after", method: "safety_education", sharedAt: "2026-11-02", audience: "전 근로자(11월 정기교육)" },
    { timing: "after", method: "periodic_meeting", sharedAt: "2026-11-03", audience: "충전 작업자 4명(TBM)" },
    { timing: "after", method: "other_explicit", methodDetail: "입사 당일 개별 공유", sharedAt: "2026-10-30", audience: "신규 입사자", forNewOrChangedWorkers: true }
  ]
} as const;

// ══ 과제 44 — A제철소 주름관 교체(47건 중 5건) ═══════════════════

/**
 * 슬라이드 14·17 운영 지침 판단기준(reconstructed): 가능성 1~5 × 중대성 1~4.
 *   8 미만 허용 가능(잔류 위험성 명기 후 종료) · 8~15 고위험·조건부 작업(대책·예정일·담당 필수) · 16 이상 작업 불허.
 *   슬라이드 14 는 「8점 이상 = 허용 불가능」이라 적는다 — 「조건부 작업」은 허용 불가인 채로 대책을 달고 작업하는 것이지
 *   크레인 견본의 「조건부 허용」이 아니다. 그래서 conditionalGrades 로 넣지 않는다.
 *   (슬라이드 17 의 「매우높음 5 … 매우낮음 1」은 가능성 축 이름이지 등급이 아니다)
 */
export const CW44_STEEL_SCALE = {
  name: "A제철소 5×4(곱, 8 이상 고위험)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성 5일1회↑~1년1회↑", values: [1, 2, 3, 4, 5] },
    { label: "중대성 4사망·영구장해~1매우경미", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 6, grade: "허용 가능" },
    { min: 8, max: 15, grade: "고위험·조건부 작업" },
    { min: 16, max: 20, grade: "작업 불허" }
  ],
  acceptableGrades: ["허용 가능"]
} as const;

export const CW44_STEEL_HEADERS = ["작업단계", "위험분류", "위험요인 · 재해형태", "현재 안전조치", "현재 위험성 가능·중대·위험", "감소대책 (8점 이상)", "개선 후 위험성 가능·중대·위험", "예정 · 담당"] as const;

export type Cw44SteelRow = { stage: string; category: string; hazard: string; current: string; before: string; measure: string; after: string; dueOwner: string };

/** 슬라이드 18(reconstructed — 「표는 원자료를 재구성」). 가운뎃점은 U+00B7 */
export const CW44_STEEL_ROWS: readonly Cw44SteelRow[] = [
  { stage: "준비작업", category: "화학(물질)적", hazard: "작업구역 내 가스 누출로 인한 중독", current: "가스감지기 착용(1인 1개) · 작동 확인\n검교정 6개월 1회 · 농도 측정 · 기록", before: "1 · 4 · 4", measure: "—", after: "1 · 4 · 4", dueOwner: "—" },
  { stage: "주름관 해체", category: "기계(설비)적", hazard: "주름관 인양 시 크레인 전도", current: "장비사용계획 수립\n아웃트리거 최대 전개 · 바닥판 설치", before: "2 · 2 · 4", measure: "—", after: "2 · 2 · 4", dueOwner: "—" },
  { stage: "주름관 설치", category: "전기적", hazard: "용접기 미접지로 감전", current: "용접 전 접지 실시", before: "2 · 2 · 4", measure: "—", after: "2 · 2 · 4", dueOwner: "—" },
  { stage: "주름관 설치", category: "화재 및 폭발", hazard: "용접 시 불티 비산으로 화재", current: "불티 비산 방지포 · 소화기 · 감시자\n용접 완료 후 잔불 감시", before: "2 · 2 · 4", measure: "—", after: "2 · 2 · 4", dueOwner: "—" },
  { stage: "마무리 작업", category: "화학(물질)적", hazard: "누설검사 시 질소 누출로 질식", current: "가스감지기 착용(1인 1개) · 작동 확인\n검교정 6개월 1회 · 농도 측정 · 기록", before: "1 · 2 · 2", measure: "—", after: "1 · 2 · 2", dueOwner: "—" }
];

/** 슬라이드 16·17 — 47건 점수 분포(가능성×중대성 조합별 건수, 다시 셀 수 있다)와 7대 분류별 건수 */
export const CW44_STEEL_DISTRIBUTION = [
  { likelihood: 2, severity: 2, count: 13 },
  { likelihood: 1, severity: 4, count: 18 },
  { likelihood: 1, severity: 3, count: 1 },
  { likelihood: 1, severity: 2, count: 15 }
] as const;
export const CW44_STEEL_SUMMARY = { total: 47, highRisk: 0, severity4: 18, sameAfterAsBefore: 47, byScore: { "4": 31, "3": 1, "2": 15 }, byCategory: { 기계: 4, 화학: 19, 전기: 1, 화재폭발: 8, 작업환경: 0, 인적: 7, 관리적: 8 }, participants: 15, minutesSigners: 19 } as const;

// ── 과제 44 — 군 화생방 가스실습(공개 자료 기반 예시, 9건 중 5건) ─────────

/**
 * 슬라이드 24 기준 넷. 판정 글자는 슬라이드 그대로(「높은」 / 「높음」 표기 차이 포함).
 *  ① 훈련장 훈령 별표 2 — 색 매트릭스(점수 없음), 높은 위험 이상 허용 불가. 슬라이드에는 중대성 2·4 두 열만 있다.
 *  ② 훈련장 훈령 별지 제2호 — 점수 구간, 9점 이상 허용 불가 · 8점 이하 허용 가능.
 *     확인된 칸: 2·4 낮은 · 6·8 중간 · 9·10·12 높은 · 16·20 매우 높은. 1·3·5·15점의 구간은 슬라이드에 없다 → 아래 구간은 「추정」(시험은 이 점수를 쓰지 않는다)
 *  ③ 육군 체계(논문 2024) — 8점 이상 감소대책 필수 · 15점 이상 활동 중지 · 4~7 권장 · 1~3 유지.
 *     확인된 칸: 2 낮음 · 4·6 보통 · 8·10·12 높음 · 16·20 매우 높음
 *  ④ 육군 현행 운영(조원 확인) — 3단계(낮음·보통·높음), 점수 없음, 단계별 기준 미확인
 */
export const CW44_ARMY_BYEOLPYO2_MATRIX = {
  name: "훈련장 훈령 별표 2(중대성 2·4 열만)",
  shape: "frequency_severity",
  formula: "matrix",
  axes: [
    { label: "가능성", values: [1, 2, 3, 4, 5] },
    { label: "중대성(2 경상 · 4 사망·장애)", values: [2, 4] }
  ],
  matrix: {
    "5": { "2": "높은", "4": "매우 높은" },
    "4": { "2": "중간", "4": "매우 높은" },
    "3": { "2": "중간", "4": "높은" },
    "2": { "2": "낮은", "4": "높은" },
    "1": { "2": "낮은", "4": "중간" }
  },
  acceptableGrades: ["중간", "낮은"]
} as const;

export const CW44_ARMY_BYEOLJI2_SCALE = {
  name: "훈련장 훈령 별지 제2호(9점 이상 허용 불가)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성", values: [1, 2, 3, 4, 5] },
    { label: "중대성", values: [1, 2, 3, 4] }
  ],
  // 1·3·5·15점 자리는 추정(위 주석)
  bands: [
    { min: 1, max: 4, grade: "낮은" },
    { min: 5, max: 8, grade: "중간" },
    { min: 9, max: 15, grade: "높은" },
    { min: 16, max: 20, grade: "매우 높은" }
  ],
  acceptableGrades: ["낮은", "중간"]
} as const;

export const CW44_ARMY_THESIS_SCALE = {
  name: "육군 체계(논문 2024, 8점 이상 필수)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성", values: [1, 2, 3, 4, 5] },
    { label: "중대성", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 3, grade: "낮음" },
    { min: 4, max: 7, grade: "보통" },
    { min: 8, max: 14, grade: "높음" },
    { min: 15, max: 20, grade: "매우 높음" }
  ],
  acceptableGrades: ["낮음", "보통"]
} as const;

export const CW44_ARMY_HEADERS = ["사고유형", "유해·위험요인", "위험성 추정 (최초)", "결정 (최초)", "감소대책 방안", "어떻게 (세부내용)", "누가", "위험성 추정 (나중)", "결정 (나중)"] as const;

export type Cw44ArmyRow = {
  accidentType: string;
  hazard: string;
  /** 「5 × 2 = 10\n높은 위험」 한 칸 */
  estimateBefore: string;
  likelihood: number;
  severity: number;
  decisionBefore: string;
  measure: string;
  how: string;
  who: string;
  estimateAfter: string;
  residualLikelihood: number;
  residualSeverity: number;
  decisionAfter: string;
};

/** 슬라이드 26(공개 자료 기반 예시, 9건 중 5건) */
export const CW44_ARMY_ROWS: readonly Cw44ArmyRow[] = [
  { accidentType: "흡입", hazard: "정화통 교체 · 재착용 중\nCS 흡입", estimateBefore: "5 × 2 = 10\n높은 위험", likelihood: 5, severity: 2, decisionBefore: "허용 불가능", measure: "노출 시간 제한", how: "무보호 노출 15초 이내\n교관 1명당 5명 · 이상 시 즉시 퇴장", who: "사용부대", estimateAfter: "3 × 2 = 6\n중간 위험", residualLikelihood: 3, residualSeverity: 2, decisionAfter: "허용 가능" },
  { accidentType: "질병 악화", hazard: "기저질환자 · 임신자 입실\n→ 증상 악화", estimateBefore: "3 × 3 = 9\n높은 위험", likelihood: 3, severity: 3, decisionBefore: "허용 불가능", measure: "입실 제한", how: "사전 문진 · 의무요원 평가\n대체 교육", who: "사용부대", estimateAfter: "2 × 3 = 6\n중간 위험", residualLikelihood: 2, residualSeverity: 3, decisionAfter: "허용 가능" },
  { accidentType: "중독", hazard: "가열기 과열\n→ 열분해 유독가스", estimateBefore: "2 × 4 = 8\n기준별 상이", likelihood: 2, severity: 4, decisionBefore: "상이", measure: "발생 방식 관리", how: "캡슐형만 사용 · 가열 온도 관리\n밀폐공간 CS 수류탄 금지", who: "관리부대", estimateAfter: "1 × 4 = 4\n낮은 ~ 중간", residualLikelihood: 1, residualSeverity: 4, decisionAfter: "허용 가능" },
  { accidentType: "반복 노출", hazard: "조교 · 운영자 반복 노출", estimateBefore: "4 × 2 = 8\n중간 위험", likelihood: 4, severity: 2, decisionBefore: "허용 가능", measure: "노출 관리", how: "방독면 상시 착용 · 교대\n정기 농도 측정", who: "사용부대", estimateAfter: "2 × 2 = 4\n낮은 위험", residualLikelihood: 2, residualSeverity: 2, decisionAfter: "허용 가능" },
  { accidentType: "조치 지연", hazard: "응급처치 · 후송 지연", estimateBefore: "2 × 4 = 8\n기준별 상이", likelihood: 2, severity: 4, decisionBefore: "상이", measure: "의무 지원", how: "의무요원 · 후송차량 배치\n통신수단 2개 · 훈련 중지 절차", who: "통제부대", estimateAfter: "1 × 4 = 4\n낮은 ~ 중간", residualLikelihood: 1, residualSeverity: 4, decisionAfter: "허용 가능" }
];

/** 슬라이드 26 하단 — 9건 중 대책 필수 건수(행이 5건뿐이라 상수로만) */
export const CW44_ARMY_SUMMARY = { total: 9, mandatoryBefore: { byeolji2: 2, byeolpyo2: 5, thesis: 7 }, mandatoryAfter: { byeolji2: 0, byeolpyo2: 0, thesis: 0 }, residualMax: 6 } as const;
/** 육군 현행 운영 3단계 표기(조원 확인) */
export const CW44_ARMY_CURRENT_LEVELS = ["낮음", "보통", "높음"] as const;

// ══ 과제 61 — 수급인 A사(플랜트 설비 정비) · B사(건설 미장·타일) ════════════

/**
 * A사 절차서 5×4(슬라이드 6 표): 점수와 로마 숫자 등급 Ⅰ~Ⅵ. 칸 값으로 구간을 읽으면
 *   1~3 Ⅵ · 4~6 Ⅴ · 8 Ⅳ · 9~12 Ⅲ · 15 Ⅱ · 16~20 Ⅰ. 「8 이상(Ⅳ~Ⅰ)은 감소대책 필수」(슬라이드 10)
 */
export const CW61_A_MATRIX_TABLE = [
  { likelihood: 5, cells: ["5 Ⅴ", "10 Ⅲ", "15 Ⅱ", "20 Ⅰ"] },
  { likelihood: 4, cells: ["4 Ⅴ", "8 Ⅳ", "12 Ⅲ", "16 Ⅰ"] },
  { likelihood: 3, cells: ["3 Ⅵ", "6 Ⅴ", "9 Ⅲ", "12 Ⅲ"] },
  { likelihood: 2, cells: ["2 Ⅵ", "4 Ⅴ", "6 Ⅴ", "8 Ⅳ"] },
  { likelihood: 1, cells: ["1 Ⅵ", "2 Ⅵ", "3 Ⅵ", "4 Ⅴ"] }
] as const;

export const CW61_A_SCALE = {
  name: "A사 절차서 5×4(곱, Ⅰ~Ⅵ)",
  shape: "frequency_severity",
  formula: "product",
  axes: [
    { label: "가능성(빈도)", values: [1, 2, 3, 4, 5] },
    { label: "중대성(강도) 1소~4최대", values: [1, 2, 3, 4] }
  ],
  bands: [
    { min: 1, max: 3, grade: "Ⅵ" },
    { min: 4, max: 6, grade: "Ⅴ" },
    { min: 8, max: 8, grade: "Ⅳ" },
    { min: 9, max: 12, grade: "Ⅲ" },
    { min: 15, max: 15, grade: "Ⅱ" },
    { min: 16, max: 20, grade: "Ⅰ" }
  ],
  acceptableGrades: ["Ⅴ", "Ⅵ"]
} as const;

export const CW61_A_HEADERS = [
  "세부작업",
  "유해위험요인 파악 / 위험 분류",
  "유해위험요인 파악 / 위험발생 상황 및 결과",
  "현재의 안전보건조치",
  "위험성 결정 / 가능성 (빈도)",
  "위험성 결정 / 중대성 (강도)",
  "위험성 결정 / 위험성 (등급)",
  "위험성 감소대책 (위험관리번호)",
  "개선 예정일",
  "담당자 (담당부서)",
  "완료일",
  "재평가 / 개선 후 위험성 / 가능성 (빈도)",
  "재평가 / 개선 후 위험성 / 중대성 (강도)",
  "재평가 / 개선 후 위험성 / 위험성 (등급)"
] as const;

export type Cw61ARow = { task: string; category: string; hazard: string; current: string; likelihood: number; severity: number; riskCell: string; measure: string; due: string; owner: string; completed: string; residualLikelihood: string; residualSeverity: string; residualCell: string };

/** 슬라이드 10 합동 위험성평가표(fictional — 「교육용 가상 작성 예시」, 그림 판독. 모터 분리·배관 분해·운전 중 점검 3행은 슬라이드 11 글자와 대조해 맞음). 담당 이름은 가렸다 */
export const CW61_A_ROWS: readonly Cw61ARow[] = [
  { task: "작업 준비 · TBM", category: "기계적 요인", hazard: "공구 · 부품을 손으로 옮기다 떨어뜨려 발등 부상", current: "운반구 사용, 안전화 착용", likelihood: 2, severity: 1, riskCell: "2\n(Ⅵ)", measure: "-", due: "-", owner: "-", completed: "-", residualLikelihood: "-", residualSeverity: "-", residualCell: "-" },
  { task: "모터 분리 · 이동", category: "작업 특성", hazard: "폭 80 cm 통로에서 120 kg 모터를 2인이 들고 턱을 넘다 허리 부담 · 문틀에 손 끼임", current: "2인 1조 운반 수칙\n(9월 아차사고 1건 — 손 끼임 뻔함)", likelihood: 3, severity: 3, riskCell: "9\n(Ⅲ)", measure: "체인블록 · 이동대차 비치(공학)\n출입구 턱 경사판 설치\n(A-26-01)", due: "11.06.", owner: "설비파트\n담당A", completed: "11.06.", residualLikelihood: "1", residualSeverity: "3", residualCell: "3\n(Ⅵ)" },
  { task: "배관 · 필터 분해", category: "기계적 요인", hazard: "잔압이 남은 채 체결부를 풀어 부품이 튀어 얼굴 타박", current: "LOTO 절차서, 잠금장치", likelihood: 2, severity: 3, riskCell: "6\n(Ⅴ)", measure: "분해 전 압력계 ‘0’ 확인 후\n확인란 서명 (관리)\n(A-26-02)", due: "11.06.", owner: "설비파트\n담당B", completed: "11.06.", residualLikelihood: "1", residualSeverity: "3", residualCell: "3\n(Ⅵ)" },
  { task: "V-Belt 교체", category: "작업 특성", hazard: "회전 정지 확인 없이 풀리에 손을 넣어 손가락 끼임", current: "전원 차단 · 잠금, 회전부 덮개", likelihood: 1, severity: 3, riskCell: "3\n(Ⅵ)", measure: "-", due: "-", owner: "-", completed: "-", residualLikelihood: "-", residualSeverity: "-", residualCell: "-" },
  { task: "운전 중 점검", category: "작업 환경", hazard: "압축기실 92 dB 소음에 장시간 노출되어 소음성 난청", current: "귀마개 지급", likelihood: 2, severity: 2, riskCell: "4\n(Ⅴ)", measure: "귀덮개 추가 · 점검 시간 단축\n(A-26-03)", due: "11.15.", owner: "설비파트장", completed: "", residualLikelihood: "", residualSeverity: "", residualCell: "" }
];

/** 합동평가 머리(그림 판독): 평가기간 2026. 10. 27. ~ 11. 05. · 재평가일 2026. 11. 06. · 서명 = 수급인(근로자·작성자·승인자) + 도급인(검토자 감독·검토자 안전·승인자) */
export const CW61_A_HEAD = { assessedFrom: "2026-10-27", assessedTo: "2026-11-05", reassessedOn: "2026-11-06", contractorSigners: ["근로자", "작성자", "승인자"], principalSigners: ["검토자(감독)", "검토자(안전)", "승인자"], mode: "joint" } as const;

/**
 * B사 3×3(슬라이드 15): 빈도 3 매일·주1회 / 2 월1회↑ / 1 연1회 미만 × 강도 3 중상·사망 / 2 경상·휴업 / 1 경미.
 *   칸 글자 = 상·중·하 + 영문 등급. 상 = 대책 후 재평가(작업 전 개선) · 중 = 대책 이행 후 작업, TBM 주지 · 하 = 현 조치 유지.
 */
export const CW61_B_MATRIX = {
  name: "B사 3×3(행렬표, 상중하+A~F)",
  shape: "frequency_severity",
  formula: "matrix",
  axes: [
    { label: "빈도 3매일~1연1회미만", values: [1, 2, 3] },
    { label: "강도 3중상·사망~1경미", values: [1, 2, 3] }
  ],
  matrix: {
    "3": { "1": "중(D)", "2": "상(B)", "3": "상(A)" },
    "2": { "1": "중(E)", "2": "상(C)", "3": "상(B)" },
    "1": { "1": "하(F)", "2": "중(E)", "3": "중(D)" }
  },
  acceptableGrades: ["하(F)"],
  conditionalGrades: ["중(D)", "중(E)"]
} as const;

export const CW61_B_HEADERS = ["작업절차", "4M", "도출", "위험요인", "재해유형", "빈도", "강도", "등급", "안전대책", "재평가"] as const;

export type Cw61BRow = { step: string; fourM: string; derivedFrom: string; hazard: string; accidentType: string; likelihood: number; severity: number; grade: string; measure: string; regrade: string };

/** 슬라이드 18 공정별 위험성평가표(fictional — 「교육용 가상 사례, 실제 B사 기록 아님」, 그림 판독). 4M·도출 열은 작성 예시에서 추가한 열 */
export const CW61_B_ROWS: readonly Cw61BRow[] = [
  { step: "바탕면 · 먹매김", fourM: "물질·환경", derivedFrom: "① 공단", hazard: "바닥 자재 · 물기에 미끄러짐", accidentType: "전도(사람)", likelihood: 2, severity: 1, grade: "중(E)", measure: "작업장 정리 · 안전화 착용", regrade: "하(F)" },
  { step: "몰탈 · 접착제 배합", fourM: "기계", derivedFrom: "① 공단", hazard: "믹서 회전부에 장갑 · 손이 말려 들어감", accidentType: "끼임", likelihood: 2, severity: 3, grade: "상(B)", measure: "믹서 덮개 설치 · 운전 중 손 투입 금지", regrade: "중(D)" },
  { step: "몰탈 · 접착제 배합", fourM: "물질·환경", derivedFrom: "① 공단", hazard: "시멘트 · 접착제 피부 접촉, 분진 흡입 (MSDS 확인)", accidentType: "유해물질", likelihood: 2, severity: 1, grade: "중(E)", measure: "보호장갑 · 방진마스크 · MSDS 게시", regrade: "하(F)" },
  { step: "타일 절단", fourM: "기계", derivedFrom: "② 사고사례", hazard: "절단날 접촉 · 파편 비산 (동종 재해 · 9월 아차사고)", accidentType: "절단 · 맞음", likelihood: 2, severity: 2, grade: "상(C)", measure: "날 덮개 · 보안경 · 절단 전용 장갑", regrade: "중(E)" },
  { step: "벽체 미장 · 타일 부착", fourM: "물질·환경", derivedFrom: "① 공단 ② 사고사례", hazard: "계단실 단부 쪽 말비계(1.2 m) 위에서 벽체 상부 작업 중 단부 밖으로 추락 (층고 3 m)", accidentType: "떨어짐", likelihood: 2, severity: 3, grade: "상(B)", measure: "단부 안전난간 유지 · 말비계 난간 · 전도방지, 단부 쪽 작업 시 안전대", regrade: "중(D)" },
  { step: "벽체 미장 · 타일 부착", fourM: "인간", derivedFrom: "③ 작업자(반장)", hazard: "벽체 하부 장시간 쪼그려 작업 — 무릎 · 허리 부담", accidentType: "무리한 동작", likelihood: 2, severity: 1, grade: "중(E)", measure: "작업자 교대 · 무릎보호대 · 스트레칭", regrade: "하(F)" },
  { step: "자재 양중 · 반입", fourM: "관리", derivedFrom: "③ 작업자(반장)", hazard: "리프트로 자재를 들이려고 단부 난간 일시 해체 → 미복구", accidentType: "떨어짐", likelihood: 2, severity: 3, grade: "상(B)", measure: "반입 직후 난간 복구 · 관리감독자 확인 후 작업", regrade: "중(D)" },
  { step: "줄눈 · 정리", fourM: "관리", derivedFrom: "① 공단", hazard: "자재 · 공구 방치, 줄눈재 · 물기에 미끄러짐", accidentType: "전도(사람)", likelihood: 2, severity: 1, grade: "중(E)", measure: "지정 장소 정리 · 통로 확보", regrade: "하(F)" }
];

/** 슬라이드 19 — 실제 B사 기록 3행(real). 「타일 절단」 재평가는 여기서 중(D), 슬라이드 18 가상 예시에서는 중(E)로 서로 다르다 */
export const CW61_B_REAL_ROWS = [
  { hazard: "몰탈 배합 믹서기 회전부 손 투입", likelihood: 2, severity: 3, grade: "6 상(B)", regrade: "중(D)" },
  { hazard: "타일 절단 절단날 접촉", likelihood: 2, severity: 2, grade: "4 상(C)", regrade: "중(D)" },
  { hazard: "몰탈 배합 분진 흡입", likelihood: 2, severity: 1, grade: "2 중(E)", regrade: "하(F)", note: "강도 1 선정 이유는 기록에 없음(재검토 필요)" }
] as const;

/** 슬라이드 16 — 공단 공종별 자료 대조(real 최초평가): 채택·추가·수정·제외 */
export const CW61_B_SOURCE_MATCH = [
  { decision: "채택", grade: "2×1 중(E)" },
  { decision: "채택", grade: "1×3 중(D)" },
  { decision: "추가", grade: "2×3 상(B)" },
  { decision: "수정", grade: "2×1 중(E)" },
  { decision: "수정", grade: "2×3 상(B)" },
  { decision: "제외", grade: "—" }
] as const;

/** 슬라이드 4·20 — 발주자 → 도급인(C사, 검토·반려·승인) → 수급인(B사, 작성·근로자 참여). 최초·매월·매주·매일 TBM 통보 */
export const CW61_B_CONTRACT = { tiers: ["발주자", "도급인", "수급인"], principalActions: ["검토", "반려", "승인"], mode: "separate", cadence: ["최초", "매월", "매주", "매일"] } as const;
