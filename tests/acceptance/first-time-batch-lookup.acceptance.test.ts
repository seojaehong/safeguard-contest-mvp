import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as admission from "@/lib/public-distributed-rate-limit";
import { POST } from "@/app/api/risk-v0/first-time-guest/[action]/route";
import { PUBLIC_JSON_BODY_READ_TIMEOUT_MS } from "@/lib/public-work-budget";
import { GUEST_MAX_BODY_BYTES } from "@/lib/risk-v0/first-time/guest";
import { GUEST_MAX_JOBS } from "@/lib/risk-v0/first-time/choices";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import { V0_SHEET_NAMES } from "@/lib/risk-v0/sheet-binding";
import { answers, enableGuest, guest, member, memberAttempt, post, samples } from "./helpers/batch-cases";
import { counts, fixtures } from "./helpers/batch-snapshot";
import { mobileDraft } from "./helpers/batch-mobile";
import changes from "./fixtures/delta21-stage6.json";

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

/** delta_21 99항: 기준 파일의 줄을 이름이 같은 일끼리 처음 나온 자리에 모은다. 자리가 바뀐 줄의 번호만 다시 매기고 나머지는 기준 그대로 둔다. */
function grouped(id: string, file: string) {
  const bytes = readFileSync(fixtures + "/" + file);
  const jobs = (JSON.parse(readFileSync(fixtures + "/" + id + ".draft.json", "utf8")).rows as { job: string }[]).map(row => row.job);
  const order = [...new Set(jobs)].flatMap(name => jobs.flatMap((job, at) => job === name ? [at] : []));
  if (order.every((from, at) => from === at)) return bytes;
  const move = (value: unknown): unknown => {
    if (Array.isArray(value)) return (value.length === order.length ? order.map((from, at) => {
      const row = { ...value[from] };
      for (const key of ["display_order", "number"]) if (key in row) row[key] = value[at][key];
      return row;
    }) : value).map(move);
    return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, move(item)])) : value;
  };
  return Buffer.from(JSON.stringify(move(JSON.parse(bytes.toString("utf8")))));
}

// 2027-01-02: pin the approved labels and theme independently of the workbook generator.
function workbookBaseline(bytes: Buffer) {
  const input: { spec: XlsxSpec } = JSON.parse(bytes.toString("utf8"));
  expect(bytes.equals(Buffer.from(JSON.stringify(input))), "Workbook fixture must round-trip byte for byte").toBe(true);
  const { sheets } = input.spec;
  function header(sheet: number, column: number, key: string, from: string, to: string) {
    const cell = sheets[sheet].columns[column];
    expect(cell).toMatchObject({ key, header: from });
    cell.header = to;
  }
  header(2, 2, "accidentType", "사고유형", "재해형태");
  header(3, 5, "acceptable", "허용 여부", "허용 가능 여부");
  header(3, 6, "controlMeasure", "감소대책", "개선대책");
  expect(sheets[4]).toMatchObject({ name: "4 감소대책 실행", title: "감소대책 실행" });
  sheets[4].name = "4 개선대책 실행";
  sheets[4].title = "개선대책 실행";
  header(4, 1, "controlMeasure", "감소대책", "개선대책");
  header(4, 3, "due", "예정일", "개선 예정일");
  header(4, 4, "completedDate", "완료일", "개선 완료일");
  expect(sheets).toHaveLength(8);
  const themedSheets = sheets.map(sheet => {
    expect(sheet).not.toHaveProperty("theme");
    const entries = Object.entries(sheet);
    const printIndex = entries.findIndex(([key]) => key === "print");
    expect(printIndex).toBeGreaterThanOrEqual(0);
    entries.splice(printIndex, 0, ["theme", "water"]);
    return Object.fromEntries(entries);
  });
  return Buffer.from(JSON.stringify({ ...input, spec: { ...input.spec, sheets: themedSheets } }));
}

