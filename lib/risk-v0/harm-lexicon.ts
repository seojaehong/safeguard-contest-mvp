// 재해형태 대응표 — 행 글(재해형태 칸·위험요인 문장)을 라이브러리 재해형태 코드(021 safeclaw_hazard_library.harm_code)에 잇는다.
// AI 없음: 낱말 사전(정규식)뿐이다. 코드 이름은 우리 라이브러리 어휘이고 KRAS 코드가 아니다.
// 갈래마다 재현율·정밀도가 다르다(라이브러리 위험요인 문장으로 잰 값 — HARM_LEXICON_MEASURED). 쓰는 쪽이 용도별로 거른다:
//   · 누락 판정(서식에 없다고 말하는 것)은 재현율이 높은 갈래만(HARM_RECALL_OK) — 낮으면 있는데도 없다고 낸다
//   · 위험요인 문장으로 재해형태를 짐작하는 것은 정밀도가 높은 갈래만(HARM_PRECISION_OK)
// ★ import 없는 순수 모듈(측정 스크립트가 그대로 읽는다).

export type HarmCode =
  | "FALL_HEIGHT"
  | "CAUGHT_IN"
  | "ELECTRIC"
  | "SLIP_TRIP"
  | "CUT"
  | "FIRE_EXPLOSION"
  | "ASPHYXIA"
  | "COLLAPSE"
  | "OVERTURN"
  | "STRUCK_FALLING"
  | "TRAFFIC"
  | "BURN"
  | "COLLISION";

/** strong 이 맞으면 exclude 와 상관없이 그 갈래다(「추락」은 물체 낱말이 같이 있어도 떨어짐) */
type Entry = { include: RegExp; exclude?: RegExp; strong?: RegExp };

/** 갈래별 낱말. exclude 는 같은 낱말이 다른 재해형태를 뜻하는 꼴(「물체가 떨어져 맞음」은 떨어짐이 아니라 맞음) */
export const HARM_LEXICON: Readonly<Record<HarmCode, Entry>> = {
  FALL_HEIGHT: { strong: /추락|실족/u, include: /떨어(?:짐|져|질|지)/u, exclude: /맞(?:음|을|아|는)|낙하|비래|물체가|물건이|중량물/u },
  CAUGHT_IN: { include: /끼(?:임|일|여|어|는|인)|말(?:림|려|릴)|협착|감(?:김|겨|길)/u },
  ELECTRIC: { include: /감전|누전|충전부|활선|전격/u },
  SLIP_TRIP: { include: /넘어(?:짐|질|져|지)|미끄러|걸려\s*넘|헛디/u },
  // 「컨베이어」·「베이스」의 「베이」는 베임이 아니다
  CUT: { include: /(?<!컨)베(?:임|일|여|이(?!스))|찔(?:림|릴|려)|자상|날카로|예리/u },
  FIRE_EXPLOSION: { include: /화재|폭발|인화|발화|점화/u },
  ASPHYXIA: { include: /질식|산소\s*결핍|저산소/u },
  COLLAPSE: { include: /붕괴|무너|도괴|매몰/u },
  OVERTURN: { include: /깔(?:림|릴|려)|전도|뒤집/u },
  STRUCK_FALLING: { include: /낙하|비래|맞(?:음|을|아)|날아/u },
  TRAFFIC: { include: /교통사고|차량\s*충돌|차에\s*치|치임/u },
  BURN: { include: /화상|데(?:임|일|여)|뜨거운/u },
  COLLISION: { include: /부딪|충돌/u }
};

export const HARM_CODES = Object.keys(HARM_LEXICON) as HarmCode[];

/** 글에 맞는 재해형태 코드(사전 순서). 없으면 빈 배열 */
export function matchHarms(text: string | null | undefined): HarmCode[] {
  const value = String(text ?? "").trim();
  if (!value) return [];
  return HARM_CODES.filter((code) => {
    const entry = HARM_LEXICON[code];
    if (entry.strong?.test(value)) return true;
    return entry.include.test(value) && !(entry.exclude && entry.exclude.test(value));
  });
}

