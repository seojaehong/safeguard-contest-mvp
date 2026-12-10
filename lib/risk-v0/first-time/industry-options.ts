import catalog from "./industry-options.json";

// 질문 수는 업종마다 전수 재현(evaluation/first-time-all-industries/repro-*.json)에서 잰 값이다.
// 공정을 빌려 쓰는 업종도 자기 값을 쓴다 — 공급 업종 고유의 K 공정은 따라가지 않아 수가 다르다.
export const industryOptions = catalog;
