// 로그인 버튼 노출 스위치 — 로그인 화면과 내 계정(다른 로그인 방법 연결)이 같은 값을 본다.
// 네이버는 검수가 끝나기 전, Claude 는 운영 스위치를 켜기 전에는 꺼져 있다.
export const NAVER_LOGIN_ENABLED = process.env.NEXT_PUBLIC_NAVER_LOGIN_ENABLED === "true";
export const CLAUDE_LOGIN_ENABLED = process.env.NEXT_PUBLIC_CLAUDE_LOGIN_ENABLED === "true";
