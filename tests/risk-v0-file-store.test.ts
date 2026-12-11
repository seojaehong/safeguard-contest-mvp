import { describe, expect, it } from "vitest";
import {
  artifactPath,
  assertStoragePath,
  memoryRiskFileStore,
  sourcePath,
  supabaseRiskFileStore,
  type StorageBucketApi
} from "@/lib/risk-v0/file-store";

// 합성 id — 실제 조직이 아니다.
const SCOPE = {
  organizationId: "00000000-0000-4000-8000-00000000a001",
  siteId: "00000000-0000-4000-8000-00000000a002"
};
const CYCLE = "00000000-0000-4000-8000-00000000a003";
const FILE = "00000000-0000-4000-8000-00000000a004";

describe("저장 경로 — 서버가 DB id 로만 만든다", () => {
  it("원본·발행 파일 경로는 조직/사업장/회차/종류/파일id.확장자", () => {
    expect(sourcePath(SCOPE, CYCLE, FILE, "xlsx")).toBe(`${SCOPE.organizationId}/${SCOPE.siteId}/${CYCLE}/sources/${FILE}.xlsx`);
    expect(artifactPath(SCOPE, CYCLE, FILE, "xlsx")).toBe(`${SCOPE.organizationId}/${SCOPE.siteId}/${CYCLE}/artifacts/${FILE}.xlsx`);
  });

  it("경로 밖으로 나가는 값·uuid 아닌 값·허용 안 된 확장자는 거부", () => {
    expect(() => sourcePath(SCOPE, "../x", FILE, "xlsx")).toThrow();
    expect(() => sourcePath(SCOPE, CYCLE, FILE, "exe" as never)).toThrow();
    expect(() => assertStoragePath(`${SCOPE.organizationId}/${SCOPE.siteId}/${CYCLE}/sources/../${FILE}.xlsx`)).toThrow();
    expect(() => assertStoragePath(`${SCOPE.organizationId}/${SCOPE.siteId}/${CYCLE}/sources/${FILE}.xlsx`)).not.toThrow();
  });

  it("경로가 다른 조직·사업장·회차 밑이면 거부(클라이언트가 준 경로 재검사)", () => {
    const path = sourcePath(SCOPE, CYCLE, FILE, "xlsx");
    expect(() => assertStoragePath(path, { ...SCOPE, cycleId: CYCLE })).not.toThrow();
    expect(() => assertStoragePath(path, { ...SCOPE, siteId: "00000000-0000-4000-8000-00000000b002", cycleId: CYCLE })).toThrow();
    expect(() => assertStoragePath(path, { ...SCOPE, cycleId: "00000000-0000-4000-8000-00000000b003" })).toThrow();
  });
});

describe("Supabase Storage 구현", () => {
  function fakeBucket(calls: string[]): StorageBucketApi {
    return {
      async createSignedUploadUrl(path) {
        calls.push(`upload:${path}`);
        return { data: { signedUrl: `https://proj.supabase.co/storage/v1/object/upload/sign/ra/${path}?token=t`, path, token: "t" }, error: null };
      },
      async createSignedUrl(path, expiresIn, options) {
        calls.push(`download:${path}:${expiresIn}:${options?.download ?? ""}`);
        return { data: { signedUrl: `https://proj.supabase.co/storage/v1/object/sign/ra/${path}?token=d` }, error: null };
      }
    };
  }

  it("서명 업로드·다운로드 URL 을 발급하고 경로를 다시 검사한다", async () => {
    const calls: string[] = [];
    const store = supabaseRiskFileStore(() => fakeBucket(calls));
    const path = sourcePath(SCOPE, CYCLE, FILE, "xlsx");
    const up = await store.signUpload(path);
    expect(up.method).toBe("PUT");
    expect(up.url).toContain("/object/upload/sign/");
    const down = await store.signDownload(path, { downloadName: "위험성평가.xlsx" });
    expect(down.method).toBe("GET");
    expect(calls).toEqual([`upload:${path}`, `download:${path}:600:`]);
    expect(new URL(down.url).searchParams.get("download")).toBe("위험성평가.xlsx");
    await expect(store.signUpload("../etc/passwd")).rejects.toThrow();
  });

  it("저장소 오류는 경로·토큰 없이 오류로 올린다", async () => {
    const store = supabaseRiskFileStore(() => ({
      async createSignedUploadUrl() {
        return { data: null, error: { message: "Bucket not found" } };
      },
      async createSignedUrl() {
        return { data: null, error: { message: "Object not found" } };
      }
    }));
    await expect(store.signUpload(sourcePath(SCOPE, CYCLE, FILE, "xlsx"))).rejects.toThrow(/Bucket not found/);
  });
});

describe("메모리 가짜 구현(시험용)", () => {
  it("서명 URL 로 올리고 내려받는다 — 토큰이 틀리면 거부", async () => {
    const mem = memoryRiskFileStore("http://127.0.0.1:1");
    const path = sourcePath(SCOPE, CYCLE, FILE, "xlsx");
    const up = await mem.store.signUpload(path);
    mem.put(up.url, new Uint8Array([1, 2, 3]));
    const down = await mem.store.signDownload(path);
    expect([...mem.get(down.url)]).toEqual([1, 2, 3]);
    expect(() => mem.get(down.url.replace(/token=[^&]+/, "token=bad"))).toThrow();
    expect(() => mem.put(down.url, new Uint8Array([9]))).toThrow(); // 내려받기 URL 로는 못 올린다
  });
});
