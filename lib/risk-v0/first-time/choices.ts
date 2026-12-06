// 「처음 만들어요」 화면 선택지 — 우리 이름만(공정 코드 없음). 화면 번들에 실어도 된다.
// The server reuses these restaurant job labels in the industry catalog.
export const FIRST_TIME_BUSINESSES = [
  { id: "korean", label: "한식 음식점" },
  { id: "chinese", label: "중식 음식점" },
  { id: "other", label: "그 밖의 음식점" }
] as const;

export const FIRST_TIME_JOBS = [
  { id: "storage", label: "재료 받아 보관" },
  { id: "prep", label: "다듬기·썰기" },
  { id: "cooking", label: "조리" },
  { id: "serving", label: "음식 나르기" },
  { id: "washing", label: "설거지·세척" },
  { id: "waste", label: "쓰레기 버리기" },
  { id: "delivery", label: "배달" }
] as const;

export type FirstTimeBusinessId = (typeof FIRST_TIME_BUSINESSES)[number]["id"];
export type FirstTimeJobId = (typeof FIRST_TIME_JOBS)[number]["id"];
