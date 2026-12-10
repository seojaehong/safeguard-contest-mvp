import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
// 판정 대기열은 12월 6일 전수 재현(KRAS 공정만, 카탈로그 K 공정 이전)으로 만들었다 — 그 원본에 고정한다
import repro from "@/evaluation/first-time-all-industries/fit-baselines/repro-all-20261206.json";

const dir = "evaluation/first-time-all-industries";
const catalog = "lib/risk-v0/first-time/industry-fit.json";
const order = ["manufacturing", "construction", "others", "agri_mining"];
const scratch: string[] = [];
function temp() {
  const folder = mkdtempSync(path.join(tmpdir(), "fit-batches-"));
  scratch.push(folder);
  return folder;
}
afterEach(() => { for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true }); });
const read = (file: string) => readFileSync(file, "utf8");
const lines = (file: string) => read(file).trimEnd().split("\n");
const cli = (tool: string, ...args: string[]) => spawnSync(process.execPath,
  [`scripts/first-time-fit-${tool}.mjs`, ...args], { encoding: "utf8" });
type Row = { industry: string; process: string; concept: string; libraryVersion: number };
const key = (r: Row) => [r.industry, r.process, r.concept].join("/");
type Batch = { id: string; classes: string[]; industries: number; pairs: number };

it("사본의 282개 소분류와 공정별 쌍을 정확히 한 묶음으로 나눈다", () => {
  const config: { order: string[]; batches: Batch[] } = JSON.parse(read(dir + "/fit-batches.json"));
  expect(config.order).toEqual(order);
  expect(config.batches.map(b => b.id).sort()).toEqual(["service", ...order].sort());
  expect(new Set(repro.reports.map(r => r.business)).size).toBe(282);
  for (const report of repro.reports) expect(config.batches.filter(b => b.classes.includes(report.major))).toHaveLength(1);
  const service = config.batches.find(b => b.id === "service");
  expect(service?.classes.slice().sort()).toEqual(repro.serviceClasses.slice().sort());
  expect(service?.industries).toBe(57);
  const table: { pairs: { industry: string; job: string; concept: string; libraryVersion?: number }[] } = JSON.parse(read(catalog));
  for (const batch of config.batches) {
    const industries = repro.reports.filter(r => batch.classes.includes(r.major));
    expect(industries.length).toBe(batch.industries);
    const expected = new Map(industries.flatMap(r => r.processes.filter(p => p.conceptCount)
      .map(p => [r.business + "/" + p.code, p.conceptCount] as const)));
    expect([...expected.values()].reduce((a, b) => a + b, 0)).toBe(batch.pairs);
    if (batch.id === "service") continue;
    const files = readdirSync(dir + "/queue").filter(f => f.startsWith(batch.id + "-")).sort();
    const queued: Row[] = [];
    for (const [index, file] of files.entries()) {
      expect(file).toBe(batch.id + "-" + String(index + 1).padStart(2, "0") + ".jsonl");
      const chunk = lines(dir + "/queue/" + file);
      expect(chunk.length).toBeLessThanOrEqual(1500);
      for (const line of chunk) {
        const row: Row = JSON.parse(line);
        queued.push(row);
      }
    }
    const keys = queued.map(key);
    expect([...new Set(keys)].sort()).toEqual(keys);
    expect(files.length).toBe(Math.ceil(keys.length / 1500));
    const universe = new Map(queued.map(row => [key(row), row]));
    const ids = new Set(industries.map(i => i.business));
    for (const p of table.pairs.filter(p => ids.has(p.industry))) {
      expect(p.libraryVersion).toBeTypeOf("number");
      const row = { ...p, process: p.job, libraryVersion: Number(p.libraryVersion) };
      if (universe.has(key(row))) expect(universe.get(key(row))?.libraryVersion).toBe(row.libraryVersion);
      universe.set(key(row), row);
    }
    const versioned = [...universe.values()].map(row => key(row) + "/" + row.libraryVersion);
    const baseline = JSON.parse(read(dir + "/fit-baselines/" + batch.id + ".json"));
    expect(createHash("sha256").update(versioned.sort().join("\n")).digest("hex")).toBe(baseline.keyDigest);
    for (const row of universe.values()) {
      const process = row.industry + "/" + row.process;
      expected.set(process, (expected.get(process) ?? 0) - 1);
    }
    expect(new Set(expected.values())).toEqual(new Set([0]));
  }
});

