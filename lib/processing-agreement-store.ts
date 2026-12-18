import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { PROCESSING_AGREEMENT_REQUIRED, PROCESSING_AGREEMENT_VERSION } from "@/lib/processing-agreement";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";

export async function requireProcessingAgreement(client: SupabaseClient<WorkspaceDatabase>, organizationId: string) {
  const { data, error } = await client.from("processing_agreements")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("version", PROCESSING_AGREEMENT_VERSION)
    .maybeSingle();

  if (error) {
    console.error("processing agreement lookup failed", error);
    return NextResponse.json({ ok: false, message: "동의 여부를 확인하지 못했어요." }, { status: 500 });
  }
  return data ? null : NextResponse.json({ code: PROCESSING_AGREEMENT_REQUIRED }, { status: 409 });
}
