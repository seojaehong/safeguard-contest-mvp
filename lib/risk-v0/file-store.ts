// 위험성평가 파일 저장 어댑터 — 서명 URL 발급만 한다(FR-17). 파일 바이트는 서버를 지나가지 않는다.
// 브라우저는 서명 업로드 URL 로 직접 올리고, 작업자는 서명 GET·PUT URL 로 직접 읽고 쓴다.
// 경로는 서버가 DB id(조직/사업장/회차/종류/파일id.확장자)로만 만든다. 클라이언트가 준 경로는 assertStoragePath 로 다시 검사한다.
import { createHmac, timingSafeEqual } from "node:crypto";

export type SignedTransfer = { url: string; method: "PUT" | "GET"; expiresInSeconds: number };

export interface RiskFileStore {
  readonly kind: "supabase" | "memory";
  /** 새 객체를 올릴 서명 URL(PUT). 같은 경로 덮어쓰기는 하지 않는다. */
  signUpload(path: string): Promise<SignedTransfer>;
  /** 내려받기 서명 URL(GET). downloadName 이 있으면 그 이름으로 내려받게 한다. */
  signDownload(path: string, options?: { downloadName?: string; expiresInSeconds?: number }): Promise<SignedTransfer>;
  /** 객체 하나를 지운다. 어떤 기록도 가리키지 않는 새 객체(같은 내용 재발행으로 버려진 것)에만 쓴다. 없는 객체는 조용히 지나간다. */
  remove(path: string): Promise<void>;
}

export type FileScope = { organizationId: string; siteId: string };
export type FileKind = "sources" | "artifacts";
/** pptx = 회의자료 산출물(artifacts) */
export type FileExtension = "xlsx" | "pptx";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PATH_PATTERN = new RegExp(`^(${UUID})/(${UUID})/(${UUID})/(sources|artifacts)/(${UUID})\\.(xlsx|pptx)$`, "u");
const UUID_PATTERN = new RegExp(`^${UUID}$`, "u");
const EXTENSIONS: readonly FileExtension[] = ["xlsx", "pptx"];
const DEFAULT_EXPIRES = 600;

/** 경로 모양을 검사한다. expected 를 주면 그 조직·사업장·회차 밑인지도 본다. */
export function assertStoragePath(path: string, expected?: FileScope & { cycleId: string; kind?: FileKind }): void {
  const match = PATH_PATTERN.exec(path);
  if (!match) throw new Error("저장 경로 모양이 올바르지 않다");
  if (expected && (match[1] !== expected.organizationId || match[2] !== expected.siteId || match[3] !== expected.cycleId
    || (expected.kind && match[4] !== expected.kind))) {
    throw new Error("저장 경로가 확인된 조직·사업장·회차 밖이다");
  }
}

function buildPath(scope: FileScope, cycleId: string, kind: FileKind, fileId: string, extension: FileExtension): string {
  for (const value of [scope.organizationId, scope.siteId, cycleId, fileId]) {
    if (!UUID_PATTERN.test(value)) throw new Error("저장 경로에는 소문자 uuid 만 쓴다");
  }
  if (!EXTENSIONS.includes(extension)) throw new Error(`허용되지 않은 확장자: ${String(extension)}`);
  const path = `${scope.organizationId}/${scope.siteId}/${cycleId}/${kind}/${fileId}.${extension}`;
  assertStoragePath(path);
  return path;
}

export function sourcePath(scope: FileScope, cycleId: string, fileId: string, extension: FileExtension): string {
  return buildPath(scope, cycleId, "sources", fileId, extension);
}

export function artifactPath(scope: FileScope, cycleId: string, fileId: string, extension: FileExtension): string {
  return buildPath(scope, cycleId, "artifacts", fileId, extension);
}

// ── Supabase Storage ────────────────────────────────────────

type StorageResult<T> = { data: T | null; error: { message: string } | null };

/** supabase.storage.from(bucket) 중 쓰는 부분만 */
export type StorageBucketApi = {
  createSignedUploadUrl(path: string): Promise<StorageResult<{ signedUrl: string; path: string; token: string }>>;
  createSignedUrl(path: string, expiresIn: number, options?: { download?: string | boolean }): Promise<StorageResult<{ signedUrl: string }>>;
  remove?(paths: string[]): Promise<StorageResult<unknown>>;
};

