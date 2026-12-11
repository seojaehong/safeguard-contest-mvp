import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as admission from "@/lib/public-distributed-rate-limit";
import { POST } from "@/app/api/risk-v0/first-time-guest/[action]/route";
import { PUBLIC_JSON_BODY_READ_TIMEOUT_MS } from "@/lib/public-work-budget";
import { GUEST_MAX_BODY_BYTES } from "@/lib/risk-v0/first-time/guest";
import { GUEST_MAX_JOBS } from "@/lib/risk-v0/first-time/choices";
import { answers, enableGuest, guest, member, post, samples } from "./helpers/batch-cases";
import { counts, fixtures } from "./helpers/batch-snapshot";
import { mobileDraft } from "./helpers/batch-mobile";

beforeEach(enableGuest);
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function measure() {
  const results = [];
  for (const sample of samples.slice(0, 4)) {
    for (const action of ["preview", "draft"]) {
      const { response, db } = await guest(action, sample);
      expect(response.status).toBe(200);
      expect(db.requests.length).toBeGreaterThan(0);
      results.push({ label: sample.jobs.length + "/" + action, ...counts(db) });
    }
  }
  return results;
}

it("G1 공정 1·7·23·40개에서 preview·draft의 기본 SELECT가 12회 이하다", async () => {
  for (const row of await measure()) {
    console.info(row.label, { total: row.total, base: row.base, extra: row.extra });
    expect.soft(row.invalidPages, row.label).toEqual([]);
    expect.soft(row.overBudget, row.label).toEqual([]);
    expect.soft(row.base, row.label).toBeLessThanOrEqual(12);
  }
}, 60_000);

it("G2 여섯 표본의 비회원 응답과 회원 원장·엑셀 입력이 master 바이트와 같다", async () => {
  for (const sample of samples) {
    const check = (name: string, bytes: Buffer) => {
      const file = sample.id + "." + name + ".json";
      expect(bytes.equals(readFileSync(fixtures + "/" + file)), file).toBe(true);
    };
    for (const action of ["preview", "draft"]) {
      const { response } = await guest(action, sample);
      expect(response.status).toBe(200);
      check(action, Buffer.from(await response.arrayBuffer()));
    }
    for (const [name, input] of Object.entries(await member(sample))) check(name, Buffer.from(JSON.stringify(input)));
  }
}, 60_000);

it("G3 요청 안에서 같은 표·조건·페이지를 두 번 읽지 않는다", async () => {
  for (const row of await measure()) {
    console.info(row.label, { duplicateSelects: row.duplicates.length });
    expect.soft(row.duplicates, row.label).toEqual([]);
  }
}, 60_000);

it("G4 참고표 SELECT 하나가 실패하면 preview·draft 모두 부분 행 없이 같은 500 응답을 낸다", async () => {
  const expected = { ok: false, code: "INTERNAL", message: "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요." };
  for (const action of ["preview", "draft"]) {
    const healthy = await guest(action, samples[2]);
    expect(healthy.response.status).toBe(200);
    const { response, db } = await guest(action, samples[2], healthy.db.requests.length);
    expect(db.failures).toBe(1);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(JSON.stringify(expected));
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
});

it("G5 실제 CSS로 렌더한 390×844 최종 초안과 문서에 가로 넘침이 없다", mobileDraft, 120_000);

it("G6 비회원 IP·동시 요청·본문·수신·선택 제한과 no-store를 유지한다", async () => {
  expect(GUEST_MAX_BODY_BYTES).toBe(32 * 1024);
  expect(PUBLIC_JSON_BODY_READ_TIMEOUT_MS).toBe(10_000);
  expect(GUEST_MAX_JOBS).toBe(40);
  for (const action of ["preview", "draft"]) {
    const { response } = await guest(action, samples[3]);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const over = { ...answers(samples[3]), jobs: [...samples[3].jobs, "T07327"] };
    const denied = await post(action, JSON.stringify({ answers: over }));
    expect(denied.status).toBe(400);
    expect((await denied.json()).code).toBe("TOO_MANY_JOBS");
    expect(denied.headers.get("cache-control")).toBe("no-store");
  }
  const oversized = await post("draft", " ".repeat(32 * 1024 + 1));
  expect(oversized.status).toBe(413);
  expect(oversized.headers.get("cache-control")).toBe("no-store");
  expect(admission.checkPublicRateLimit).toHaveBeenLastCalledWith(expect.objectContaining({
    limit: 60, windowMs: 600_000, identifier: expect.stringMatching(/^192\.0\.2\./),
  }));
  expect(admission.acquirePublicConcurrencyLease).toHaveBeenLastCalledWith(expect.objectContaining({ concurrency: 4 }));
  vi.useFakeTimers();
  try {
    const init: RequestInit & { duplex: "half" } = { method: "POST", body: new ReadableStream(), duplex: "half" };
    const slow = POST(new Request("http://localhost/draft", init), { params: Promise.resolve({ action: "draft" }) });
    let settled = false;
    const observed = slow.then(response => { settled = true; return response; });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    const timedOut = await observed;
    expect(timedOut.status).toBe(408);
    expect(timedOut.headers.get("cache-control")).toBe("no-store");
  } finally {
    vi.useRealTimers();
  }
});
