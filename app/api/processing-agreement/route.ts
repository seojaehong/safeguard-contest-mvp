import { NextRequest, NextResponse } from "next/server";
import { WorkspaceInviteRequiredError, workspaceInviteRequiredResponse } from "@/lib/admin-invite";
import { PREVIOUS_PROCESSING_AGREEMENT_VERSION, PROCESSING_AGREEMENT_VERSION, SIGNER_ROLES } from "@/lib/processing-agreement";
import { requireProcessingAgreement } from "@/lib/processing-agreement-store";
import { AUTHENTICATED_WORKER_REQUEST_MAX_BYTES, enforceAuthenticatedJsonRequestBodyBudget } from "@/lib/public-work-budget";
import { createSupabaseAdminClient, ensureWorkspaceContext, getWorkspaceUser } from "@/lib/supabase-admin";
import { isRecord } from "@/lib/workspace-api";

export const dynamic = "force-dynamic";

async function authenticate(request: NextRequest) {
  const client = createSupabaseAdminClient();
  if (!client) return NextResponse.json({ ok: false, message: "저장소에 연결하지 못했어요." }, { status: 503 });
  const user = await getWorkspaceUser(client, request.headers, true);
  if (!user) return NextResponse.json({ ok: false, message: "로그인이 필요합니다." }, { status: 401 });
  return { client, user };
}

function storageError(error: unknown) {
  console.error("processing agreement request failed", error);
  return NextResponse.json({ ok: false, message: "동의 기록을 확인하지 못했어요. 다시 시도해 주세요." }, { status: 500 });
}

async function ownedOrganization(client: NonNullable<ReturnType<typeof createSupabaseAdminClient>>, userId: string, id?: string) {
  const query = client.from("organizations").select("id,owner_id").eq("owner_id", userId);
  if (id !== undefined) query.eq("id", id);
  const { data, error } = await query.order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (error) throw error;
  if (data && data.owner_id === userId && (id === undefined || data.id === id)) return data.id;
  return null;
}

const forbidden = () => NextResponse.json({ ok: false, message: "사업장 소유자만 동의할 수 있어요." }, { status: 403 });

export async function GET(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;
  const { client, user } = auth;
  try {
    const selected = request.nextUrl.searchParams.get("organizationId") ?? undefined;
    const id = await ownedOrganization(client, user.id, selected);
    if (selected !== undefined && !id) return forbidden();
    // version is the annex in force. signedVersion is the one this organization actually signed.
    let signedVersion: string | null = null;
    if (id) {
      const revised = await requireProcessingAgreement(client, id, "issue-report-link");
      if (revised && revised.status !== 409) return revised;
      const missing = revised && await requireProcessingAgreement(client, id);
      if (missing && missing.status !== 409) return missing;
      signedVersion = !revised ? PROCESSING_AGREEMENT_VERSION : missing ? null : PREVIOUS_PROCESSING_AGREEMENT_VERSION;
    }
    return NextResponse.json({ ok: true, agreed: signedVersion !== null, version: PROCESSING_AGREEMENT_VERSION, signedVersion });
  } catch (error) {
    return storageError(error);
  }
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
    const selected = body.organizationId;
    if (selected !== undefined && (typeof selected !== "string" || !selected.trim())) return forbidden();
    let organizationId = await ownedOrganization(client, user.id, selected);
    if (!organizationId && selected === undefined) {
      // Only invited admins may initialize a workspace before their first signature.
      const context = await ensureWorkspaceContext(client, user, {});
      organizationId = await ownedOrganization(client, user.id, context.organizationId);
    }
    if (!organizationId) return forbidden();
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
