// @vitest-environment node
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { clearStoredSafeClawUserContent } from "@/lib/current-workpack";
import { CARRY_KEY, readCarry } from "@/lib/risk-v0/first-time/carry";
import { ownerKey } from "@/lib/risk-v0/first-time/defaults";
import { LedgerStoreError } from "@/lib/risk-v0/ledger-store";
import { fixture, type Json } from "./helpers/delta11";
import { draftCycle, restoreAssessment, sourcedAssessment, standardExcel } from "./helpers/delta13-upload";

afterEach(() => { vi.restoreAllMocks(); });

/** 저장된 행의 경로 한 토막만 다른 것으로 바꾼다. */
const outside = [
  { label: "다른 조직", part: 0 }, { label: "다른 사업장", part: 1 }, { label: "다른 회차", part: 2 }, { label: "다른 종류", part: 3 },
];
function moved(path: string, part: number) {
  const parts = path.split("/");
  parts[part] = part === 3 ? (parts[3] === "sources" ? "artifacts" : "sources") : randomUUID();
  return parts.join("/");
}
function watch(f: ReturnType<typeof fixture>) {
  const signed: string[] = [];
  const sign = f.files.store.signDownload.bind(f.files.store);
  f.files.store.signDownload = (path, ...rest) => { signed.push(path); return sign(path, ...rest); };
  return signed;
}
async function refused(f: ReturnType<typeof fixture>, action: string, body: Json, signed: string[], bad: string) {
  const before = signed.length;
  const result = await f.write(action, body);
  expect([result.status, result.body.code], action + " " + JSON.stringify(result.body).slice(0, 300)).toEqual([403, "PATH_OUT_OF_SCOPE"]);
  expect(signed.slice(before), action + " 주소").not.toContain(bad);
  expect(JSON.stringify(result.body)).not.toContain(bad);
}

it.each(outside)("delta 21 §17 · 저장된 원본 경로가 $label이면 읽기·저장·내보내기를 거절하고 주소를 만들지 않는다", async ({ part }) => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 원본");
  const { source, binding } = await sourcedAssessment(f, cycleId, await standardExcel());
  const sourceFileId = (source.sourceFile as { id: string }).id;
  const preview = { sourceFileId, sheet: "3 위험성평가표", headerRows: (binding as unknown as { headerRows: number[] }).headerRows };
  const bind = { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })), sourceFileId, sheetDecisions: source.sheetDecisions, useCoverType: true };
  expect((await f.write("preview", preview)).status, "고치지 않은 경로").toBe(200);
  const row = f.db.tables.sources[0];
  const right = row.storage_path, bad = moved(right, part);
  // 다른 곳에 같은 이름의 파일이 있어도 내주지 않는다.
  f.files.objects.set(bad, Buffer.from("other"));
  const signed = watch(f);
  row.storage_path = bad;
  await refused(f, "preview", preview, signed, bad);
  await refused(f, "bindings", bind, signed, bad);
  expect(f.db.tables.bindings).toEqual([]);

  row.storage_path = right;
  expect((await f.write("bindings", bind)).status).toBe(201);
  expect((await f.write("exports", { cycleId })).status, "고치지 않은 경로").toBe(201);
  row.storage_path = bad;
  await refused(f, "exports", { cycleId }, signed, bad);
});

it.each(outside)("delta 21 §17 · 같은 파일을 다시 접수할 때 저장된 행이 $label이면 거절한다", async ({ part }) => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 다시 접수");
  const bytes = await standardExcel();
  await sourcedAssessment(f, cycleId, bytes);
  const again = async () => {
    const upload = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
    f.files.put((upload.upload as { url: string }).url, bytes);
    return { cycleId, fileName: "qa.xlsx", path: upload.path };
  };
  // 정상 경로면 이미 있는 원본을 다시 쓴다.
  const reused = await f.post("sources", await again());
  expect((reused.sourceFile as { id: string }).id).toBe(f.db.tables.sources[0].id);
  expect(f.db.tables.sources).toHaveLength(1);
  const body = await again(), signed = watch(f);
  const bad = f.db.tables.sources[0].storage_path = moved(f.db.tables.sources[0].storage_path, part);
  await refused(f, "sources", body, signed, bad);
});

it.each(outside)("delta 21 §17 · 원본 접수는 $label 경로를 받지 않는다", async ({ part }) => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 접수 경로");
  const upload = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  const bad = moved(String(upload.path), part);
  f.files.objects.set(bad, await standardExcel());
  const signed = watch(f);
  await refused(f, "sources", { cycleId, fileName: "qa.xlsx", path: bad }, signed, bad);
  expect(f.db.tables.sources).toEqual([]);
});