/**
 * 라이브러리 위험요인 문장(overlap_passed 이상 1,196개념, 각 문장의 harm_code 를 정답으로)에 이 사전을 돌린 값 — 261128 측정.
 * 사전을 고치면 다시 잰다(★ 261128 CUT 의 「컨베이어·베이스」 제외 뒤 다시 재지 않았다 — 측정 스크립트가 이 레포에 없다). 문장이 여러 재해형태를 함께 말해도 정답은 하나라 정밀도는 낮게 나온다(하한).
 */
export const HARM_LEXICON_MEASURED: Readonly<Record<HarmCode, { n: number; recall: number; precision: number }>> = {
  FALL_HEIGHT: { n: 89, recall: 0.99, precision: 0.62 },
  CAUGHT_IN: { n: 87, recall: 0.97, precision: 0.88 },
  ELECTRIC: { n: 71, recall: 0.99, precision: 0.97 },
  SLIP_TRIP: { n: 82, recall: 0.94, precision: 0.44 },
  CUT: { n: 52, recall: 0.9, precision: 0.65 },
  FIRE_EXPLOSION: { n: 68, recall: 0.74, precision: 0.93 },
  ASPHYXIA: { n: 23, recall: 0.39, precision: 0.9 },
  COLLAPSE: { n: 32, recall: 0.81, precision: 0.7 },
  OVERTURN: { n: 57, recall: 0.58, precision: 0.7 },
  STRUCK_FALLING: { n: 80, recall: 0.76, precision: 0.84 },
  TRAFFIC: { n: 17, recall: 0.24, precision: 0.67 },
  BURN: { n: 31, recall: 0.94, precision: 0.51 },
  COLLISION: { n: 86, recall: 0.79, precision: 0.73 }
};

/** 누락 판정에 쓰는 갈래 — 재현율 0.85 이상 */
export const HARM_RECALL_OK: readonly HarmCode[] = HARM_CODES.filter((c) => HARM_LEXICON_MEASURED[c].recall >= 0.85);
/** 위험요인 문장만으로 재해형태를 짐작해도 되는 갈래 — 정밀도 0.9 이상 */
export const HARM_PRECISION_OK: readonly HarmCode[] = HARM_CODES.filter((c) => HARM_LEXICON_MEASURED[c].precision >= 0.9);

/**
 * 분류 칸(재해형태·위험 분류·원인)에서만 더 보는 옛 재해형태 낱말 — 누락 후보(RQ-Q01)에만 쓴다. 서식은 옛 분류어(전도·절단 등)를 쓰므로
 * 있는데도 「없다」고 내지 않게 한다. 칸을 구분자로 나눈 낱말이 이것과 똑같을 때만 맞는다(「전도성」은 아니다). 위험요인 문장(「굴착기 전도 위험」)에는 쓰지 않는다 — 분류 칸에 장비 넘어짐이 적히면 넘어짐으로 보는 한계는 남는다.
 * 짧은 조각(끼·베·전기·고온·걸림)은 넣지 않는다 — 넓히면 없는 재해형태를 있다고 봐서 진짜 누락을 놓친다.
 * 과소평가 판정(Q02)은 matchHarms 그대로 쓴다.
 */
const CATEGORY_WORDS: Readonly<Record<string, HarmCode>> = {
  추락: "FALL_HEIGHT",
  낙상: "FALL_HEIGHT",
  전도: "SLIP_TRIP",
  절단: "CUT",
  잘림: "CUT"
};
const CELL_SPLIT = /[\s,，·ㆍ/、()[\]「」+&-]+/u;

/** 글에 이 재해형태가 언급됐다고 볼 수 있는 코드. sentence(위험요인 문장) = matchHarms 그대로 · category(분류 칸) = matchHarms ∪ 옛 분류어 낱말 */
export function mentionsHarms(text: string | null | undefined, kind: "sentence" | "category"): HarmCode[] {
  const value = String(text ?? "").trim();
  if (!value) return [];
  const hits = new Set(matchHarms(value));
  if (kind === "category") {
    for (const token of value.split(CELL_SPLIT)) {
      const code = CATEGORY_WORDS[token];
      if (code) hits.add(code);
    }
  }
  return HARM_CODES.filter((c) => hits.has(c));
}
