"use client";

import { useEffect, useState } from "react";

import { LEDGER_FIELDS, SCALE_AXES, type TargetKey } from "@/lib/risk-v0/sheet-binding";
import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";

import styles from "./RiskLedgerWorkspace.module.css";

// 위험성평가 원장 수직 조각 화면. 파일은 브라우저가 서명 URL 로 저장소에 바로 올리고, 서버는 파일을 열지 않는다
// (읽기·채우기는 변환 작업자). 열 바인딩 후보는 머리글 사전에서 나오고 사람이 확정한다. 이 화면은 AI 를 부르지 않는다.

const FIELD_LABEL: Record<(typeof LEDGER_FIELDS)[number], string> = {
  location: "장소",
  process: "공정",
  task: "작업",
  equipment: "설비·기구",
  hazardCategory: "위험 분류",
  cause: "원인",
  accidentType: "재해 형태",
  hazard: "유해·위험요인",
  identificationMethod: "파악 방법",
  currentControls: "현재 안전조치",
  legalRequirement: "관련 법령",
  controlMeasure: "감소대책",
  interimMeasure: "임시 조치",
  owner: "담당자",
  due: "완료 예정일",
  completedDate: "완료일",
  verificationChecker: "확인자",
  verificationDate: "확인일"
};
const SCALE_LABEL: Record<(typeof SCALE_AXES)[number], string> = {
  likelihood: "가능성(빈도)",
  severity: "중대성(강도)",
  riskLevel: "위험성",
  residualRiskLevel: "개선 후 위험성"
};
const TARGET_OPTIONS: { value: TargetKey; label: string }[] = [
  { value: "unbound", label: "묶지 않음(원값 보존)" },
  ...LEDGER_FIELDS.map((f) => ({ value: `field:${f}` as TargetKey, label: FIELD_LABEL[f] })),
  ...SCALE_AXES.map((a) => ({ value: `scale:${a}` as TargetKey, label: `척도 · ${SCALE_LABEL[a]}` })),
  { value: "clear", label: "옮기지 않음(서명 등)" },
  { value: "hazard_id", label: "위험요인 ID 열" }
];

type Site = { id: string; name: string };
type Org = { id: string; name: string; sites: Site[] };
type Cycle = { id: string; cycle_label: string; status: string; assessment_type: string };
type Column = { col: string; header: string; target: TargetKey };
type RowRef = { row: number; reason: string };
type Proposal = {
  sheet: string;
  dims: string;
  printArea: string | null;
  merges: number;
  binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: Column[]; idColumn: string | null; score: number };
  rows: { aboveHeader: number[]; header: number[]; adopted: number[]; excluded: RowRef[]; unresolved: RowRef[]; outside: RowRef[]; lastRow: number };
  samples: Record<string, unknown[]>;
  warnings: string[];
};
type SheetDecision = { name: string; status: "adopted" | "excluded" | "unknown"; reason?: string };
type Registered = { sourceFile: { id: string; file_name: string; sha256: string }; sheetDecisions: SheetDecision[]; proposals: Proposal[]; reusedPreviousBinding: boolean };
type Assessment = { id: string; hazardId: string | null; anchorRow: number | null; fields: Record<string, string>; scale: Record<string, unknown> };

let authClient: ReturnType<typeof createSafeClawBrowserSupabaseClient> | null = null;
async function readAccessToken(): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  try {
    if (!authClient) authClient = createSafeClawBrowserSupabaseClient(url, anonKey);
    const { data } = await authClient.auth.getSession();
    return data.session?.access_token || null;
  } catch {
    return null;
  }
}

