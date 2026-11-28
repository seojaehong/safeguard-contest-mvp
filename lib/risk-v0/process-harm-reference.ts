// 공정별 흔한 위험 — 라이브러리 참고 데이터(content-reference)가 없는 체험 경로에서 쓰는 작은 정적 표(RQ-Q09).
// 공정 칸 낱말 → 그 공정에서 흔히 생기는 재해형태. 모양은 content-reference 의 ContentReference 를 그대로 쓴다
// (공정 하나를 직접 준 것과 같아 prevalence = 1). 문구는 우리 말로 새로 썼다 — 외부 서식·지침 문장을 옮기지 않는다.
//   · 표는 일부러 작게 둔다(10개 이내). 교차시험 261128 의 AIR 프레스·주방·하인리히 행에서 오탐 0 을 확인한 항목만 넣었다.
//   · 「있음」 판정은 재해형태 사전(harm-lexicon)으로 하고, 사전이 다른 갈래로 읽는 낱말은 present 로 더 본다
//     (「지게차가 넘어짐」은 사전상 사람 넘어짐이라 장비 전도로 따로 본다).
// ★ 순수 모듈.
import type { HarmCode } from "@/lib/risk-v0/harm-lexicon";
import type { ContentReference, ProcessReferenceEntry } from "@/lib/risk-v0/quality-content";

const ref = (harms: readonly [HarmCode, string][]): ContentReference => ({
  basis: "offline",
  harms: harms.map(([harmCode, label]) => ({ harmCode, label, prevalence: 1, severityFloor: null }))
});

// 공정 낱말은 공정 칸(field:process)에만 맞춘다 — 위험요인 문장에는 맞추지 않는다
export const PROCESS_HARM_REFERENCE: readonly ProcessReferenceEntry[] = [
  { name: "프레스", process: /프레스/u, reference: ref([["CAUGHT_IN", "끼임"]]) },
  { name: "지게차", process: /지게차/u, reference: ref([["OVERTURN", "깔림·넘어짐"]]), present: /전도|전복|넘어(?:짐|져|지|질)|뒤집|깔(?:림|려|릴)/u },
  { name: "컨베이어", process: /컨베이어/u, reference: ref([["CAUGHT_IN", "끼임"]]) },
  { name: "용접", process: /용접/u, reference: ref([["FIRE_EXPLOSION", "화재"]]), present: /불티|불꽃/u },
  { name: "절단", process: /절단|그라인더|커팅/u, reference: ref([["CUT", "베임"]]) },
  { name: "고소 작업", process: /고소|사다리|비계|지붕/u, reference: ref([["FALL_HEIGHT", "떨어짐"]]) }
];
