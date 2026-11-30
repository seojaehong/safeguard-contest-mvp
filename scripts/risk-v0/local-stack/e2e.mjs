#!/usr/bin/env node
// 경로 A 로컬 E2E(API) — 로컬 스택(게이트웨이·PostgREST·Postgres) + 로컬 작업자 + next dev 에 대고 끝까지 돈다.
//   로그인(합성 사용자) → 회차 → 서명 URL 업로드 → 접수(작업자 inspect·extract) → 바인딩 확정 저장 → 초안 수정·행 추가 →
//   확정(ID 발급) → 같은 서식 내려받기(ID) → 원본과 비교(zip 부품·칸) → 다음 회차에 그 파일 재업로드 → ID 매칭률
//   + 교차 조직 403/404 + DB 겹(PostgREST RLS) 확인.
// 운영과 무관(로컬 주소만). 표본 파일은 경로로만 읽고 저장소에 넣지 않는다. 결과·내려받은 파일은 --out(gitignore) 에.
// 사용: node scripts/risk-v0/local-stack/e2e.mjs --sample <xlsx> --out artifacts/risk-ledger-local/e2e-<시각>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { colRange, compareXlsx } from "./compare-xlsx.mjs";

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

// ── 6단계: 품질 점검 → 기록 칸·허용 여부·조치·참여·공유·결정 → 확정(사유) ──
const qBefore = await api(tokenA, "GET", "quality", null, q(A, { cycleId: cycle1 }));
const rulesBefore = new Set((qBefore.body.findings ?? []).map((f) => f.ruleId));
check("품질 점검(새 회차) — 실시 시기·담당자·참여·공유 누락을 낸다", qBefore.status === 200 && ["RQ-C01", "RQ-C02", "RQ-P01", "RQ-S01", "RQ-S02"].every((id) => rulesBefore.has(id)), qBefore.body.summary);
const patchCycle = await api(tokenA, "PATCH", `cycles/${cycle1}`, { ...A, conductedFrom: "2026-11-01", conductedTo: "2026-11-20", personInCharge: "합성 담당자" });
check("회차 기록 칸(실시 시기·담당자)", patchCycle.status === 200, patchCycle.body.code);
const unacc = await api(tokenA, "PATCH", `assessments/${rows1[0].id}`, { ...A, acceptable: "unacceptable" });
check("허용 여부(사람이 정함)", unacc.status === 200 && unacc.body.assessment?.acceptable === "unacceptable", unacc.body.code);
const act = await api(tokenA, "POST", "actions", { ...A, assessmentId: rows1[0].id, measure: "합성: 보안경 지급", controlStage: "ppe", owner: "합성 담당 일", dueOn: "2026-11-01" });
check("조치 추가(대책 단계 = 보호구)", act.status === 201, act.body.code);
const actionId = act.body.action?.id;
const stages = ["hazard_identification", "risk_determination", "control_planning", "post_control_check"];
const parts = [];
for (const [i, stage] of stages.entries()) {
  parts.push(await api(tokenA, "POST", "participation", { ...A, cycleId: cycle1, stage, method: i === 0 ? "site_walkthrough" : "interview", heldAt: `2026-11-0${i + 2}`, participantCount: 3, participantRoles: "지게차 운전 2·정비 1", workerRepRequested: false }));
}
check("참여 기록 4단계", parts.every((r) => r.status === 201), parts.map((r) => r.status));
const named = await api(tokenA, "POST", "participation", { ...A, cycleId: cycle1, stage: "hazard_identification", method: "survey", heldAt: "2026-11-02", participantCount: 1, participantNames: ["합성 홍길동"] });
check("실명 키 거절(400 NAMES_NOT_ACCEPTED)", named.status === 400 && named.body.code === "NAMES_NOT_ACCEPTED", named.body.code);
const shares = [
  await api(tokenA, "POST", "sharing", { ...A, cycleId: cycle1, timing: "before", method: "posting", sharedAt: "2026-10-30", audience: "생산팀", audienceCount: 12 }),
  await api(tokenA, "POST", "sharing", { ...A, cycleId: cycle1, timing: "after", method: "periodic_meeting", sharedAt: "2026-11-21T08:30:00+09:00", audience: "생산팀·정비팀", forNewOrChangedWorkers: true, evidenceRefs: ["합성 회의록"] })
];
check("공유 기록 실시 전·후", shares.every((r) => r.status === 201), shares.map((r) => `${r.status} ${r.body.code ?? ""}`));
const dec = await api(tokenA, "POST", "decisions", { ...A, cycleId: cycle1, assessmentId: rows1[0].id, meetingKind: "final", meetingOn: "2026-11-20", status: "modified", decision: "합성: 공학적 대책 검토", confirmedByName: "합성 확인자", basis: "합성 회의록 2쪽" });
check("회의 결정(누가·언제·사유)", dec.status === 201 && dec.body.decision?.created_by && dec.body.decision?.decided_at, dec.body.code);
const qAfter = await api(tokenA, "GET", "quality", null, q(A, { cycleId: cycle1 }));
const rulesAfter = new Set((qAfter.body.findings ?? []).map((f) => f.ruleId));
check("품질 점검(입력 뒤) — 기록 칸·참여·공유 규칙 해소, 보호구뿐(RQ-R06)·기한 경과(RQ-R08) 경고", ["RQ-C01", "RQ-C02", "RQ-P01", "RQ-P02", "RQ-P03", "RQ-S01", "RQ-S02"].every((id) => !rulesAfter.has(id)) && rulesAfter.has("RQ-R06") && rulesAfter.has("RQ-R08"), qAfter.body.summary);
result.quality = { before: qBefore.body.summary, after: qAfter.body.summary, rulesAfter: [...rulesAfter].sort() };

