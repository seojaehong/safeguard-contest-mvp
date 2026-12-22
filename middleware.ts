import { NextResponse, type NextRequest } from "next/server";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";

// Redirect before workspace/loading.tsx can commit a streamed 200 response.
export function middleware(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/participate/")) {
    const response = NextResponse.next();
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
  if (!riskLedgerEnabled(process.env)) return NextResponse.next();
  const target = request.nextUrl.clone();
  target.pathname = "/tools/risk-ledger";
  return NextResponse.redirect(target, 307);
}

export const config = { matcher: ["/workspace", "/documents", "/dispatch", "/tbm", "/evidence", "/participate/:token"] };
