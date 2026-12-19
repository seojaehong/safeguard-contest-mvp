import { NextRequest, NextResponse } from "next/server";
import { WorkspaceInviteRequiredError, workspaceInviteRequiredResponse } from "@/lib/admin-invite";
import { PROCESSING_AGREEMENT_VERSION, SIGNER_ROLES } from "@/lib/processing-agreement";
import { requireProcessingAgreement } from "@/lib/processing-agreement-store";
import { AUTHENTICATED_WORKER_REQUEST_MAX_BYTES, enforceAuthenticatedJsonRequestBodyBudget } from "@/lib/public-work-budget";
import { createSupabaseAdminClient, ensureWorkspaceContext, getWorkspaceUser } from "@/lib/supabase-admin";
import { isRecord } from "@/lib/workspace-api";

export const dynamic = "force-dynamic";

async function authenticate(request: NextRequest) {
  const client = createSupabaseAdminClient();
  if (!client) return NextResponse.json({ ok: false, message: "저장소에 연결하지 못했어요." }, { status: 503 });
  const user = await getWorkspaceUser(client, request.headers, request.method === "POST");
  if (!user) return NextResponse.json({ ok: false, message: "관리자 로그인이 필요합니다." }, { status: 401 });
  return { client, user };
}

function storageError(error: unknown) {
  console.error("processing agreement request failed", error);
  return NextResponse.json({ ok: false, message: "동의 기록을 확인하지 못했어요. 다시 시도해 주세요." }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;
  const { client, user } = auth;
  // Match the workers route's first owned organization without creating a site on page load.
  const { data, error } = await client.from("organizations").select("id")
    .eq("owner_id", user.id).order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (error) return storageError(error);
  const blocked = data && await requireProcessingAgreement(client, data.id);
  if (blocked && blocked.status !== 409) return blocked;
  return NextResponse.json({ ok: true, agreed: Boolean(data && !blocked), version: PROCESSING_AGREEMENT_VERSION });
}

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;
  const { client, user } = auth;
  const budget = await enforceAuthenticatedJsonRequestBodyBudget(request, AUTHENTICATED_WORKER_REQUEST_MAX_BYTES);
  if (!budget.ok) return budget.response;
  const body: unknown = await budget.request.json().catch(() => null);
  const signerRole = isRecord(body) && SIGNER_ROLES.find((role) => role === body.signerRole);
  if (!isRecord(body) || !signerRole || body.version !== PROCESSING_AGREEMENT_VERSION) {
    return NextResponse.json({ ok: false, message: "동의할 자격과 약관 버전을 확인해 주세요." }, { status: 400 });
  }

  try {
    const organizationId = typeof body.organizationId === "string" && body.organizationId
      ? body.organizationId : (await ensureWorkspaceContext(client, user, {})).organizationId;
    const { data: organization, error } = await client.from("organizations").select("owner_id")
      .eq("id", organizationId).maybeSingle();
    if (error) return storageError(error);
    if (organization?.owner_id !== user.id || (body.organizationId !== undefined && body.organizationId !== organizationId)) {
      return NextResponse.json({ ok: false, message: "사업장 소유자만 동의할 수 있어요." }, { status: 403 });
    }
    const { error: insertError } = await client.from("processing_agreements").insert({
      organization_id: organizationId,
      user_id: user.id,
      version: PROCESSING_AGREEMENT_VERSION,
      signer_role: signerRole
    });
    if (insertError && insertError.code !== "23505") return storageError(insertError);
    return NextResponse.json({ ok: true, agreed: true, version: PROCESSING_AGREEMENT_VERSION });
  } catch (error) {
    if (error instanceof WorkspaceInviteRequiredError) return workspaceInviteRequiredResponse({});
    return storageError(error);
  }
}