it("G2 여섯 표본의 비회원 응답과 회원 원장·표준 엑셀 입력이 검수 기준 바이트와 같다", async () => {
  for (const sample of samples) {
    const check = (name: string, bytes: Buffer) => {
      const file = sample.id + "." + name + ".json";
      const evidence = process.env.QA_BATCH_EVIDENCE === "1" ? "evaluation/qa11_logs/batch-actual" : null;
      if (evidence) {
        mkdirSync(evidence, { recursive: true });
        writeFileSync(evidence + "/" + file, bytes);
      }
      const baseline = grouped(sample.id, file);
      const expected = name === "workbook" ? workbookBaseline(baseline) : baseline;
      expect.soft(bytes.equals(expected), file).toBe(true);
    };
    for (const action of ["preview", "draft"]) {
      const { response } = await guest(action, sample);
      expect(response.status).toBe(200);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (action === "draft") { check(action, bytes); continue; }
      // delta_19 1항: 미리보기는 합쳐 보이는 업종인지 함께 알린다. 표본은 모두 검수 기록이 있는 업종이다. 나머지는 기준 바이트 그대로다.
      const { sharedHazards, ...rest } = JSON.parse(bytes.toString("utf8"));
      expect.soft(sharedHazards, sample.id).toBe(true);
      check(action, Buffer.from(JSON.stringify(rest)));
    }
    if (sample.id === "building-one") {
      // delta_10 §1 and delta_11 §1: this legacy process has no reviewed pair.
      const attempt = await memberAttempt(sample);
      expect(attempt.result.status).toBe(400);
      expect(attempt.result.body).toEqual({
        ok: false,
        code: "NO_ROWS",
        message: "고른 일에 맞는 위험요인이 없어요. 하는 일을 다시 골라 주세요.",
      });
      expect(attempt.tables.cycles).toEqual([]);
      expect(attempt.tables.assessments).toEqual([]);
      expect(attempt.tables.scales).toEqual([]);
      expect(attempt.ledger).toEqual([]);
      expect(attempt.jobs).toEqual([]);
      continue;
    }
    for (const [name, input] of Object.entries(await member(sample))) check(name, Buffer.from(JSON.stringify(input)));
  }
}, 60_000);

it("G2 91002 옛 답의 위험·대책 56쌍이 응답·원장·표준 엑셀 입력에 한 번씩만 나온다", async () => {
  const sample = samples.find(item => item.id === "hospitality-forty")!;
  const pair = (hazard: unknown, controlMeasure: unknown) => JSON.stringify([hazard, controlMeasure]);
  const responses = [];
  for (const action of ["preview", "draft"]) {
    const { response } = await guest(action, sample);
    expect(response.status, action).toBe(200);
    const { rows }: { rows: { hazard: string; controlMeasure: string }[] } = await response.json();
    responses.push([action, rows.map(row => pair(row.hazard, row.controlMeasure))] as const);
  }

  const saved = await member(sample);
  const ledger = saved.ledger as [scope: unknown, rows: {
    hazard_text: string;
    raw_values: { extra: { controlMeasure: string } };
  }[]][];
  const ledgerPairs = ledger.flatMap(([, rows]) => rows.map(row => pair(row.hazard_text, row.raw_values.extra.controlMeasure)));
  const delivery = changes.filter(x => x.h.startsWith("배달지에서 손님에게"));
  expect(delivery).toHaveLength(2);
  for (const x of delivery) {
    expect(ledgerPairs).toContain(pair(x.nh, x.ny));
    expect(ledgerPairs).not.toContain(pair(x.h, x.y));
  }
  const workbook = saved.workbook?.spec as XlsxSpec;
  const assessment = workbook.sheets.find(sheet => sheet.name === V0_SHEET_NAMES[3]);
  expect(assessment?.rows).toBeDefined();
  const workbookPairs = assessment!.rows!.map(row => pair(row.hazard, row.controlMeasure));

  for (const [label, pairs] of [...responses, ["ledger", ledgerPairs] as const, ["workbook", workbookPairs] as const]) {
    expect(pairs, label).toHaveLength(56);
    expect(pairs.length - new Set(pairs).size, label).toBe(0);
    expect(new Set(pairs), label).toEqual(new Set(ledgerPairs));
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
  // delta_11 §2: fail the last reference SELECT after earlier reads succeeded.
  // Keep a manual row in the same request, so saving only that row also fails this test.
  const manual = samples.find(sample => sample.id === "korean-custom")!;
  const healthy = await memberAttempt(manual);
  expect(healthy.result.status).toBe(201);
  expect(healthy.tables.assessments.length).toBeGreaterThan(1);
  expect(healthy.db.requests.length).toBeGreaterThan(1);
  const failed = await memberAttempt(manual, healthy.db.requests.length);
  expect(failed.db.failures).toBe(1);
  expect(failed.result.status).toBe(500);
  expect(failed.result.body).not.toHaveProperty("rows");
  expect(failed.tables.cycles).toEqual([]);
  expect(failed.tables.assessments).toEqual([]);
  expect(failed.tables.scales).toEqual([]);
  expect(failed.ledger).toEqual([]);
  expect(failed.jobs).toEqual([]);
  expect((await failed.write()).status).toBe(201);
  expect(failed.tables.cycles).toHaveLength(1);
  expect(failed.tables.assessments).toHaveLength(healthy.tables.assessments.length);
  expect(failed.ledger).toEqual(healthy.ledger);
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
