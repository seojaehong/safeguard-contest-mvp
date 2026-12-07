import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

const decisions = ["keep_astra", "take_sol", "original_fit", "drop", "human", "take_sol"];
const tickets = decisions.map((decision, i) => ({
  industry: "00001", job: "T00001", concept: "C-" + i, libraryVersion: 1, decision, reason: "검토", priority: "high"
}));
const sentence = { hazard: "기존 문장", measures: ["기존 대책"], legalBasis: [] };
const candidates = [{ article: "제1조", paragraph: null, verified_at: "2026-11-25" }];
const pairs = tickets.map(({ decision, reason, priority, ...id }) => ({ ...id, fit: false, sentence, review: "astra-only" }));
const jsonl = (rows: unknown[]) => rows.map(row => JSON.stringify(row) + "\n").join("");
const folders: string[] = [];
afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(last = tickets[5]) {
  const dir = mkdtempSync(path.join(tmpdir(), "first-time-tiebreak-"));
  folders.push(dir);
  for (const sub of ["tiebreak", "legal-fill", "judged"]) mkdirSync(path.join(dir, sub));
  const write = (name: string, content: string) => writeFileSync(path.join(dir, name), content);
  const read = (name: string) => readFileSync(path.join(dir, name), "utf8");
  write("table.json", JSON.stringify({ pairs }));
  [tickets.slice(0, 2), tickets.slice(2, 4), [tickets[4]], [last]].forEach((rows, i) =>
    write(`tiebreak/part-${i + 1}.jsonl`, jsonl(rows)));
  const merged = tickets.map(({ industry, job: process, concept, libraryVersion }, i) => ({
    industry, process, concept, libraryVersion, sol: i === 5 ? { fit: true, sentence: null } : {
      fit: false, sentence: { hazard: "솔 문장", measures: ["솔 대책"], legal_basis: [] }
    }
  }));
  write("judged/sample-merged.jsonl", jsonl(merged.slice(0, 3)));
  write("fit-judged-service-merged.jsonl", jsonl(merged.slice(3)));
  write("legal-fill/proposals.jsonl", jsonl(pairs.map(({ industry, job, concept }, i) => ({
    key: { industry, job, concept }, libraryVersion: 1, candidates, confidence: ["조건부", "직접 대응", "보류", "직접 대응", "직접 대응", "보류"][i]
  }))));
  write("tiebreak/human-pending.jsonl", "previous\n");
  const run = () => spawnSync(process.execPath, ["scripts/first-time-fit-tiebreak-apply.mjs",
    "--table", path.join(dir, "table.json"), "--evidence", dir], { encoding: "utf8" });
  return { read, run };
}

it("다섯 재심 결정·솔 원문 복귀·직접 대응 후보를 반영하고 재실행해도 같다", () => {
  const { run, read } = fixture();
  const first = run();
  expect(first.status, first.stderr).toBe(0);
  const table = read("table.json");
  const result = JSON.parse(table).pairs;
  expect(result).toHaveLength(pairs.length);
  for (const i of [0, 1, 2, 3, 5]) expect(result[i]).toMatchObject({ review: "tiebreak",
    tiebreak: { decision: decisions[i], judgedBy: "gpt-6.2-astra", judgedAt: "2026-12-07" } });
  expect(result[0]).toMatchObject({ fit: false, sentence });
  expect(result[1]).toMatchObject({ fit: false, sentence: { hazard: "솔 문장", measures: ["솔 대책"], legalBasis: candidates } });
  for (const i of [2, 3, 5]) {
    expect(result[i].fit).toBe(i !== 3);
    expect(result[i]).not.toHaveProperty("sentence");
  }
  expect(result[4]).toEqual({ ...pairs[4], sentence: { ...sentence, legalBasis: candidates } });
  expect(read("tiebreak/human-pending.jsonl")).toBe(jsonl([tickets[4]]));
  expect(JSON.parse(first.stdout).legal).toEqual({ applied: 2, skippedRemoved: 1 });
  const second = run();
  expect(second.status, second.stderr).toBe(0);
  expect(read("table.json")).toBe(table);
});

it.each([
  ["unknown key", { ...tickets[5], concept: "missing" }],
  ["version mismatch", { ...tickets[5], libraryVersion: 2 }]
] as const)("%s가 마지막 조각에 있으면 판정표와 사람 검토 목록을 모두 보존한다", (message, bad) => {
  const { run, read } = fixture(bad);
  const original = read("table.json");
  const result = run();
  expect(result.status).not.toBe(0);
  expect(result.stderr.toLowerCase()).toContain(message);
  expect(read("table.json")).toBe(original);
  expect(read("tiebreak/human-pending.jsonl")).toBe("previous\n");
});
