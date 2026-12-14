import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getWorkspaceUser, isPlatformOperator } from "@/lib/supabase-admin";

function operatorCookie(token: string) {
  const response = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  // Only send the session to operator pages. Each page verifies it with Auth again.
  for (const path of ["/ops", "/dryrun"]) {
    response.cookies.set(path === "/ops" ? "safeclaw-operator" : "safeclaw-operator-dryrun", token, {
      path, httpOnly: true, sameSite: "strict", secure: true, maxAge: token ? 3600 : 0
    });
  }
  return response;
}

export async function POST(request: Request) {
  const client = createSupabaseAdminClient();
  const user = client && await getWorkspaceUser(client, request.headers, true);
  const token = user && isPlatformOperator(user) ? request.headers.get("authorization")?.slice(7).trim() : "";
  return operatorCookie(token ?? "");
}

export async function DELETE() {
  return operatorCookie("");
}
