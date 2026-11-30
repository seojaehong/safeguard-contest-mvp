#!/usr/bin/env node
// 013 원장 마이그레이션 운영 적용·쓰기 시험 실행기 — Supabase Management API(PAT) 전용. MCP 를 쓰지 않는다.
// 절차서 = docs/risk-v0/apply-runbook.md. 2026-11-23 작성 시점에 한 번도 실행하지 않았다.
//
// 사용:
//   node scripts/risk-v0/ledger/prod-apply.mjs <단계> --ref <프로젝트 ref> [--yes] [--env-file <경로>]
//   단계 = health | preflight | apply | postcheck | write-test | leftover | rollback
//   · --ref 는 기본값이 없다. 셸의 SUPABASE_URL 은 읽지 않는다(다른 프로젝트를 가리킨 사고가 있었다).
//   · 쓰는 단계(apply·write-test·rollback)는 --yes 없이는 보낼 SQL 의 요약만 찍고 끝난다.
//   · 토큰 = 환경변수 SUPABASE_ACCESS_TOKEN, 없으면 --env-file(기본 ~/.claude/.env)의 같은 이름 줄. 값은 찍지 않는다.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const FILES = {
  preflight: join(HERE, "preflight.sql"),
  apply: join(ROOT, "supabase/migrations/013_risk_assessment_ledger.sql"),
  postcheck: join(HERE, "postcheck.sql"),
  "write-test": join(HERE, "write-test.sql"),
  leftover: join(HERE, "leftover-check.sql"),
  rollback: join(ROOT, "supabase/rollback/013_risk_assessment_ledger.down.sql")
};
const WRITES = new Set(["apply", "write-test", "rollback"]);
const STEPS = new Set(["health", ...Object.keys(FILES)]);

function parseArgs(argv) {
  const [step, ...rest] = argv;
  const out = { step, ref: null, yes: false, envFile: join(homedir(), ".claude", ".env") };
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === "--ref") out.ref = rest[++i] ?? null;
    else if (rest[i] === "--yes") out.yes = true;
    else if (rest[i] === "--env-file") out.envFile = rest[++i];
    else throw new Error(`모르는 인자: ${rest[i]}`);
  }
  if (!STEPS.has(out.step)) throw new Error(`단계는 ${[...STEPS].join("|")} 중 하나`);
  if (!out.ref || !/^[a-z0-9]{20}$/u.test(out.ref)) throw new Error("--ref <20자 프로젝트 ref> 가 필요하다(기본값 없음)");
  return out;
}

function loadToken(envFile) {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN.trim();
  const line = readFileSync(envFile, "utf8").split(/\r?\n/u).find((l) => l.startsWith("SUPABASE_ACCESS_TOKEN="));
  if (!line) throw new Error(`${envFile} 에 SUPABASE_ACCESS_TOKEN 줄이 없다`);
  // 서버에서 옮긴 값은 따옴표로 감싸여 있을 수 있다(따옴표째 보내면 401).
  return line.slice("SUPABASE_ACCESS_TOKEN=".length).trim().replace(/^['"]|['"]$/gu, "");
}

async function api(token, method, path, body) {
  const started = Date.now();
  const res = await fetch(`https://api.supabase.com/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 2000) };
  }
  return { status: res.status, ms: Date.now() - started, json };
}

function sqlOf(step) {
  const sql = readFileSync(FILES[step], "utf8");
  return { sql, sha12: createHash("sha256").update(sql).digest("hex").slice(0, 12), bytes: Buffer.byteLength(sql) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`단계=${args.step} ref=${args.ref}`);

  if (args.step !== "health" && WRITES.has(args.step) && !args.yes) {
    const { sha12, bytes } = sqlOf(args.step);
    console.log(`[미리보기] ${FILES[args.step]} (${bytes}바이트, sha256 앞 12자 ${sha12}) — 보내려면 --yes`);
    return 0;
  }

  const token = loadToken(args.envFile);

  if (args.step === "health") {
    const r = await api(token, "GET", `/projects/${args.ref}/health?services=db,rest`);
    console.log(JSON.stringify({ http: r.status, ms: r.ms, body: r.json }));
    return r.status === 200 && Array.isArray(r.json) && r.json.every((s) => s.healthy !== false) ? 0 : 1;
  }

  // 적용 직전에는 같은 실행 안에서 점검을 다시 돌린다 — 따로 돌린 점검 결과를 믿지 않는다.
  if (args.step === "apply") {
    const pre = await api(token, "POST", `/projects/${args.ref}/database/query`, { query: sqlOf("preflight").sql });
    const row = Array.isArray(pre.json) ? pre.json[0] : null;
    console.log(JSON.stringify({ preflight: { http: pre.status, ms: pre.ms, row } }));
    if (pre.status >= 300 || !row || row.ok !== true) {
      console.error("중단: 적용 전 점검이 ok=true 가 아니다");
      return 1;
    }
  }

  const { sql, sha12 } = sqlOf(args.step);
  const r = await api(token, "POST", `/projects/${args.ref}/database/query`, { query: sql });
  console.log(JSON.stringify({ file: FILES[args.step], sha12, http: r.status, ms: r.ms, body: r.json }));

  if (args.step === "write-test") {
    const message = JSON.stringify(r.json);
    if (message.includes("RA_WRITE_TEST_PASS")) {
      console.log("WRITE_TEST=PASS (블록이 예외로 끝나 전부 되돌려졌다 — leftover 단계로 확인)");
      return 0;
    }
    console.log(message.includes("RA_WRITE_TEST_FAIL") ? "WRITE_TEST=FAIL" : "WRITE_TEST=UNKNOWN(시험 자체 오류)");
    return 1;
  }
  if (r.status >= 300) return 1;
  if (args.step === "preflight" || args.step === "postcheck") {
    return Array.isArray(r.json) && r.json[0]?.ok === true ? 0 : 1;
  }
  if (args.step === "leftover") {
    const row = Array.isArray(r.json) ? r.json[0] : null;
    return row && Number(row.synthetic_orgs) === 0 && Number(row.synthetic_sites) === 0 ? 0 : 1;
  }
  return 0;
}

main().then(
  (code) => {
    console.log(`rc=${code}`);
    process.exit(code);
  },
  (error) => {
    console.error(`오류: ${error.message}`);
    process.exit(2);
  }
);
