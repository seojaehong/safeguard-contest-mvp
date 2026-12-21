import { NextRequest, NextResponse } from "next/server";
import {
  analyzeHazardPhotos,
  getPhotoVisionReadiness,
  createSafeClawDbMcpHazardResolver,
  resolveHazardPhotoEvidence,
  type HazardPhotoVisionAnalysis,
  MAX_HAZARD_PHOTO_FILES,
  MAX_HAZARD_PHOTO_REQUEST_BYTES,
  MAX_HAZARD_PHOTO_TOTAL_BYTES
} from "@/lib/photo-vision-analysis";
import { partialAnalysisMessage, publicPhotoAnalysis } from "@/lib/photo-vision-public";
import { canMemberAnalyzePhotos, checkPhotoAnalysisBudget, photoBudgetMessage } from "@/lib/photo-analysis-budget";
import { readInputHazardPhotoForm } from "@/lib/operation-improvements";
import { withPublicPhotoAnalysisAdmission } from "@/lib/public-distributed-rate-limit";
import { enforcePublicMultipartRequestBodyBudget } from "@/lib/public-work-budget";
import { createSupabaseAdminClient, getWorkspaceUser } from "@/lib/supabase-admin";
import { projectPublicFailure } from "@/lib/server/public-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  void request;
  const readiness = getPhotoVisionReadiness();
  return NextResponse.json({
    ok: readiness.ok,
    status: readiness.ok ? "ready" : "unavailable",
    maxInputPhotos: readiness.maxInputPhotos,
    maxBytesPerPhoto: readiness.maxBytesPerPhoto,
    maxTotalPhotoBytes: readiness.maxTotalPhotoBytes,
    maxRequestBytes: readiness.maxRequestBytes,
    allowedMimeTypes: readiness.allowedMimeTypes,
    acceptedOnly: readiness.acceptedOnly,
    beforeAfterSupported: readiness.beforeAfterSupported,
    ocrSupported: readiness.ocrSupported,
    message: readiness.ok
      ? "사진 분석/OCR 기능을 사용할 수 있습니다."
      : "사진 분석/OCR 기능을 현재 사용할 수 없습니다."
  });
}

async function handlePost(request: NextRequest) {
  const deadline = Date.now() + maxDuration * 1000;
  const client = createSupabaseAdminClient();
  if (!client) {
    return NextResponse.json({
      ok: false,
      configured: false,
      message: "관리자 인증 저장소가 설정되지 않아 사진 분석을 시작할 수 없습니다."
    }, { status: 503 });
  }
  const user = await getWorkspaceUser(client, request.headers, canMemberAnalyzePhotos(false));
  if (!user) {
    return NextResponse.json({
      ok: false,
      configured: true,
      message: "관리자 로그인이 필요합니다."
    }, { status: 401 });
  }

  const contentLengthValue = request.headers.get("content-length");
  const contentLength = Number(contentLengthValue);
  if (!contentLengthValue || !Number.isFinite(contentLength) || contentLength <= 0) {
    return NextResponse.json({
      ok: false,
      code: "content_length_required",
      message: "사진 분석 요청의 Content-Length가 필요합니다."
    }, { status: 411 });
  }
  if (contentLength > MAX_HAZARD_PHOTO_REQUEST_BYTES) {
    return NextResponse.json({
      ok: false,
      code: "photo_payload_too_large",
      message: "사진 분석 요청 전체 용량이 허용 한도를 초과합니다."
    }, { status: 413 });
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json({
      ok: false,
      message: "현장 사진 분석은 multipart/form-data 요청만 지원합니다."
    }, { status: 400 });
  }

  const bodyBudget = await enforcePublicMultipartRequestBodyBudget(
    request,
    MAX_HAZARD_PHOTO_REQUEST_BYTES,
    "photo analysis multipart body exceeds the request byte budget"
  );
  if (!bodyBudget.ok) return bodyBudget.response;
  const boundedRequest = bodyBudget.request === request
    ? request
    : new NextRequest(bodyBudget.request);
  const form = await boundedRequest.formData();
  const { question, photos } = readInputHazardPhotoForm(form);
  if (!photos.length) {
    return NextResponse.json({
      ok: false,
      message: "분석할 현장 사진을 1장 이상 첨부해 주세요."
    }, { status: 400 });
  }
  if (photos.length > MAX_HAZARD_PHOTO_FILES) {
    return NextResponse.json({
      ok: false,
      message: `현장 사진은 최대 ${MAX_HAZARD_PHOTO_FILES}장까지 분석할 수 있습니다.`
    }, { status: 400 });
  }
  const totalPhotoBytes = photos.reduce((total, photo) => total + photo.size, 0);
  if (totalPhotoBytes > MAX_HAZARD_PHOTO_TOTAL_BYTES) {
    return NextResponse.json({
      ok: false,
      code: "photo_payload_too_large",
      message: "첨부한 사진의 합계 용량이 허용 한도를 초과합니다."
    }, { status: 413 });
  }

  const budget = await checkPhotoAnalysisBudget({ request, userId: user.id, photoCount: photos.length });
  if (!budget.allowed) {
    return NextResponse.json({
      ok: false,
      code: budget.reason === "user_daily" ? "PHOTO_DAILY_LIMIT" : "PHOTO_MONTHLY_BUDGET",
      message: photoBudgetMessage(budget.reason)
    }, { status: 429 });
  }

  const progressive = request.headers.get("accept") === "text/event-stream";
  let analysis: HazardPhotoVisionAnalysis;
  try {
    analysis = await analyzeHazardPhotos({ question, photos }, {
      signal: request.signal,
      ...(progressive ? { harness: null } : {})
    });
  } catch (error) {
    if (request.signal.aborted) throw error;
    const failure = projectPublicFailure({
      scope: "photo-hazard-analysis",
      code: "PHOTO_ANALYSIS_FAILED",
      message: "현장 사진 분석을 완료하지 못했습니다.",
      error,
    });
    return NextResponse.json({
      ok: false,
      configured: true,
      ...failure,
    }, { status: 502 });
  }
  if (progressive && analysis.candidates.length) {
    return streamEvidence(analysis, question, request.signal, deadline);
  }
  return NextResponse.json(photoPayload(analysis));
}

