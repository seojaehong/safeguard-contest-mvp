import { expect, it } from "vitest";
import reviews from "@/lib/risk-v0/first-time/type-review.json";
import { snapshotClient } from "./helpers/batch-snapshot";
import { columns, cover, direct, fixture, restaurant, workbook, type Preview } from "./helpers/delta11";

const rowsOf = (body: object) => (body as { rows: Preview[] }).rows;
const compact = (text: string | undefined) => (text ?? "").trim().replace(/\s+/gu, " ");
const key = (hazard: string | undefined, measure: string | undefined) => JSON.stringify([compact(hazard), compact(measure)]);

it("01 정상 · 검수본 한식과 검수 기록 없는 업종의 미리보기", async () => {
  const f = fixture();
  const reviewed = await f.guest("preview", { answers: restaurant });
  expect(reviewed.status).toBe(200);
  expect(rowsOf(reviewed.body)).toHaveLength(38); // delta_21 69항에서 한 줄을 빼고 72항에서 한 줄을 더했다
  expect(reviews.some(entry => entry.industry === "10001")).toBe(false);
  const original = await f.guest("preview", { answers: { business: "10001", jobs: ["T00011"], presence: {} } });
  expect(original.status).toBe(200);
  expect(rowsOf(original.body).length).toBeGreaterThan(0);
}, 12_000);

it.each(["all", undefined])("01 결함 · 옛 유형 %s의 묶음 코드와 검수 짝을 미리보기·원장·엑셀에서 대조", async typeId => {
  const f = fixture();
  const reviewed = reviews.filter(business => business.industry === "91002");
  expect(reviewed.length).toBeGreaterThan(1);
  const union = new Set(reviewed.flatMap(business =>
    business.wording.map(row => key(row.hazard, row.measure))));
  for (const business of reviewed) {
    const jobs = business.menu.flatMap(job => job.codes);
    const typed = await f.guest("preview", { answers: { ...restaurant, typeId: business.typeId, jobs } });
    expect(typed.status, business.typeId).toBe(200);
    for (const row of rowsOf(typed.body)) union.add(key(row.hazard, row.controlMeasure));
  }
  const expected = await f.guest("preview", { answers: { ...restaurant, jobs: ["T07291", "T05538", "T07284"] } });
  expect(expected.status).toBe(200);
  expect(rowsOf(expected.body).length).toBeGreaterThan(0);
  const answers = { ...restaurant, typeId, jobs: ["T07291"] };
  const preview = await f.guest("preview", { answers });
  expect(preview.status, JSON.stringify(preview.body).slice(0, 400)).toBe(200);
  const rows = rowsOf(preview.body);
  expect(rows.length).toBeGreaterThan(0);
  const pairs = rows.map(row => key(row.hazard, row.controlMeasure));
  const missing = rowsOf(expected.body).map(row => key(row.hazard, row.controlMeasure)).filter(row => !pairs.includes(row));
  expect.soft(missing, "missing reviewed pairs in the expanded delivery group").toEqual([]);
  expect.soft(pairs.filter(row => !union.has(row)), "unreviewed preview pairs").toEqual([]);
  const cycle = await f.make(answers);
  const ledger = await f.rows(cycle);
  const file = columns(await workbook(await f.exportBytes(cycle)));
  expect(ledger.map(row => key(row.fields.hazard, row.fields.controlMeasure)).sort()).toEqual(
    file.rows.map(row => key(row["위험한 상황과 결과"] ?? "", row["감소대책"] ?? "")).sort());
  expect.soft(ledger.filter(row => !union.has(key(row.fields.hazard, row.fields.controlMeasure ?? "")))).toEqual([]);
}, 15_000);

const withLookup = { ...restaurant, jobs: ["T07285", "T07286"], customJob: direct.customJob };
const targets = ["guest-preview", "guest-draft", "first-time-preview", "first-time"] as const;
function submit(f: ReturnType<typeof fixture>, target: typeof targets[number]) {
  return target === "guest-preview" || target === "guest-draft"
    ? f.guest(target === "guest-preview" ? "preview" : "draft", { answers: withLookup })
    : f.write(target, { answers: withLookup });
}
it.each(targets)("02 결함 · %s 참고표 SELECT가 한 번 실패하면 부분 응답·저장을 거절", async target => {
  const healthy = snapshotClient();
  const control = await submit(fixture(healthy), target);
  expect(control.status).toBe(target === "first-time" ? 201 : 200);
  expect(healthy.requests.length).toBeGreaterThan(0);
  const failing = snapshotClient(healthy.requests.length);
  const f = fixture(failing);
  const result = await submit(f, target);
  expect(failing.failures).toBe(1);
  expect.soft(result.status).toBeGreaterThanOrEqual(500);
  expect.soft(result.body).not.toHaveProperty("rows");
  expect.soft(f.db.tables.cycles).toHaveLength(0);
  expect.soft(f.db.tables.assessments).toHaveLength(0);
}, 12_000);