const issues: { action: string; body: Json }[] = [
  { action: "exports", body: {} }, { action: "standard-exports", body: {} },
  { action: "tbm-exports", body: { workDate: "2026-12-24", siteName: "QA 첫 사업장" } },
  { action: "meeting-exports", body: { kind: "pre", siteName: "QA 첫 사업장" } },
  { action: "education-exports", body: { educationDate: "2026-12-24", course: "regular", siteName: "QA 첫 사업장" } },
];
it.each(issues.flatMap(issue => outside.map(place => ({ ...issue, ...place }))))(
  "delta 21 §17 · $action 이미 발행한 행의 경로가 $label이면 내주지 않는다", async ({ action, body, part }) => {
    const f = fixture();
    const cycleId = await draftCycle(f, "QA 발행");
    await restoreAssessment(f, cycleId, await standardExcel());
    const first = await f.write(action, { cycleId, ...body });
    expect(first.status, JSON.stringify(first.body).slice(0, 300)).toBe(201);
    const row = f.db.tables.artifacts.at(-1)!;
    // 같은 내용을 다시 발행하면 저장소가 중복(23505)을 알리고 이미 있는 행을 돌려준다.
    f.db.store.insertArtifact = async () => { throw new LedgerStoreError("23505", "ra_artifacts_cycle_sha"); };
    f.db.store.findArtifact = async () => row;
    const again = await f.write(action, { cycleId, ...body });
    expect([again.status, (again.body.artifact as { id: string }).id], "고치지 않은 경로").toEqual([201, row.id]);
    const signed = watch(f);
    const bad = row.storage_path = moved(row.storage_path, part);
    await refused(f, action, { cycleId, ...body }, signed, bad);
  });

it.each([
  { label: "기본 척도", choice: { kind: "builtin", id: "three_level_v1" } },
  { label: "3x3 척도", choice: { kind: "builtin", id: "kosha_3x3_v1" } },
])("delta 21 · 같은 $label를 같은 회차에 두 번 걸면 이미 있는 척도를 쓴다", async ({ choice }) => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 척도");
  const set = () => f.write("cycle-scale", { cycleId, choice });
  expect((await set()).status).toBe(200);
  expect((await set()).status).toBe(200);
  expect(f.db.tables.scales).toHaveLength(1);

  // 두 창이 동시에 걸어 저장소가 23505 로 막은 경우. 첫 조회에서는 아직 보이지 않는다.
  const list = f.db.store.listScales.bind(f.db.store), insert = f.db.store.insertScaleRow.bind(f.db.store);
  let hidden = true;
  const codes: string[] = [];
  f.db.store.listScales = async (...args) => { if (hidden) { hidden = false; return []; } return list(...args); };
  f.db.store.insertScaleRow = (...args) => insert(...args).catch(error => { codes.push((error as LedgerStoreError).code!); throw error; });
  const raced = await set();
  expect(codes).toEqual(["23505"]);
  expect(raced.status, JSON.stringify(raced.body)).toBe(200);
  expect(f.db.tables.scales).toHaveLength(1);
  expect(JSON.stringify(raced.body)).toContain(f.db.tables.scales[0].id);
});

it("delta 21 §18 · 로그아웃하면 사업장마다 기억한 맡을 사람 이름을 모두 지운다", () => {
  const values = new Map<string, string>();
  const storage = {
    get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
  };
  const sites = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of sites) values.set(ownerKey(id), "QA 김담당");
  expect([...values.keys()].every(key => key.startsWith("safeclaw:first-time-owner:"))).toBe(true);
  values.set("other-app", "그대로");
  expect(clearStoredSafeClawUserContent(storage).failedKeys).toEqual([]);
  expect([...values]).toEqual([["other-app", "그대로"]]);
});

function logs() {
  const seen: unknown[][] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...args) => { seen.push(args); });
  return () => inspect(seen, { depth: 10 });
}
it.each(["QA비밀답 {", '{"v":3,"answers":QA비밀답}', '{"QA비밀답'])("delta 21 §19 · 못 읽은 이어쓰기 자료(%s)의 원문을 로그에 남기지 않는다", raw => {
  const printed = logs();
  const values = new Map([[CARRY_KEY, raw]]);
  const storage = { getItem: (key: string) => values.get(key) ?? null, removeItem: (key: string) => { values.delete(key); } };
  expect(readCarry(storage, Date.now(), () => true)).toBeNull();
  expect(values.size).toBe(0);
  expect(printed()).not.toMatch(/비밀|SyntaxError|Unexpected|JSON/u);
});

it.each([
  { label: "일반 오류", error: () => new Error("QA비밀 김아무개 010") },
  { label: "저장소 오류", error: () => new LedgerStoreError("23514", "QA비밀 김아무개 010") },
])("delta 21 §19 · 표지를 못 옮겨도 로그에 원문을 남기지 않는다 · $label", async ({ error }) => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 표지");
  const { source, binding } = await sourcedAssessment(f, cycleId, await standardExcel());
  f.db.store.updateCycle = async () => { throw error(); };
  const printed = logs();
  const saved = await f.write("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, useCoverType: true });
  expect(saved.status).toBe(201);
  expect(saved.body.coverFailed).toBe(true);
  expect(printed()).not.toMatch(/비밀|김아무개/u);
});