class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
async function call<T>(method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
  const token = await readAccessToken();
  if (!token) throw new ApiError(401, "LOGIN_REQUIRED", "로그인이 필요합니다.");
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  const res = await fetch(`/api/risk-v0/ledger/${path}${qs}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  const json = (await res.json().catch(() => ({}))) as { code?: string; message?: string } & T;
  if (!res.ok) throw new ApiError(res.status, json.code ?? "ERROR", json.message ?? `요청이 실패했습니다(${res.status}).`);
  return json;
}

const cellText = (value: unknown) => (value === null || value === undefined ? "" : String(value)).slice(0, 40);

export function RiskLedgerWorkspace() {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [scope, setScope] = useState<{ organizationId: string; siteId: string } | null>(null);
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [cycleId, setCycleId] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [registered, setRegistered] = useState<Registered | null>(null);
  const [decisions, setDecisions] = useState<SheetDecision[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [headerRowsText, setHeaderRowsText] = useState("");
  const [dataStart, setDataStart] = useState(0);
  const [dataEnd, setDataEnd] = useState(0);
  const [columns, setColumns] = useState<Column[]>([]);
  const [scaleMode, setScaleMode] = useState<"unregistered" | "register">("unregistered");
  const [scaleName, setScaleName] = useState("");
  const [saveResult, setSaveResult] = useState<string>("");
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [confirmName, setConfirmName] = useState("");
  const [completedOn, setCompletedOn] = useState("");
  const [download, setDownload] = useState<{ url: string; summary: string } | null>(null);

  const cycle = cycles.find((c) => c.id === cycleId) ?? null;

  async function run<T>(label: string, task: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    setMessage(null);
    try {
      return await task();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "알 수 없는 오류가 났습니다." });
      return undefined;
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    void run("context", async () => {
      const data = await call<{ organizations: Org[] }>("GET", "context");
      setOrgs(data.organizations);
      const org = data.organizations.find((o) => o.sites.length > 0);
      if (org) setScope({ organizationId: org.id, siteId: org.sites[0].id });
    });
  }, []);

  useEffect(() => {
    if (!scope) return;
    void run("cycles", async () => setCycles((await call<{ cycles: Cycle[] }>("GET", "cycles", undefined, scope)).cycles));
  }, [scope]);

  async function refreshAssessments(id = cycleId) {
    if (!scope || !id) return;
    const data = await call<{ assessments: Assessment[] }>("GET", "assessments", undefined, { ...scope, cycleId: id });
    setAssessments([...data.assessments].sort((a, b) => (a.anchorRow ?? 1e9) - (b.anchorRow ?? 1e9)));
  }

  function chooseCycle(id: string) {
    setCycleId(id);
    setRegistered(null);
    setProposal(null);
    setSaveResult("");
    setDownload(null);
    void run("assessments", () => refreshAssessments(id));
  }

  function applyProposal(next: Proposal) {
    setProposal(next);
    setHeaderRowsText(next.binding.headerRows.join(","));
    setDataStart(next.binding.dataStartRow);
    setDataEnd(next.binding.dataEndRow);
    setColumns(next.binding.columns);
  }

  async function createCycle() {
    if (!scope || !newLabel.trim()) return;
    await run("create", async () => {
      const previous = cycles.find((c) => c.status === "confirmed");
      const data = await call<{ cycle: Cycle }>("POST", "cycles", { ...scope, cycleLabel: newLabel.trim(), assessmentType: "regular", previousCycleId: previous?.id ?? null });
      setCycles([data.cycle, ...cycles]);
      setNewLabel("");
      chooseCycle(data.cycle.id);
    });
  }

  async function upload(file: File | undefined) {
    if (!file || !scope || !cycleId) return;
    await run("upload", async () => {
      if (!/\.xlsx$/iu.test(file.name)) throw new ApiError(415, "XLSX_ONLY", "xlsx 파일만 올릴 수 있습니다.");
      const signed = await call<{ path: string; upload: { url: string } }>("POST", "uploads", { ...scope, cycleId, fileName: file.name });
      const put = await fetch(signed.upload.url, { method: "PUT", headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, body: file });
      if (!put.ok) throw new ApiError(put.status, "PUT_FAILED", "파일을 저장소에 올리지 못했습니다.");
      const data = await call<Registered>("POST", "sources", { ...scope, cycleId, path: signed.path, fileName: file.name });
      setRegistered(data);
      setDecisions(data.sheetDecisions);
      const adopted = data.sheetDecisions.find((d) => d.status === "adopted");
      const first = data.proposals.find((p) => p.sheet === adopted?.name) ?? data.proposals[0];
      if (first) applyProposal(first);
      setMessage({ tone: "ok", text: `「${file.name}」을 받았습니다. 시트·영역·열을 확인해 주십시오.${data.reusedPreviousBinding ? " 이전 회차 바인딩을 불러왔습니다." : ""}` });
    });
  }

  function setDecision(name: string, patch: Partial<SheetDecision>) {
    setDecisions((all) => all.map((d) => (d.name === name ? { ...d, ...patch } : patch.status === "adopted" && d.status === "adopted" ? { ...d, status: "unknown" } : d)));
    if (patch.status === "adopted" && registered) {
      const next = registered.proposals.find((p) => p.sheet === name);
      if (next) applyProposal(next);
    }
  }

  async function repropose() {
    if (!scope || !registered || !proposal) return;
    const headerRows = headerRowsText.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    await run("preview", async () => {
      const data = await call<{ proposal: Proposal }>("POST", "preview", { ...scope, sourceFileId: registered.sourceFile.id, sheet: proposal.sheet, headerRows });
      applyProposal(data.proposal);
    });
  }

  async function saveBinding() {
    if (!scope || !registered || !proposal) return;
    await run("save", async () => {
      const undecided = decisions.filter((d) => d.status === "unknown");
      if (undecided.length) throw new ApiError(400, "UNDECIDED", `시트 분류를 정해 주십시오: ${undecided.map((d) => d.name).join(", ")}`);
      const data = await call<{ saved: number; idMatch: { withId: number; matched: number; unknownId: number; noId: number; duplicateId: number } }>("POST", "bindings", {
        ...scope,
        sourceFileId: registered.sourceFile.id,
        sheet: proposal.sheet,
        headerRows: headerRowsText.split(",").map((s) => Number(s.trim())).filter((n) => n > 0),
        dataStartRow: dataStart,
        dataEndRow: dataEnd,
        columns: columns.map((c) => ({ col: c.col, target: c.target })),
        sheetDecisions: decisions,
        scale: scaleMode === "register" && scaleName.trim() ? { scaleKey: `custom-${Date.now()}`, name: scaleName.trim(), formula: null } : null
      });
      const m = data.idMatch;
      setSaveResult(`원장에 ${data.saved}행을 저장했습니다. 파일에 실린 ID ${m.withId}개 중 ${m.matched}개가 기존 위험요인과 맞았습니다(모르는 ID ${m.unknownId} · ID 없음 ${m.noId} · 중복 ${m.duplicateId}).`);
      await refreshAssessments();
    });
  }

  async function confirmCycle() {
    if (!scope || !cycleId) return;
    await run("confirm", async () => {
      const data = await call<{ cycle: Cycle; issued: number }>("POST", "confirm", { ...scope, cycleId, measuresCompletedOn: completedOn, confirmedByName: confirmName });
      setCycles((all) => all.map((c) => (c.id === cycleId ? { ...c, status: data.cycle.status } : c)));
      setMessage({ tone: "ok", text: `회차를 확정했습니다. 위험요인 ID ${data.issued}개를 새로 발급했습니다.` });
      await refreshAssessments();
    });
  }

  async function exportWorkbook() {
    if (!scope || !cycleId) return;
    await run("export", async () => {
      const data = await call<{ download: { url: string }; plan: { idColumn: string; counts: { updatedCells: number; idCells: number; newRows: number; missingMarked: number }; conflicts: unknown[] } }>("POST", "exports", { ...scope, cycleId });
      const c = data.plan.counts;
      setDownload({ url: data.download.url, summary: `바뀐 칸 ${c.updatedCells} · ID ${c.idCells}개(${data.plan.idColumn}열) · 새 행 ${c.newRows} · 원장에 없는 행 표시 ${c.missingMarked} · 충돌 ${data.plan.conflicts.length}` });
    });
  }

  if (orgs === null) {
    return <p className={styles.notice}>{message?.text ?? "불러오는 중입니다."}</p>;
  }
  if (!scope) {
    return <p className={styles.notice}>소유한 조직·사업장이 없습니다. 작업공간에서 사업장을 먼저 만들어 주십시오.</p>;
  }

  const rows = proposal?.rows;
  return (
    <div className={styles.wrap} data-testid="risk-ledger">
      <div className={styles.bar}>
        <label className={styles.field}>
          <span>사업장</span>
          <select value={scope.siteId} onChange={(e) => {
            const org = orgs.find((o) => o.sites.some((s) => s.id === e.target.value));
            if (org) setScope({ organizationId: org.id, siteId: e.target.value });
          }}>
            {orgs.flatMap((o) => o.sites.map((s) => <option key={s.id} value={s.id}>{o.name} · {s.name}</option>))}
          </select>
        </label>
        <label className={styles.field}>
          <span>회차</span>
          <select value={cycleId} onChange={(e) => chooseCycle(e.target.value)}>
            <option value="">회차를 고르십시오</option>
            {cycles.map((c) => <option key={c.id} value={c.id}>{c.cycle_label} ({c.status === "confirmed" ? "확정" : "초안"})</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>새 회차 이름</span>
          <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="예: 2026 정기" />
        </label>
        <button type="button" onClick={createCycle} disabled={!newLabel.trim() || Boolean(busy)}>회차 만들기</button>
      </div>

      {message ? <p className={message.tone === "error" ? styles.error : styles.ok} role="status">{message.text}</p> : null}
      {busy ? <p className={styles.notice}>처리 중입니다…</p> : null}

      {cycle && cycle.status !== "confirmed" ? (
        <section className={styles.block}>
          <h2>1. 서식 올리기</h2>
          <label className={styles.field}>
            <span>위험성평가 서식(xlsx, 50MB 이하)</span>
            <input type="file" accept=".xlsx" onChange={(e) => void upload(e.target.files?.[0])} disabled={Boolean(busy)} />
          </label>
        </section>
      ) : null}

      {registered && proposal && rows ? (
        <section className={styles.block}>
          <h2>2. 시트·영역·열 확정</h2>
          <table className={styles.table}>
            <thead><tr><th>시트</th><th>분류</th><th>제외 사유</th></tr></thead>
            <tbody>
              {decisions.map((d) => (
                <tr key={d.name}>
                  <td>{d.name}</td>
                  <td>
                    <select aria-label={`${d.name} 분류`} value={d.status} onChange={(e) => setDecision(d.name, { status: e.target.value as SheetDecision["status"] })}>
                      <option value="adopted">채택</option>
                      <option value="excluded">제외</option>
                      <option value="unknown">미확인</option>
                    </select>
                  </td>
                  <td>{d.status === "excluded" ? <input aria-label={`${d.name} 제외 사유`} value={d.reason ?? ""} onChange={(e) => setDecision(d.name, { reason: e.target.value })} placeholder="예: 척도표" /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className={styles.bar}>
            <label className={styles.field}><span>머리행(쉼표)</span><input value={headerRowsText} onChange={(e) => setHeaderRowsText(e.target.value)} /></label>
            <button type="button" onClick={repropose} disabled={Boolean(busy)}>머리행으로 다시 제안</button>
            <label className={styles.field}><span>자료 시작 행</span><input type="number" value={dataStart} onChange={(e) => setDataStart(Number(e.target.value))} /></label>
            <label className={styles.field}><span>자료 끝 행</span><input type="number" value={dataEnd} onChange={(e) => setDataEnd(Number(e.target.value))} /></label>
          </div>
          <p className={styles.notice}>
            「{proposal.sheet}」 {proposal.dims} · 인쇄영역 {proposal.printArea ?? "없음"} · 병합 {proposal.merges} — 행 {rows.lastRow}개 분류:
            머리 위 {rows.aboveHeader.length} · 머리 {rows.header.length} · 채택 {rows.adopted.length} · 제외 {rows.excluded.length} · 판단 보류 {rows.unresolved.length} · 영역 밖 {rows.outside.length}
          </p>
          {rows.unresolved.length ? <p className={styles.error}>판단 보류 행: {rows.unresolved.map((r) => `${r.row}행(${r.reason})`).join(", ")}</p> : null}

          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead><tr><th>열</th><th>서식 머리글</th><th>앞 자료</th><th>원장 칸(후보 → 사람 확정)</th></tr></thead>
              <tbody>
                {columns.map((c, i) => (
                  <tr key={c.col}>
                    <td>{c.col}</td>
                    <td>{c.header || <span className={styles.muted}>(머리글 없음)</span>}</td>
                    <td className={styles.muted}>{(proposal.samples[c.col] ?? []).map(cellText).filter(Boolean).join(" / ")}</td>
                    <td>
                      <select aria-label={`${c.col}열 원장 칸`} value={c.target} onChange={(e) => setColumns(columns.map((x, j) => (j === i ? { ...x, target: e.target.value as TargetKey } : x)))}>
                        {TARGET_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <fieldset className={styles.fieldset}>
            <legend>척도</legend>
            <label><input type="radio" checked={scaleMode === "unregistered"} onChange={() => setScaleMode("unregistered")} /> 미등록 — 원값만 보존하고 회차 간 비교는 미룹니다</label>
            <label><input type="radio" checked={scaleMode === "register"} onChange={() => setScaleMode("register")} /> 등록</label>
            {scaleMode === "register" ? <input aria-label="척도 이름" value={scaleName} onChange={(e) => setScaleName(e.target.value)} placeholder="예: 가능성(5)×중대성(4) 행렬" /> : null}
          </fieldset>
          <button type="button" onClick={saveBinding} disabled={Boolean(busy)}>바인딩 확정 · 원장 저장</button>
          {saveResult ? <p className={styles.ok}>{saveResult}</p> : null}
        </section>
      ) : null}

      {cycle ? (
        <section className={styles.block}>
          <h2>3. 원장({assessments.length}행)</h2>
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead><tr><th>행</th><th>작업</th><th>유해·위험요인</th><th>위험성</th><th>담당자</th><th>위험요인 ID</th></tr></thead>
              <tbody>
                {assessments.map((a) => (
                  <tr key={a.id}>
                    <td>{a.anchorRow ?? "추가"}</td>
                    <td>{a.fields.task}</td>
                    <td>{a.fields.hazard}</td>
                    <td>{cellText(a.scale.riskLevel)}</td>
                    <td>{a.fields.owner}</td>
                    <td className={styles.mono}>{a.hazardId ? a.hazardId.slice(0, 8) : <span className={styles.muted}>확정 때 발급</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cycle.status !== "confirmed" && assessments.length > 0 ? (
            <div className={styles.bar}>
              <label className={styles.field}><span>감소대책 완료일</span><input type="date" value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} /></label>
              <label className={styles.field}><span>확정자</span><input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} /></label>
              <button type="button" onClick={confirmCycle} disabled={!completedOn || !confirmName.trim() || Boolean(busy)}>회차 확정(ID 발급)</button>
            </div>
          ) : null}
          {assessments.length > 0 ? (
            <div className={styles.bar}>
              <button type="button" onClick={exportWorkbook} disabled={Boolean(busy)}>같은 서식으로 내려받기</button>
              {download ? <a href={download.url} className={styles.download}>내려받기</a> : null}
              {download ? <span className={styles.muted}>{download.summary}</span> : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