it("서비스 1차 판정을 두 번 반영하면 파일 바이트가 같다", () => {
  const table = path.join(temp(), "table.json");
  writeFileSync(table, read(catalog));
  const replay = () => cli("apply", "--merged", dir + "/fit-judged-service-merged.jsonl", "--judged-at", "2026-12-06", "--table", table);
  const first = replay();
  expect(first.status, first.stderr).toBe(0);
  const initialJudgments = readFileSync(table);
  const result = replay();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ changed: false, batches: { service: { applied: 1615 } } });
  expect(readFileSync(table).equals(initialJudgments)).toBe(true);
});

const snapshot = process.env.FIRST_TIME_FIT_SNAPSHOT;
it.skipIf(!snapshot)("실제 사본으로 재생성하면 판정된 쌍이 제외되고 재실행 순서가 같다", () => {
  const out = temp();
  const generate = (batch: string, chunk = "1500") => {
    const result = cli("queue", "--snapshot", String(snapshot), "--batch", batch, "--chunk", chunk, "--out", out);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  };
  expect(generate("service")).toMatchObject({ industries: 57, pairs: 1716, pending: 0, chunks: 0 });
  const table: { pairs: { industry: string; job: string; concept: string }[] } = JSON.parse(read(catalog));
  const seen = new Set(table.pairs.map(p => [p.industry, p.job, p.concept].join("/")));
  for (const id of order) {
    const run = generate(id);
    const saved = readdirSync(dir + "/queue").filter(f => f.startsWith(id + "-")).sort();
    const pending = saved.flatMap(f => lines(dir + "/queue/" + f)).filter(line => !seen.has(key(JSON.parse(line))));
    const actual = readdirSync(path.join(out, "queue")).filter(f => f.startsWith(id + "-")).sort();
    expect(run.pending).toBe(pending.length);
    expect(actual.flatMap(f => lines(path.join(out, "queue", f)))).toEqual(pending);
  }
  generate("others", "10");
  const final = generate("others");
  expect(readdirSync(path.join(out, "queue")).filter(f => f.startsWith("others-"))).toHaveLength(final.chunks);
}, 30_000);

it("키 순서가 다른 판정을 병합하고 low·불일치만 HTML에 남긴다", () => {
  const output = temp();
  const [astra, sol, merged, html] = ["astra", "sol", "merged", "review.html"].map(f => path.join(output, f));
  const sample = lines(dir + "/fit-judged-service-astra.jsonl").slice(0, 3).map(line =>
    ({ ...JSON.parse(line), fit: true, sentence: null, confidence: "high" }));
  const jsonl = (rows: unknown[]) => rows.map(x => JSON.stringify(x)).join("\n") + "\n";
  writeFileSync(astra, jsonl(sample));
  const other = [{ ...sample[2], fit: false }, { ...sample[1], confidence: "low" }, sample[0]];
  writeFileSync(sol, jsonl(other));
  const run = () => cli("merge", "--astra", astra, "--sol", sol, "--out", merged, "--html", html);
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(lines(merged).map(s => JSON.parse(s).agreed)).toEqual([true, false, false]);
  expect(read(html)).toContain(sample[2].concept);
  expect(read(html)).not.toContain(sample[0].concept);
  const before = read(merged);
  for (const bad of [other.slice(1), [other[0], other[1], other[1]],
    [other[0], other[1], { ...other[2], concept: "wrong" }],
    [other[0], other[1], { ...other[2], libraryVersion: 99 }]]) {
    writeFileSync(sol, jsonl(bad));
    expect(run().status).not.toBe(0);
    expect(read(merged)).toBe(before);
  }
});