/** bucket() 은 매번 supabase.storage.from(<버킷>) 을 돌려준다. 버킷은 비공개(운영 SQL = supabase/storage/ra_files_bucket.sql). */
export function supabaseRiskFileStore(bucket: () => StorageBucketApi): RiskFileStore {
  return {
    kind: "supabase",
    async signUpload(path) {
      assertStoragePath(path);
      const { data, error } = await bucket().createSignedUploadUrl(path);
      if (error || !data) throw new Error(`서명 업로드 URL 발급 실패: ${error?.message ?? "응답 없음"}`);
      // Supabase 서명 업로드 URL 은 2시간 유효(저장소 고정값)
      return { url: data.signedUrl, method: "PUT", expiresInSeconds: 7200 };
    },
    async signDownload(path, options) {
      assertStoragePath(path);
      const expires = options?.expiresInSeconds ?? DEFAULT_EXPIRES;
      const { data, error } = await bucket().createSignedUrl(path, expires);
      if (error || !data) throw new Error(`서명 다운로드 URL 발급 실패: ${error?.message ?? "응답 없음"}`);
      let url = data.signedUrl;
      if (options?.downloadName) {
        const signed = new URL(url);
        signed.searchParams.set("download", options.downloadName);
        url = signed.href;
      }
      return { url, method: "GET", expiresInSeconds: expires };
    },
    async remove(path) {
      assertStoragePath(path);
      const api = bucket();
      if (!api.remove) throw new Error("저장소가 지우기를 지원하지 않는다");
      const { error } = await api.remove([path]);
      if (error) throw new Error(`저장소 객체 지우기 실패: ${error.message}`);
    }
  };
}

// ── 메모리 가짜(단위 시험용) ─────────────────────────────────

export type MemoryRiskFileStore = {
  store: RiskFileStore;
  objects: Map<string, Uint8Array>;
  /** 서명 업로드 URL 로 올린다(토큰 검사) */
  put(url: string, bytes: Uint8Array): void;
  /** 서명 다운로드 URL 로 읽는다(토큰 검사) */
  get(url: string): Uint8Array;
};

export function memoryRiskFileStore(baseUrl: string, secret = "memory-store-secret"): MemoryRiskFileStore {
  const objects = new Map<string, Uint8Array>();
  const sign = (method: string, path: string) => createHmac("sha256", secret).update(`${method}\n${path}`).digest("hex");
  const parse = (url: string, method: "PUT" | "GET") => {
    const parsed = new URL(url);
    const path = decodeURIComponent(parsed.pathname.replace(/^\/mem\//u, ""));
    const token = parsed.searchParams.get("token") ?? "";
    const want = sign(method, path);
    if (token.length !== want.length || !timingSafeEqual(Buffer.from(token), Buffer.from(want))) throw new Error("서명 불일치");
    return path;
  };
  const store: RiskFileStore = {
    kind: "memory",
    async signUpload(path) {
      assertStoragePath(path);
      return { url: `${baseUrl}/mem/${path}?token=${sign("PUT", path)}`, method: "PUT", expiresInSeconds: DEFAULT_EXPIRES };
    },
    async signDownload(path, options) {
      assertStoragePath(path);
      return { url: `${baseUrl}/mem/${path}?token=${sign("GET", path)}`, method: "GET", expiresInSeconds: options?.expiresInSeconds ?? DEFAULT_EXPIRES };
    },
    async remove(path) {
      assertStoragePath(path);
      objects.delete(path);
    }
  };
  return {
    store,
    objects,
    put(url, bytes) {
      const path = parse(url, "PUT");
      if (objects.has(path)) throw new Error("이미 있는 객체(덮어쓰기 없음)");
      objects.set(path, bytes);
    },
    get(url) {
      const path = parse(url, "GET");
      const found = objects.get(path);
      if (!found) throw new Error("객체 없음");
      return found;
    }
  };
}
