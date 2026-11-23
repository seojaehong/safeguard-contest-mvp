#!/usr/bin/env node
// 경로 A 로컬 E2E(API) — 로컬 스택(게이트웨이·PostgREST·Postgres) + 로컬 작업자 + next dev 에 대고 끝까지 돈다.
//   로그인(합성 사용자) → 회차 → 서명 URL 업로드 → 접수(작업자 inspect·extract) → 바인딩 확정 저장 → 초안 수정·행 추가 →
//   확정(ID 발급) → 같은 서식 내려받기(ID) → 원본과 비교(zip 부품·칸) → 다음 회차에 그 파일 재업로드 → ID 매칭률
//   + 교차 조직 403/404 + DB 겹(PostgREST RLS) 확인.
// 운영과 무관(로컬 주소만). 표본 파일은 경로로만 읽고 저장소에 넣지 않는다. 결과·내려받은 파일은 --out(gitignore) 에.
// 사용: node scripts/risk-v0/local-stack/e2e.mjs --sample <xlsx> --out artifacts/risk-ledger-local/e2e-<시각>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compareXlsx } from "./compare-xlsx.mjs";

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SAMPLE = arg("--sample");
const OUT = arg("--out");
const APP = arg("--app", "http://127.0.0.1:3100");
const GATEWAY = arg("--gateway", "http://127.0.0.1:54331");
const ANON = process.env.LOCAL_ANON_KEY;
if (!SAMPLE || !OUT || !ANON) {
  console.error("--sample · --out · LOCAL_ANON_KEY(stack.env) 필요");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const ORG_B = "00000000-0000-4000-8000-00000000b001";
const SITE_B = "00000000-0000-4000-8000-00000000b002";
const A = { organizationId: ORG_A, siteId: SITE_A };
const B = { organizationId: ORG_B, siteId: SITE_B };
const result = { startedAt: new Date().toISOString(), sample: basename(SAMPLE), checks: [] };
const check = (name, ok, detail) => {
  result.checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};

async function login(email, password) {
  const res = await fetch(`${GATEWAY}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  return (await res.json()).access_token;
}
async function api(token, method, path, body, query = "") {
  const res = await fetch(`${APP}/api/risk-v0/ledger/${path}${query ? `?${query}` : ""}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const q = (scope, extra = {}) => new URLSearchParams({ ...scope, ...extra }).toString();

async function uploadAndRegister(token, scope, cycleId, bytes, fileName) {
  const up = await api(token, "POST", "uploads", { ...scope, cycleId, fileName });
  if (up.status !== 200) return up;
  const put = await fetch(up.body.upload.url, { method: "PUT", headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, body: bytes });
  if (!put.ok) return { status: put.status, body: { code: "PUT_FAILED" } };
  return api(token, "POST", "sources", { ...scope, cycleId, path: up.body.path, fileName });
}

const t0 = Date.now();
const tokenA = await login("owner-a@local.test", "local-only-a");
const tokenB = await login("owner-b@local.test", "local-only-b");
check("합성 사용자 로그인 2명", tokenA && tokenB);

const ctx = await api(tokenA, "GET", "context");
check("내 조직·사업장만 보인다", ctx.status === 200 && ctx.body.organizations?.length === 1 && ctx.body.organizations[0].id === ORG_A, ctx.body.organizations?.map((o) => o.name));

// ── 1회차 ──
const label = `E2E ${new Date().toISOString().slice(0, 19)}`;
const c1 = await api(tokenA, "POST", "cycles", { ...A, cycleLabel: `${label} 1회차`, assessmentType: "regular" });
const cycle1 = c1.body.cycle?.id;
check("회차 만들기", c1.status === 201 && cycle1, c1.status);

const original = readFileSync(SAMPLE);
copyFileSync(SAMPLE, join(OUT, "original.xlsx"));
const reg = await uploadAndRegister(tokenA, A, cycle1, original, basename(SAMPLE));
check("서명 URL 업로드 → 접수(작업자 inspect)", reg.status === 201, reg.status === 201 ? { sha256: reg.body.sourceFile.sha256.slice(0, 12), bytes: reg.body.sourceFile.size_bytes, engine: reg.body.engine } : reg.body);
const proposal = reg.body.proposals?.find((p) => p.sheet === reg.body.sheetDecisions.find((d) => d.status === "adopted")?.name);
check("채택 시트 제안", Boolean(proposal), reg.body.sheetDecisions);
const binding = proposal.binding;
result.proposal = {
  sheet: proposal.sheet,
  headerRows: binding.headerRows,
  dataStartRow: binding.dataStartRow,
  dataEndRow: binding.dataEndRow,
  columns: binding.columns.map((c) => `${c.col}=${c.target}`),
  rows: { adopted: proposal.rows.adopted.length, excluded: proposal.rows.excluded.length, unresolved: proposal.rows.unresolved.length, outside: proposal.rows.outside.length, aboveHeader: proposal.rows.aboveHeader.length, header: proposal.rows.header.length, lastRow: proposal.rows.lastRow }
};
const accounted = proposal.rows.aboveHeader.length + proposal.rows.header.length + proposal.rows.adopted.length + proposal.rows.excluded.length + proposal.rows.unresolved.length + proposal.rows.outside.length;
check("시트 모든 행이 한 분류에(조용한 누락 0)", accounted === proposal.rows.lastRow, `${accounted}/${proposal.rows.lastRow}`);

const sheetDecisions = reg.body.sheetDecisions.map((d) => (d.status === "adopted" ? d : { name: d.name, status: "excluded", reason: "척도표·보조 시트(위험성평가 표 아님)" }));
const saved = await api(tokenA, "POST", "bindings", {
  ...A,
  sourceFileId: reg.body.sourceFile.id,
  sheet: proposal.sheet,
  headerRows: binding.headerRows,
  dataStartRow: binding.dataStartRow,
  dataEndRow: binding.dataEndRow,
  columns: binding.columns.map((c) => ({ col: c.col, target: c.target })),
  sheetDecisions,
  scale: { scaleKey: "kogas-matrix", name: "가능성(5)×중대성(4) 행렬 → Ⅰ~Ⅵ", formula: null }
});
check("바인딩 확정 → 원장 저장", saved.status === 201, saved.status === 201 ? { saved: saved.body.saved, unresolved: saved.body.rows.unresolved.length } : saved.body);

const list1 = await api(tokenA, "GET", "assessments", null, q(A, { cycleId: cycle1 }));
const rows1 = (list1.body.assessments ?? []).sort((a, b) => a.anchorRow - b.anchorRow);
check("원장 행 수 = 채택 행 수", rows1.length === proposal.rows.adopted.length, `${rows1.length}`);

// 초안 수정(바인딩 칸 제자리 갱신 확인용): 첫 두 행의 척도 칸·담당자
const edits = [
  { row: rows1[0], body: { scale: { likelihood: "3", severity: "2", riskLevel: "Ⅱ" }, fields: { owner: "합성 담당 일" } } },
  { row: rows1[1], body: { scale: { likelihood: "2", severity: "3", riskLevel: "Ⅱ" }, fields: { due: "2026-12-31" } } }
];
for (const edit of edits) {
  const res = await api(tokenA, "PATCH", `assessments/${edit.row.id}`, { ...A, ...edit.body });
  check(`초안 수정 ${edit.row.anchorRow}행`, res.status === 200, res.status === 200 ? undefined : res.body);
}
const addedRow = await api(tokenA, "POST", "assessments", { ...A, cycleId: cycle1, fields: { task: "합성 추가 작업", hazard: "합성: 사람이 원장에 더한 위험요인", owner: "합성 담당 이" }, scale: { likelihood: 1 } });
check("사람이 행 추가", addedRow.status === 201, addedRow.status);

const confirm = await api(tokenA, "POST", "confirm", { ...A, cycleId: cycle1, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
check("확정(위험요인 ID 발급)", confirm.status === 200, confirm.status === 200 ? { issued: confirm.body.issued, retentionUntil: confirm.body.cycle.retention_until } : confirm.body);
const afterConfirm = await api(tokenA, "PATCH", `assessments/${rows1[0].id}`, { ...A, fields: { owner: "확정 뒤 수정" } });
check("확정 뒤 수정 거부(409)", afterConfirm.status === 409, afterConfirm.body.code);

const exp = await api(tokenA, "POST", "exports", { ...A, cycleId: cycle1 });
check("같은 서식 내려받기(작업자 fill)", exp.status === 201, exp.status === 201 ? { idColumn: exp.body.plan.idColumn, counts: exp.body.plan.counts, conflicts: exp.body.plan.conflicts.length, allSame: exp.body.preserved.allSame } : exp.body);
const dl = await fetch(exp.body.download.url);
const exported = Buffer.from(await dl.arrayBuffer());
writeFileSync(join(OUT, "exported.xlsx"), exported);
check("내려받기 서명 URL", dl.ok && exported.length > 0, { bytes: exported.length, disposition: dl.headers.get("content-disposition") ? "있음" : "없음" });
result.export = { plan: exp.body.plan, preserved: exp.body.preserved, warnings: exp.body.warnings, intendedCells: exp.body.intendedCells, changedCells: exp.body.changedCells.length };

// ── 보존 비교 ──
const cmp = compareXlsx(join(OUT, "original.xlsx"), join(OUT, "exported.xlsx"), exp.body.intendedCells);
writeFileSync(join(OUT, "compare.json"), JSON.stringify(cmp, null, 1));
const main = cmp.sheets.find((s) => s.name === proposal.sheet);
const insertedAt = exp.body.preserved.insertedRows?.at ?? null;
result.compare = {
  parts: cmp.parts,
  definedNamesSame: cmp.definedNames.same,
  definedNames: cmp.definedNames,
  sheets: cmp.sheets.map((s) => ({ name: s.name, cellsCompared: s.cellsCompared, valueChanged: s.valueChanged.length, unexpectedValueChanged: s.unexpectedValueChanged, styleChanged: s.styleChanged.length, mergesSame: s.mergesSame, merges: s.mergesBefore, colsChanged: s.colsChanged, rowHeightsChanged: s.rowHeightsChanged.length, printSame: s.printSame }))
};
check("병합 보존(모든 시트)", cmp.sheets.every((s) => s.mergesSame), cmp.sheets.map((s) => `${s.name}:${s.mergesBefore}→${s.mergesAfter}`));
check("열 너비·숨김 보존", cmp.sheets.every((s) => s.colsChanged.length === 0), cmp.sheets.map((s) => s.colsChanged));
check("인쇄 설정 보존(기본값 정규화 뒤)", cmp.sheets.every((s) => s.printSame));
check("다른 시트는 값·서식 그대로", cmp.sheets.filter((s) => s.name !== proposal.sheet).every((s) => s.valueChanged.length === 0 && s.styleChanged.length === 0));
// 행을 넣었으면 그 아래 칸은 주소가 밀린다 — 넣은 행 위쪽만 「의도한 칸만 바뀜」으로 판정하고, 넣은 행 수는 따로 보고한다
const above = (addr) => insertedAt === null || Number(/\d+$/.exec(addr)[0]) < insertedAt;
const unexpected = main.unexpectedValueChanged.filter(above);
check("바인딩 칸·ID 열만 값이 바뀜(넣은 행 위)", unexpected.length === 0, { changed: main.valueChanged.filter(above).length, unexpected });
const idCol = exp.body.plan.idColumn;
const styleUnexpected = main.styleChanged.filter(above).filter((a) => !a.startsWith(idCol) || /\d+$/.exec(a) === null);
check("칸 서식(글꼴·채우기·테두리·표시형식·맞춤)은 ID 열 밖에서 그대로(넣은 행 위)", styleUnexpected.length === 0, styleUnexpected.slice(0, 10));
check("인쇄영역 이름정의", cmp.definedNames.same, cmp.definedNames.same ? undefined : { before: cmp.definedNames.before, after: cmp.definedNames.after });
check("잃은 zip 부품", cmp.parts.lost.length === 0, cmp.parts.lost);

// ── 2회차: 내려받은 파일 재업로드 → ID 매칭 ──
const c2 = await api(tokenA, "POST", "cycles", { ...A, cycleLabel: `${label} 2회차`, assessmentType: "regular", previousCycleId: cycle1 });
const cycle2 = c2.body.cycle?.id;
const reg2 = await uploadAndRegister(tokenA, A, cycle2, exported, `재업로드_${basename(SAMPLE)}`);
const p2 = reg2.body.proposals?.find((p) => p.sheet === proposal.sheet);
check("재업로드 접수·ID 열 자동 인식", reg2.status === 201 && p2?.binding.idColumn === idCol, { idColumn: p2?.binding.idColumn, reusedPreviousBinding: reg2.body.reusedPreviousBinding });
const saved2 = await api(tokenA, "POST", "bindings", {
  ...A,
  sourceFileId: reg2.body.sourceFile.id,
  sheet: p2.sheet,
  headerRows: p2.binding.headerRows,
  dataStartRow: p2.binding.dataStartRow,
  dataEndRow: p2.binding.dataEndRow,
  columns: p2.binding.columns.map((c) => ({ col: c.col, target: c.target })),
  sheetDecisions: reg2.body.sheetDecisions.map((d) => (d.name === p2.sheet ? { name: d.name, status: "adopted" } : { name: d.name, status: "excluded", reason: "척도표·보조 시트" }))
});
const m = saved2.body.idMatch ?? {};
const previousCount = rows1.length + 1;
result.idMatch = { previousHazards: previousCount, rows: m.rows?.length, withId: m.withId, matched: m.matched, unknownId: m.unknownId, noId: m.noId, duplicateId: m.duplicateId };
check("재업로드 ID 매칭률(ID 실린 행 중) 100%", saved2.status === 201 && m.withId > 0 && m.matched === m.withId, result.idMatch);
check("1회차 위험요인 전부 다시 찾음", m.matched === previousCount, `${m.matched}/${previousCount}`);

// ── 교차 조직 ──
const cB = await api(tokenB, "POST", "cycles", { ...B, cycleLabel: `${label} B`, assessmentType: "regular" });
const cycleB = cB.body.cycle?.id;
const iso = [
  ["B 가 A 조직 회차 목록", await api(tokenB, "GET", "cycles", null, q(A)), 403],
  ["B 가 A 조직 내려받기", await api(tokenB, "POST", "exports", { ...A, cycleId: cycle1 }), 403],
  ["B 가 A 조직 원장 행 조회", await api(tokenB, "GET", "assessments", null, q(A, { cycleId: cycle1 })), 403],
  ["A 가 자기 조직 + B 사업장", await api(tokenA, "GET", "cycles", null, q({ organizationId: ORG_A, siteId: SITE_B })), 403],
  ["A 가 자기 범위 + B 회차 id 조회", await api(tokenA, "GET", "assessments", null, q(A, { cycleId: cycleB })), 404],
  ["A 가 자기 범위 + B 회차 id 업로드", await api(tokenA, "POST", "uploads", { ...A, cycleId: cycleB, fileName: "x.xlsx" }), 404],
  ["A 가 B 의 범위로 위장(B 조직 id)", await api(tokenA, "POST", "cycles", { ...B, cycleLabel: "위장", assessmentType: "regular" }), 403],
  ["토큰 없음", await api(null, "GET", "context"), 401]
];
for (const [name, res, want] of iso) check(`격리: ${name} → ${want}`, res.status === want, `${res.status} ${res.body.code ?? ""}`);
result.isolation = iso.map(([name, res, want]) => ({ name, want, got: res.status, code: res.body.code ?? null }));

// DB 겹: PostgREST 에 사용자 토큰(authenticated)으로 직접 — RLS 가 다른 조직 행을 숨기는가
const rest = (token, table, filter) => fetch(`${GATEWAY}/rest/v1/${table}?select=id&${filter}`, { headers: { apikey: ANON, authorization: `Bearer ${token}` } }).then((r) => r.json());
const bSeesA = await rest(tokenB, "ra_cycles", `id=eq.${cycle1}`);
const aSeesA = await rest(tokenA, "ra_cycles", `id=eq.${cycle1}`);
const bSeesBindings = await rest(tokenB, "ra_source_bindings", `cycle_id=eq.${cycle1}`);
check("DB RLS: B 토큰으로 A 회차 0행, A 토큰으로 1행", Array.isArray(bSeesA) && bSeesA.length === 0 && aSeesA.length === 1, { b: bSeesA.length, a: aSeesA.length });
check("DB RLS: B 토큰으로 A 바인딩 0행", Array.isArray(bSeesBindings) && bSeesBindings.length === 0, bSeesBindings.length);

result.finishedAt = new Date().toISOString();
result.seconds = Math.round((Date.now() - t0) / 1000);
result.pass = result.checks.filter((c) => c.ok).length;
result.fail = result.checks.filter((c) => !c.ok).length;
writeFileSync(join(OUT, "result.json"), JSON.stringify(result, null, 1));
console.log(`E2E_RESULT pass=${result.pass} fail=${result.fail} seconds=${result.seconds} out=${OUT}`);