it("여러 건설업 조각을 함께 반영하고 실패한 입력은 원본을 보존한다", () => {
  const root = temp(), scriptDir = path.join(root, "scripts");
  const base = path.join(root, dir);
  for (const folder of [scriptDir, path.join(base, "queue"), path.join(base, "fit-baselines")]) mkdirSync(folder, { recursive: true });
  for (const script of ["first-time-fit-apply.mjs", "first-time-fit-io.mjs"]) copyFileSync("scripts/" + script, path.join(scriptDir, script));
  const rows = ["T01", "T02", "T03"].map(process => ({
    industry: "C00001", industryName: "시험 업종", process, processName: "시험 공정", concept: "C-TEST", libraryVersion: 1
  }));
  const jsonl = (items: unknown[]) => items.map(r => JSON.stringify(r)).join("\n") + "\n";
  const hash = createHash("sha256").update(rows.map(r => key(r) + "/1").join("\n")).digest("hex");
  writeFileSync(path.join(base, "fit-batches.json"), JSON.stringify({ batches: [{ id: "construction" }] }));
  writeFileSync(path.join(base, "fit-baselines/construction.json"), JSON.stringify({ batch: "construction",
    industries: ["C00001"], processes: 3, pairs: 3, inherited: 0, inheritedSentenceProcesses: [], keyDigest: hash }));
  writeFileSync(path.join(base, "fit-sources.jsonl"), jsonl([{ ...rows[0], hazard: "시험 원문", measures: ["대책"], legal_basis: [] }]));
  writeFileSync(path.join(base, "queue/construction-01.jsonl"), jsonl(rows.slice(0, 2)));
  writeFileSync(path.join(base, "queue/construction-02.jsonl"), jsonl(rows.slice(2)));
  const table = path.join(root, "table.json"), first = path.join(root, "first"), last = path.join(root, "last");
  const decision = { fit: true, confidence: "high", reason: "시험", sentence: null };
  const judged = rows.map((r, i) => ({ ...r, agreed: i !== 1, astra: decision, sol: i === 1 ? { ...decision, confidence: "low" } : decision }));
  writeFileSync(table, '{"pairs":[]}');
  const run = (...files: string[]) => spawnSync(process.execPath, [path.join(scriptDir, "first-time-fit-apply.mjs"),
    "--judged-at", "2026-12-07", "--table", table, ...files.flatMap(f => ["--merged", f])], { encoding: "utf8" });
  writeFileSync(first, jsonl(judged.slice(0, 2)));
  writeFileSync(last, jsonl(judged.slice(2)));
  expect(run(last, last).status).not.toBe(0);
  for (const invalid of [judged.slice(0, 1), [{ ...judged[0], process: "T99" }],
    [{ ...judged[0], agreed: false }, judged[1]]]) {
    writeFileSync(first, jsonl(invalid));
    expect(run(last, first).status).not.toBe(0);
    expect(read(table)).toBe('{"pairs":[]}');
  }
  writeFileSync(first, jsonl(judged.slice(0, 2)));
  const result = run(last, first);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).batches.construction).toMatchObject({
    before: { pending: 3, withoutReviewedSentence: 3 }, after: { pending: 0, agreed: 2, astraOnly: 1, withoutReviewedSentence: 0 }
  });
  expect(JSON.parse(read(table)).pairs[1]).toMatchObject({ industry: "C00001", fit: true, review: "astra-only", judgedAt: "2026-12-07" });
  const previous = read(table);
  expect(run(first, last).status).toBe(0);
  expect(read(table)).toBe(previous);
});

it("기존 서비스 독립 판정 1,615쌍을 병합하면 보관된 판정과 일치한다", () => {
  const output = path.join(temp(), "merged");
  const prefix = dir + "/fit-judged-service-";
  const result = cli("merge", "--astra", prefix + "astra.jsonl", "--sol", prefix + "sol.jsonl", "--out", output);
  expect(result.status, result.stderr).toBe(0);
  expect(lines(output).map(r => JSON.parse(r))).toEqual(lines(prefix + "merged.jsonl").map(r => JSON.parse(r)));
});
