export const PROCESSING_AGREEMENT_VERSION = "2026-12-24-v2";
/** The annex before worker reports were added. It still covers the roster. */
export const PREVIOUS_PROCESSING_AGREEMENT_VERSION = "2026-12-24";
export const PROCESSING_AGREEMENT_REQUIRED = "processing_agreement_required";
export const SIGNER_ROLES = ["대표자", "위탁계약 권한을 받은 사람"] as const;
export type SignerRole = typeof SIGNER_ROLES[number];

export class ProcessingAgreementRequiredError extends Error {
  constructor() {
    super("작업자 정보를 맡기기 전에 회사의 동의가 필요해요.");
  }
}

export function isProcessingAgreementRequired(status: number, body: unknown) {
  return status === 409 && typeof body === "object" && body !== null
    && "code" in body && body.code === PROCESSING_AGREEMENT_REQUIRED;
}
