// k-labor 변환·파싱 작업자(tools/convert-worker) POST /jobs 클라이언트 — 서명 URL 방식(FR-17).
// 고객 파일 파싱·채우기는 작업자 안에서만 한다. 이 모듈은 JSON 만 주고받는다(파일 바이트를 만지지 않는다).
// 서명 URL 에는 토큰이 들어 있으므로 오류 메시지·로그에 URL 을 싣지 않는다.

import { RISK_EXPORT_SOURCE } from "@/lib/risk-assessment-export-body";

export type OfficeJobOp = "xlsx.inspect" | "xlsx.extract" | "xlsx.fill" | "xlsx.make" | "pptx.meeting" | "pptx.tbm" | "pptx.broadcast" | "pptx.education" | "convert";

export type OfficeJobRequest = {
  op: OfficeJobOp;
  inputUrl?: string;
  outputUrl?: string;
  args?: Record<string, unknown>;
};

export type OfficeJobWarning = { code: string; message: string; at?: string };
export type OfficeEngineInfo = { name: string; version: string; commit: string; dirty: boolean };

export type OfficeJobSuccess<T> = {
  ok: true;
  op: OfficeJobOp;
  data: T;
  warnings: OfficeJobWarning[];
  input?: { sha256: string; bytes: number };
  output?: { sha256: string; bytes: number; contentType: string };
  meta: { op: string; engine?: OfficeEngineInfo };
};

export type OfficeWorkerConfig = {
  url: string;
  token: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** 로컬 시험 전용: xlsx.fill 의 op·args 를 이 폴더에 JSON 으로 남긴다(서명 URL 은 빼고). 운영에는 두지 않는다 */
  argsDumpDir?: string;
};

export class OfficeJobError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = "OfficeJobError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** OFFICE_CONVERT_URL·OFFICE_CONVERT_TOKEN 둘 다 있어야 한다. 호스트를 옮길 때는 이 둘만 바꾼다. */
export function officeWorkerConfigFromEnv(env: Record<string, string | undefined>): OfficeWorkerConfig | null {
  const url = env.OFFICE_CONVERT_URL?.trim().replace(/\/+$/u, "");
  const token = env.OFFICE_CONVERT_TOKEN?.trim();
  if (!url || !token) return null;
  const timeout = Number(env.OFFICE_CONVERT_TIMEOUT_MS);
  const argsDumpDir = env.OFFICE_JOB_ARGS_DUMP_DIR?.trim();
  return { url, token, timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 90_000, ...(argsDumpDir ? { argsDumpDir } : {}) };
}

async function dumpFillArgs(dir: string, request: OfficeJobRequest): Promise<void> {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
  writeFileSync(join(dir, `xlsx-fill-${stamp}.json`), JSON.stringify({ op: request.op, args: request.args }, null, 1));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function runOfficeJob<T>(config: OfficeWorkerConfig, request: OfficeJobRequest): Promise<OfficeJobSuccess<T>> {
  const doFetch = config.fetch ?? fetch;
  if (config.argsDumpDir && request.op === "xlsx.fill") await dumpFillArgs(config.argsDumpDir, request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 90_000);
  let response: Response;
  try {
    response = await doFetch(`${config.url}/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      // The worker stamps metadata before hashing and uploading the signed artifact.
      body: JSON.stringify(request.op === "xlsx.make" || request.op === "xlsx.fill"
        ? { ...request, args: { ...request.args, documentCreator: RISK_EXPORT_SOURCE } }
        : request),
      signal: controller.signal,
      cache: "no-store"
    });
  } catch (error) {
    if (controller.signal.aborted) throw new OfficeJobError("TIMEOUT", 504, `작업자 시간 초과(${request.op})`);
    throw new OfficeJobError("WORKER_UNREACHABLE", 502, `작업자에 닿지 못했다(${request.op}): ${(error as Error).name}`);
  } finally {
    clearTimeout(timer);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new OfficeJobError("BAD_RESPONSE", 502, `작업자 응답이 JSON 이 아니다(${request.op}, HTTP ${response.status})`);
  }
  if (!isRecord(body)) throw new OfficeJobError("BAD_RESPONSE", 502, `작업자 응답 모양이 다르다(${request.op})`);
  if (body.ok !== true) {
    const code = typeof body.code === "string" ? body.code : "WORKER_FAILED";
    const message = typeof body.message === "string" ? body.message : "작업자 실패";
    throw new OfficeJobError(code, response.status >= 400 ? response.status : 502, `${request.op}: ${message}`, body.details);
  }
  if (body.op !== request.op) throw new OfficeJobError("BAD_RESPONSE", 502, `작업자 응답 op 가 다르다(${request.op} ≠ ${String(body.op)})`);
  return body as unknown as OfficeJobSuccess<T>;
}