function photoPayload(analysis: HazardPhotoVisionAnalysis) {
  const publicAnalysis = publicPhotoAnalysis(analysis);
  const hasAnalysis = analysis.status === "analyzed" || analysis.status === "partial";
  return {
    ok: hasAnalysis,
    configured: analysis.providerMode !== "unconfigured",
    ...(!hasAnalysis ? { code: "PHOTO_ANALYSIS_FAILED" } : {}),
    analysis: publicAnalysis,
    message: analysis.status === "analyzed"
      ? "현장 사진에서 위험요인 후보를 도출했습니다."
      : analysis.status === "partial"
        ? `현장 사진 일부 처리: ${partialAnalysisMessage(analysis.counts)}.`
        : publicAnalysis.errorMessage || "현장 사진 분석을 완료하지 못했습니다."
  };
}

function streamEvidence(analysis: HazardPhotoVisionAnalysis, question: string, requestSignal: AbortSignal, deadline: number) {
  const consumer = new AbortController();
  // Leave time to flush a terminal event before the function deadline.
  const timeout = AbortSignal.timeout(Math.max(0, deadline - Date.now() - 1000));
  const signal = AbortSignal.any([requestSignal, consumer.signal, timeout]);
  const encoder = new TextEncoder();
  let completed!: Promise<void>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      const stop = () => {
        if (consumer.signal.aborted) return; // The reader has already closed the stream.
        if (timeout.aborted && !requestSignal.aborted) send({ kind: "error" });
        controller.close();
      };
      completed = (async () => {
        if (signal.aborted) { stop(); return; }
        signal.addEventListener("abort", stop, { once: true });
        try {
          send({ kind: "candidates", payload: photoPayload(analysis) });
          const failedIds: string[] = [];
          const final = await resolveHazardPhotoEvidence(analysis, question, createSafeClawDbMcpHazardResolver(),
            signal, id => failedIds.push(id));
          if (!signal.aborted) send({ kind: "final", payload: photoPayload(final), failedIds });
        } catch (error) {
          if (!signal.aborted) {
            console.error("[photo-analysis] evidence stream failed", error);
            send({ kind: "error" });
          }
        } finally {
          signal.removeEventListener("abort", stop);
          if (!signal.aborted) controller.close();
        }
      })();
    },
    cancel(reason) { consumer.abort(reason); }
  });
  return {
    response: new Response(stream, { headers: {
      "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", "Vary": "Accept"
    } }),
    completed
  };
}

export async function POST(request: NextRequest) {
  return withPublicPhotoAnalysisAdmission(request, () => handlePost(request));
}
