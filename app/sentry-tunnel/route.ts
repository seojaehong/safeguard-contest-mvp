// Sentry 관리형 터널(광고 차단기 우회용 중계). 오류 보고만 sentry.io 로 넘긴다.
// 이 파일이 없으면 @sentry/nextjs 가 Vercel 빌드 때 route.js 를 만들어 타입 검사에서 빌드가 깨진다.
export { POST } from "@sentry/nextjs/tunnel";
