import { describe, expect, it } from "vitest";
import { OfficeJobError, officeWorkerConfigFromEnv, runOfficeJob } from "@/lib/risk-v0/office-worker-client";

const CFG = { url: "https://worker.example", token: "tok", timeoutMs: 1000 };

function fakeFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit }[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

describe("변환·파싱 작업자 /jobs 클라이언트", () => {
  it("환경변수 둘이 다 있어야 설정된다", () => {
    expect(officeWorkerConfigFromEnv({})).toBeNull();
    expect(officeWorkerConfigFromEnv({ OFFICE_CONVERT_URL: "https://w/", OFFICE_CONVERT_TOKEN: "" })).toBeNull();
    expect(officeWorkerConfigFromEnv({ OFFICE_CONVERT_URL: "https://w/", OFFICE_CONVERT_TOKEN: "t" })).toMatchObject({ url: "https://w", token: "t" });
  });

  it("로컬 시험용 인자 덤프 — OFFICE_JOB_ARGS_DUMP_DIR 가 있을 때만 xlsx.fill 의 op·args 를 남기고 서명 URL 은 싣지 않는다", async () => {
    const { mkdtempSync, readdirSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    expect(officeWorkerConfigFromEnv({ OFFICE_CONVERT_URL: "https://w", OFFICE_CONVERT_TOKEN: "t" })?.argsDumpDir).toBeUndefined();
    const dir = mkdtempSync(join(tmpdir(), "ow-dump-"));
    const cfg = officeWorkerConfigFromEnv({ OFFICE_CONVERT_URL: "https://w", OFFICE_CONVERT_TOKEN: "t", OFFICE_JOB_ARGS_DUMP_DIR: dir });
    expect(cfg?.argsDumpDir).toBe(dir);
    const ok = { ok: true, op: "xlsx.fill", data: {}, warnings: [] };
    const args = { cells: [{ sheet: "S", cell: "A1", value: 1 }], rows: null };
    await runOfficeJob({ ...cfg!, fetch: fakeFetch(200, ok) }, { op: "xlsx.fill", inputUrl: "https://s/in?token=SECRET", outputUrl: "https://s/out?token=SECRET2", args });
    await runOfficeJob({ ...cfg!, fetch: fakeFetch(200, { ...ok, op: "xlsx.inspect" }) }, { op: "xlsx.inspect", inputUrl: "https://s/in?token=SECRET" });
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const text = readFileSync(join(dir, files[0]), "utf8");
    expect(JSON.parse(text)).toEqual({ op: "xlsx.fill", args });
    expect(text).not.toContain("SECRET");
  });

  it("Bearer 토큰과 JSON 본문으로 POST /jobs 를 부르고 성공 결과를 돌려준다", async () => {
    const seen: { url?: string; init?: RequestInit }[] = [];
    const body = {
      ok: true,
      op: "xlsx.inspect",
      data: { sheets: [] },
      warnings: [],
      input: { sha256: "a".repeat(64), bytes: 10 },
      meta: { op: "xlsx.inspect", engine: { name: "k-labor/office", version: "0.2.2", commit: "c", dirty: false } }
    };
    const result = await runOfficeJob({ ...CFG, fetch: fakeFetch(200, body, seen) }, { op: "xlsx.inspect", inputUrl: "https://s/in" });
    expect(result.input?.sha256).toBe("a".repeat(64));
    expect(seen[0].url).toBe("https://worker.example/jobs");
    expect((seen[0].init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(seen[0].init?.body))).toEqual({ op: "xlsx.inspect", inputUrl: "https://s/in" });
  });

  it("작업자 실패(ok:false)는 코드·상태를 가진 OfficeJobError — 메시지에 URL 을 싣지 않는다", async () => {
    const run = runOfficeJob(
      { ...CFG, fetch: fakeFetch(422, { ok: false, code: "PRESERVATION_LOSS", message: "보존 손실" }) },
      { op: "xlsx.fill", inputUrl: "https://s/in?token=SECRET", outputUrl: "https://s/out?token=SECRET2", args: {} }
    );
    await expect(run).rejects.toBeInstanceOf(OfficeJobError);
    await run.catch((error: OfficeJobError) => {
      expect(error.code).toBe("PRESERVATION_LOSS");
      expect(error.status).toBe(422);
      expect(error.message).not.toContain("SECRET");
    });
  });

  it("op 이름이 다르거나 JSON 이 아니면 오류", async () => {
    await expect(
      runOfficeJob({ ...CFG, fetch: fakeFetch(200, { ok: true, op: "xlsx.fill", data: {}, warnings: [], meta: {} }) }, { op: "xlsx.inspect", inputUrl: "https://s/in" })
    ).rejects.toThrow(/op/);
    const notJson = (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch;
    await expect(runOfficeJob({ ...CFG, fetch: notJson }, { op: "xlsx.inspect", inputUrl: "https://s/in" })).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });

  it("시간이 넘으면 TIMEOUT", async () => {
    const hang = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    await expect(runOfficeJob({ ...CFG, timeoutMs: 20, fetch: hang }, { op: "xlsx.inspect", inputUrl: "https://s/in" })).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});