it("02 정상 · 같은 장애에서 직접 적은 일만 미리보기·초안·저장 후 엑셀로 받기", async () => {
  const reference = snapshotClient(1);
  const f = fixture(reference);
  for (const action of ["preview", "draft"]) expect((await f.guest(action, { answers: direct })).status).toBe(200);
  expect((await f.write("first-time-preview", { answers: direct })).status).toBe(200);
  const id = await f.make(direct);
  expect(reference.requests).toEqual([]);
  expect((await f.rows(id)).map(r => r.fields.process)).toEqual([direct.customJob]);
  // delta_13 §3: the name in the process column satisfies work classification.
  const quality = await f.get("quality", id);
  expect(quality.status).toBe(200);
  expect((quality.body.findings as { ruleId: string }[]).map(finding => finding.ruleId)).not.toContain("RQ-R15");
  expect(columns(await workbook(await f.exportBytes(id))).rows.map(row => row["공정"] || row["작업"])).toEqual([direct.customJob]);
}, 12_000);

it("14 정상 · 값이 있는 감소대책과 기존 문자열 기간은 표준 엑셀 왕복 뒤에도 같다", async () => {
  const f = fixture();
  const id = await f.make();
  await f.record(id, { conductedFrom: "2026-12-19", conductedTo: "2026-12-22" });
  const file = await f.exportBytes(id);
  const book = await workbook(file);
  expect(columns(book).rows.some(row => row["감소대책"])).toBe(true);
  expect(cover(book, "실시 기간").text).toMatch(/2026-12-19.*2026-12-22/u);
  const { id: restored } = await restore(f, file);
  expect(f.db.tables.cycles.find(cycle => cycle.id === restored)).toMatchObject({
    conducted_from: "2026-12-19", conducted_to: "2026-12-22",
  });
}, 14_000);

async function restore(f: ReturnType<typeof fixture>, bytes: Buffer) {
  const id = String(((await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 엑셀 재업로드" })).cycle as { id: string }).id);
  const fileName = "QA 표준 엑셀.xlsx";
  const destination = await f.post("uploads", { cycleId: id, fileName }, 200);
  f.files.put((destination.upload as { url: string }).url, bytes);
  const registered = await f.post("sources", { cycleId: id, fileName, path: destination.path });
  expect(registered.standard).toBe(true);
  const binding = (registered.proposals as { sheet: string; binding: { columns: { col: string; target: string }[] } }[])
    .find(item => item.sheet === "3 위험성평가표")?.binding;
  if (!binding) throw Error("Standard assessment binding missing");
  await f.post("bindings", {
    ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (registered.sourceFile as { id: string }).id, sheetDecisions: registered.sheetDecisions, useCoverType: true,
  });
  return { id };
}

it("14 결함 · 대책이 전부 빈 엑셀에 감소대책 열을 두고 단일 날짜형 셀을 양쪽 날짜로 복원", async () => {
  const f = fixture();
  const id = await f.make(direct);
  const book = await workbook(await f.exportBytes(id));
  const table = columns(book);
  expect.soft(table.header.has("감소대책")).toBe(true);
  expect(table.rows).toHaveLength(1);
  expect.soft(table.rows[0]["감소대책"]).toBe("");
  // Use a row with a real risk to exercise normal sheet adoption during the round trip.
  const source = await workbook(await f.exportBytes(await f.make()));
  const dateCell = cover(source, "실시 기간");
  dateCell.value = new Date("2026-12-17T00:00:00Z");
  dateCell.numFmt = "yyyy-mm-dd";
  const bytes = Buffer.from(await source.xlsx.writeBuffer());
  expect(cover(await workbook(bytes), "실시 기간").value).toBeInstanceOf(Date);
  const restored = await restore(f, bytes);
  expect.soft(f.db.tables.cycles.find(cycle => cycle.id === restored.id)).toMatchObject({
    conducted_from: "2026-12-17", conducted_to: "2026-12-17",
  });
  expect((await f.rows(restored.id)).length).toBeGreaterThan(0);
}, 14_000);