const noReason = await api(tokenA, "POST", "confirm", { ...A, cycleId: cycle1, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
check("확정: 필수 누락이 있으면 사유 없이 422(정책 reason)", qAfter.body.summary?.required > 0 ? noReason.status === 422 && noReason.body.code === "QUALITY_REASON_REQUIRED" : noReason.status === 200, { status: noReason.status, code: noReason.body.code, required: qAfter.body.summary?.required });
const confirm = noReason.status === 200 ? noReason : await api(tokenA, "POST", "confirm", { ...A, cycleId: cycle1, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 위험성 수준 칸이 비어 있는 행은 다음 회차에 보완" });
check("확정(위험요인 ID 발급)", confirm.status === 200, confirm.status === 200 ? { issued: confirm.body.issued, retentionUntil: confirm.body.cycle.retention_until, quality: confirm.body.quality } : confirm.body);
const stored = await api(tokenA, "GET", "assessments", null, q(A, { cycleId: cycle1 }));
check("확정 기록에 점검 결과·사유가 남음(015)", stored.body.cycle?.confirm_quality?.summary && (qAfter.body.summary?.required === 0 || Boolean(stored.body.cycle?.confirm_reason)), { reason: stored.body.cycle?.confirm_reason ?? null, summary: stored.body.cycle?.confirm_quality?.summary });
const afterConfirm = await api(tokenA, "PATCH", `assessments/${rows1[0].id}`, { ...A, fields: { owner: "확정 뒤 수정" } });
check("확정 뒤 수정 거부(409)", afterConfirm.status === 409, afterConfirm.body.code);
const decAfter = await api(tokenA, "POST", "decisions", { ...A, cycleId: cycle1, status: "adopted", confirmedByName: "x", basis: "x" });
check("확정 뒤 결정 추가 거부(409)", decAfter.status === 409, decAfter.body.code);
const shareAfter = await api(tokenA, "POST", "sharing", { ...A, cycleId: cycle1, timing: "after", method: "electronic", sharedAt: "2026-11-24", audience: "전 직원" });
check("확정 뒤 공유 기록은 추가(append)", shareAfter.status === 201, shareAfter.body.code);
// 조치 상태(확정 회차): 이력으로만, 허용 전이만
const ev = [
  await api(tokenA, "POST", "action-events", { ...A, actionId, toStatus: "in_progress" }),
  await api(tokenA, "POST", "action-events", { ...A, actionId, toStatus: "evidence_submitted", evidenceRefs: ["합성 지급 대장"] }),
  await api(tokenA, "POST", "action-events", { ...A, actionId, toStatus: "effect_verified", checkedBy: "합성 확인자", checkedOn: "2026-11-23" })
];
check("확정 회차 조치 상태 예정→진행→증빙 제출→효과 확인(DB 트리거가 현재 칸 갱신)", ev.every((r) => r.status === 201) && ev[2].body.action?.status === "effect_verified", ev.map((r) => `${r.status} ${r.body.code ?? ""}`));
const badMove = await api(tokenA, "POST", "action-events", { ...A, actionId, toStatus: "planned" });
check("허용 밖 전이 422", badMove.status === 422 && badMove.body.code === "BAD_TRANSITION", badMove.body.code);
const actions = await api(tokenA, "GET", "actions", null, q(A, { cycleId: cycle1 }));
check("조치 이력 3줄", actions.body.actions?.[0]?.events?.length === 3, actions.body.actions?.[0]?.events?.map((e) => `${e.from_status}>${e.to_status}`));
// 보류(015 on_hold): 확정 회차에 새 조치 → 예정→보류 → (보류→증빙 제출 422) → 보류→진행
const holdAct = await api(tokenA, "POST", "actions", { ...A, assessmentId: rows1[1].id, measure: "합성: 국소배기 설치(예산 대기)", controlStage: "engineering", owner: "합성 설비팀", dueOn: "2026-11-10" });
const holdId = holdAct.body.action?.id;
const held = await api(tokenA, "POST", "action-events", { ...A, actionId: holdId, toStatus: "on_hold", note: "합성: 예산 대기" });
const holdList = await api(tokenA, "GET", "actions", null, q(A, { cycleId: cycle1 }));
const heldItem = (holdList.body.actions ?? []).find((a) => a.id === holdId);
check("보류: 예정→보류(DB check 6상태·트리거 갱신), 보류 중 다음 = 예정·진행", holdAct.status === 201 && held.status === 201 && heldItem?.status === "on_hold" && JSON.stringify(heldItem?.allowedNext) === JSON.stringify(["planned", "in_progress"]), { add: holdAct.status, held: `${held.status} ${held.body.code ?? ""}`, status: heldItem?.status, next: heldItem?.allowedNext });
const holdBad = await api(tokenA, "POST", "action-events", { ...A, actionId: holdId, toStatus: "evidence_submitted", evidenceRefs: ["합성"] });
const holdBack = await api(tokenA, "POST", "action-events", { ...A, actionId: holdId, toStatus: "in_progress" });
check("보류: 보류→증빙 제출 422 · 보류→진행 201", holdBad.status === 422 && holdBack.status === 201 && holdBack.body.action?.status === "in_progress", { bad: `${holdBad.status} ${holdBad.body.code ?? ""}`, back: holdBack.status });

// ── 확정 화면 입력칸만으로 사유 없이 확정(화면이 부르는 경로 그대로) ──
const c3 = await api(tokenA, "POST", "cycles", { ...A, cycleLabel: `${label} 입력칸`, assessmentType: "ad_hoc" });
const cycle3 = c3.body.cycle?.id;
const r3a = await api(tokenA, "POST", "assessments", { ...A, cycleId: cycle3, fields: { task: "합성 작업", hazard: "합성: 지게차 후진 충돌", controlMeasure: "합성: 후방 경보기", owner: "합성 물류팀", due: "2026-12-31" }, scale: { riskLevel: "Ⅲ" } });
const r3b = await api(tokenA, "POST", "assessments", { ...A, cycleId: cycle3, fields: { task: "합성 작업", hazard: "합성: 통로 적재물" }, scale: { riskLevel: "Ⅰ" } });
const q3a = await api(tokenA, "GET", "quality", null, q(A, { cycleId: cycle3 }));
const req3a = [...new Set((q3a.body.findings ?? []).filter((f) => f.level === "required").map((f) => f.ruleId))].sort();
check("입력칸 회차: 남은 필수 = 실시 시기·담당자·참여·허용 미정 행 대책 없음", JSON.stringify(req3a) === JSON.stringify(["RQ-C01", "RQ-C02", "RQ-P01", "RQ-R02"]), req3a);
const fill3 = [
  await api(tokenA, "PATCH", `cycles/${cycle3}`, { ...A, conductedFrom: "2026-11-03", conductedTo: "2026-11-20", personInCharge: "안전관리자" }),
  await api(tokenA, "PATCH", `assessments/${r3a.body.assessmentId}`, { ...A, acceptable: "unacceptable" }),
  await api(tokenA, "PATCH", `assessments/${r3b.body.assessmentId}`, { ...A, acceptable: "acceptable" }),
  await api(tokenA, "POST", "decisions", { ...A, cycleId: cycle3, assessmentId: r3b.body.assessmentId, meetingKind: "final", meetingOn: "2026-11-20", status: "adopted", decision: "합성: 현 상태 유지", confirmedByName: "합성 확인자", basis: "합성 회의록 1쪽" }),
  await api(tokenA, "POST", "participation", { ...A, cycleId: cycle3, stage: "risk_determination", method: "site_walkthrough", heldAt: "2026-11-05", participantCount: 4, participantRoles: "지게차 운전원" })
];
const q3b = await api(tokenA, "GET", "quality", null, q(A, { cycleId: cycle3 }));
const confirm3 = await api(tokenA, "POST", "confirm", { ...A, cycleId: cycle3, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
const stored3 = await api(tokenA, "GET", "assessments", null, q(A, { cycleId: cycle3 }));
check(
  "입력칸만 채우면 필수 0 → 사유 없이 확정(confirm_reason 비어 있음)",
  fill3.every((r) => r.status === 200 || r.status === 201) && q3b.body.summary?.required === 0 && confirm3.status === 200 && confirm3.body.quality?.reasonRecorded === false && stored3.body.cycle?.confirm_reason === null,
  { fills: fill3.map((r) => r.status), required: q3b.body.summary?.required, confirm: `${confirm3.status} ${confirm3.body.code ?? ""}`, policy: confirm3.body.quality?.policy, reason: stored3.body.cycle?.confirm_reason ?? null }
);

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
// ID 열은 hiddenColumns 로 숨긴 의도한 변경 — 그 열만 빼고 보존을 본다. 숨김은 내려받은 파일의 시트 XML 에서 직접 읽는다
const idColNumber = colRange(exp.body.plan.idColumn);
check("열 너비·숨김 보존(ID 열 밖)", cmp.sheets.every((s) => s.colsChanged.filter((c) => !(s.name === proposal.sheet && c === idColNumber)).length === 0), cmp.sheets.map((s) => s.colsChanged));
const idColXml = main.cols.after[idColNumber] ?? "";
check(`ID 열(${exp.body.plan.idColumn}) 숨김 — 내려받은 시트 XML <col hidden>`, idColXml.endsWith("|hidden"), { col: exp.body.plan.idColumn, xml: idColXml, requested: exp.body.hiddenColumns, applied: exp.body.preserved.hiddenColumns });
check("보존 보고 package.restored 가 실림(k-labor 1d26d37)", Array.isArray(exp.body.preserved.package?.restored), exp.body.preserved.package);
check("인쇄 설정 보존(기본값 정규화 뒤)", cmp.sheets.every((s) => s.printSame));
check("다른 시트는 값·서식 그대로", cmp.sheets.filter((s) => s.name !== proposal.sheet).every((s) => s.valueChanged.length === 0 && s.styleChanged.length === 0));
// 행을 넣었으면 그 아래 칸은 주소가 밀린다 — 넣은 행 위쪽만 「의도한 칸만 바뀜」으로 판정하고, 넣은 행 수는 따로 보고한다
const above = (addr) => insertedAt === null || Number(/\d+$/.exec(addr)[0]) < insertedAt;
const unexpected = main.unexpectedValueChanged.filter(above);
check("바인딩 칸·ID 열만 값이 바뀜(넣은 행 위)", unexpected.length === 0, { changed: main.valueChanged.filter(above).length, unexpected });
const idCol = exp.body.plan.idColumn;
const styleUnexpected = main.styleChanged.filter(above).filter((a) => !a.startsWith(idCol) || /\d+$/.exec(a) === null);
check("칸 서식(글꼴·채우기·테두리·표시형식·맞춤)은 ID 열 밖에서 그대로(넣은 행 위)", styleUnexpected.length === 0, styleUnexpected.slice(0, 10));
// 행을 넣으면 인쇄영역 끝 행이 넣은 수만큼 늘어나는 것이 맞다 — 원본 인쇄영역 끝 행을 그만큼 민 값과 글자 그대로($ 포함) 비교한다
const insertedCount = exp.body.preserved.insertedRows?.count ?? 0;
const shiftPrintArea = (n) => (insertedCount > 0 && n.startsWith("_xlnm.Print_Area|") ? n.replace(/(\d+)$/, (m) => String(Number(m) + insertedCount)) : n);
const namesExpected = cmp.definedNames.before.map(shiftPrintArea);
const namesAfter = cmp.definedNames.after;
const namesOk = namesExpected.length === namesAfter.length && namesExpected.every((n, i) => n === namesAfter[i]);
check("인쇄영역 이름정의(넣은 행만큼 끝 행 연장)", namesOk, { insertedRows: insertedCount, before: cmp.definedNames.before, after: cmp.definedNames.after });
check("잃은 zip 부품", cmp.parts.lost.length === 0, cmp.parts.lost);

// ── 2회차(수시): 이월 → 내려받은(ID 열 숨긴) 파일 재업로드 → ID 매칭·이월 행 병합 ──
const c2 = await api(tokenA, "POST", "cycles", { ...A, cycleLabel: `${label} 2회차`, assessmentType: "ad_hoc", previousCycleId: cycle1 });
const cycle2 = c2.body.cycle?.id;
const carry = await api(tokenA, "POST", "carryover", { ...A, cycleId: cycle2 });
check("이월(전 확정 회차 → 수시 회차, 위험요인 id 유지)", carry.status === 201 && carry.body.carried === rows1.length + 1, carry.body);
const carriedList = await api(tokenA, "GET", "assessments", null, q(A, { cycleId: cycle2 }));
check("이월 행마다 출처 기록(015 carried_from)", (carriedList.body.assessments ?? []).length === rows1.length + 1 && carriedList.body.assessments.every((r) => r.carriedFrom && r.hazardId), (carriedList.body.assessments ?? []).length);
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
const list2 = await api(tokenA, "GET", "assessments", null, q(A, { cycleId: cycle2 }));
const anchoredPlusAdded = (list2.body.assessments ?? []).filter((r) => r.anchorRow !== null).length;
check("재업로드가 이월 행에 병합(새 행 없음, 앵커 붙음)", saved2.body.mergedIntoCarried > 0 && (list2.body.assessments ?? []).length === previousCount, { merged: saved2.body.mergedIntoCarried, rows: (list2.body.assessments ?? []).length, anchored: anchoredPlusAdded });
// DB 겹: 조치 이력 이전 상태가 틀리면 트리거가 거부(RA005) — 사용자 토큰으로 PostgREST 에 직접
const restInsert = await fetch(`${GATEWAY}/rest/v1/ra_action_events`, {
  method: "POST",
  headers: { apikey: ANON, authorization: `Bearer ${tokenA}`, "content-type": "application/json" },
  body: JSON.stringify({ organization_id: ORG_A, site_id: SITE_A, cycle_id: cycle1, action_id: actionId, from_status: "planned", to_status: "in_progress" })
});
const restBody = await restInsert.json().catch(() => ({}));
check("DB: 이전 상태가 틀린 조치 이력은 트리거가 거부(RA005)", !restInsert.ok && restBody.code === "RA005", { status: restInsert.status, code: restBody.code });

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
