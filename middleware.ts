import { NextResponse, type NextRequest } from "next/server";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";

// Redirect before workspace/loading.tsx can commit a streamed 200 response.
export function middleware(request: NextRequest) {
  if (!riskLedgerEnabled(process.env)) return NextResponse.next();
  const target = request.nextUrl.clone();
  target.pathname = "/tools/risk-ledger";
  return NextResponse.redirect(target, 307);
}

export const config = { matcher: ["/workspace", "/documents", "/dispatch", "/tbm", "/evidence"] };
