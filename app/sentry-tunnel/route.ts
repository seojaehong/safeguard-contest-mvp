// Sentry 관리형 터널(광고 차단기 우회용 중계). 오류 보고만 sentry.io 로 넘긴다.
// 이 파일이 없으면 @sentry/nextjs 가 Vercel 빌드 때 route.js 를 만들어 타입 검사에서 빌드가 깨진다.
// 로그인 없이 열린 경로라 IP 당 분당 30회로 묶는다(Sentry 할당량 소진 방지).
import { POST as sentryTunnelPost } from "@sentry/nextjs/tunnel";
import { enforceRateLimit } from "@/lib/api-guard";
import { createRateLimiter } from "@/lib/rate-limit";

const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

export async function POST(request: Request): Promise<Response> {
  const limited = enforceRateLimit(request, limiter);
  if (limited) return limited;
  return sentryTunnelPost(request);
}
