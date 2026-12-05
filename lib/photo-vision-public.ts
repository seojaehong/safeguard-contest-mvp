import { publicPhotoOutputDiagnostic } from "@/lib/photo-output-diagnostic";
import type {
  HazardPhotoAnalysisError,
  HazardPhotoVisionAnalysis,
  HazardPhotoVisionCandidate
} from "@/lib/photo-vision-analysis";

export function partialAnalysisMessage(counts: {
  analyzed: number;
  rejected: number;
  failed: number;
  unconfigured: number;
}) {
  return [
    `분석 ${counts.analyzed}장`,
    `거부 ${counts.rejected}장`,
    `실패 ${counts.failed}장`,
    `미설정 ${counts.unconfigured}장`
  ].join(" · ");
}

export function publicPhotoError(error: HazardPhotoAnalysisError | null): HazardPhotoAnalysisError | null {
  if (!error) return null;
  const { code, retryable } = error;
  if (
    error.code === "empty_file"
    || error.code === "unsupported_mime"
    || error.code === "file_too_large"
  ) {
    return { code, retryable, message: error.message };
  }
  if (error.code === "invalid_signature") {
    return {
      code: "invalid_signature",
      message: "사진 파일 시그니처를 확인하지 못했습니다.",
      retryable: false,
    };
  }
  if (error.code === "provider_unconfigured") {
    return { code, retryable, message: "사진 분석 제공자 설정을 확인해야 합니다." };
  }
  if (code === "all_candidates_excluded" || code === "invalid_model_output") {
    const diagnostic = publicPhotoOutputDiagnostic(error.diagnostic);
    return {
      code, retryable, ...(diagnostic && { diagnostic }),
      message: code === "all_candidates_excluded" ? "사진에서 확정할 후보 없음" : "사진 분석 결과 형식을 확인하지 못했습니다."
    };
  }
  return { code, retryable, message: "사진 분석 제공자 응답을 확인하지 못했습니다." };
}

export function publicCandidate(candidate: HazardPhotoVisionCandidate): HazardPhotoVisionCandidate {
  return {
    ...candidate,
    harness: {
      ...candidate.harness,
      errorMessage: candidate.harness.errorMessage
        ? "근거 하네스가 위험 후보를 확정하지 못했습니다."
        : null,
    },
  };
}

export function publicPhotoAnalysis(analysis: HazardPhotoVisionAnalysis): HazardPhotoVisionAnalysis {
  return {
    ...analysis,
    images: analysis.images.map((image) => ({
      ...image,
      candidates: image.candidates.map(publicCandidate),
      error: publicPhotoError(image.error),
    })),
    candidates: analysis.candidates.map(publicCandidate),
    ...(analysis.harness ? {
      harness: {
        ...analysis.harness,
        errorMessage: analysis.harness.errorMessage
          ? "근거 하네스가 위험 후보를 확정하지 못했습니다."
          : null,
      },
    } : {}),
    errorMessage: analysis.status === "unconfigured"
      ? "사진 분석 제공자 설정을 확인해야 합니다."
      : analysis.status === "failed"
        ? analysis.images.length && analysis.images.every(image => image.error?.code === "all_candidates_excluded")
          ? "사진에서 확정할 후보 없음"
          : "현장 사진 분석을 완료하지 못했습니다."
        : undefined,
  };
}
