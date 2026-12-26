import { useEffect, useRef, useState } from "react";
import type { Assessment, Quality } from "../RiskLedgerWorkspace";
import { RowRiskEditor, type RiskSave } from "../RiskScaleInputs";
import type { ScaleView } from "@/lib/risk-v0/scale-spec";
import { assignmentChanges, assignmentMatches, commonAssignment, groupRisks, saveAssignments, type Assignment, type Missing } from "@/lib/risk-v0/first-time/review";
import { ownerKey } from "@/lib/risk-v0/first-time/defaults";
import { call } from "@/lib/risk-v0/ledger-client";
import { WorkGroups } from "./WorkGroups";
import styles from "../RiskLedgerWorkspace.module.css";

export const dayText = (date: string) => date?.replace(/^\d{4}-0?(\d+)-0?(\d+)$/, "$1월 $2일");
export type FocusRisk = { id: string; field?: string };
const NO_VALUES = { owner: "", due: "" };

export function Review({ dirtyRows, setDirtyRows, setBulkDirty, rows, quality, scales, busy, confirmed, focus, save, scope, cycleId, summary, update, refresh, lock }: {
  dirtyRows: string[]; setDirtyRows: React.Dispatch<React.SetStateAction<string[]>>; setBulkDirty: (dirty: false | "typing" | "failed") => void;
  rows: Assessment[]; quality: Quality; scales: ScaleView[]; busy: boolean; confirmed: boolean;
  focus: FocusRisk | null; save: (row: Assessment, save: RiskSave) => Promise<boolean>;
  scope: { siteId: string; organizationId: string }; cycleId: string;
  summary: { owner: string; due: string };
  update: (row: Assessment) => void; refresh: () => Promise<void>; lock: (busy: boolean) => void;
}) {
  const groups = groupRisks(rows);
  const ordered = groups.flatMap(group => group.rows);
  const missing: Missing = new Map();
  for (const finding of quality.findings) {
    if (finding.level !== "required" || finding.target.kind === "cycle") continue;
    const id = finding.target.assessmentId;
    if (!missing.has(id)) missing.set(id, new Set());
    missing.get(id)!.add(finding.ruleId);
  }
  const [editing, edit] = useState<FocusRisk | null>(null);
  // 고치지 않은 줄은 새 값이 들어오면 편집 칸을 새로 연다. 고친 줄은 저장할 때까지 그대로 둔다
  const editorKeys = useRef<Record<string, string>>({});
  const editorKey = (row: Assessment) => {
    if (!dirtyRows.includes(row.id) || !editorKeys.current[row.id]) {
      editorKeys.current[row.id] = JSON.stringify([row.id, row.fields, row.scale, row.acceptable, row.ops]);
    }
    return editorKeys.current[row.id];
  };
  useEffect(() => { if (focus) edit(focus); }, [focus]);
  const [expanded, expand] = useState(false);
  /** 비워 두고 시작한다. 지금 값을 미리 채우면 기한만 바꿔도 맡을 사람까지 바뀐다 */
  const [values, setValues] = useState(NO_VALUES);
  /** 적은 값으로 바꿀 줄이 남았으면 아직 넣지 않은 입력이다 */
  const typing = assignmentChanges(rows, missing, values, null).length > 0;
  const [progress, setProgress] = useState("");
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState<(Assignment & { reason: string })[]>([]);
  const [stale, setStale] = useState(false);
  const active = useRef(false);
  const stop = useRef(false);
  useEffect(() => {
    if (!running) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);
  useEffect(() => {
    setBulkDirty(failed.length ? "failed" : typing && "typing");
  }, [typing, failed, setBulkDirty]);
  const changes = assignmentChanges(ordered.filter(row => !dirtyRows.includes(row.id)), missing, values, null);
  const protectedCount = ordered.filter(row => row.manualAssignment).length;

  async function check() {
    try { await refresh(); setStale(false); }
    catch (error) { console.warn("Review refresh failed", error); setStale(true); }
  }

  async function apply(retry: boolean) {
    if (active.current || busy || confirmed) return;
    active.current = true;
    stop.current = false;
    setRunning(true);
    lock(true);
    setProgress("저장할 줄을 확인하고 있어요.");
    const read = async () => (await call<{ assessments: Assessment[] }>("GET", "assessments", undefined, { ...scope, cycleId })).assessments;
    try {
      const latest = await read();
      const current = new Map(latest.map(row => [row.id, row]));
      const preserved = new Set<string>();
      function pending(item: Assignment, row: Assessment | undefined, reconcile = false) {
        if (!row || dirtyRows.includes(item.id)) return "preserved" as const;
        update(row);
        if (reconcile && assignmentMatches(item, row)) return null;
        const previous = rows.find(r => r.id === row.id);
        if (item.expectedAssignment && (item.expectedAssignment.owner !== (row.fields.owner ?? "") ||
          item.expectedAssignment.due !== (row.fields.due ?? ""))) return "preserved" as const;
        const next = assignmentChanges([row], missing, item.fields, null)[0];
        for (const [key, value] of Object.entries(item.fields)) {
          if (row.fields[key] !== value && (next?.fields[key as "owner" | "due"] !== value ||
            previous?.fields[key] !== row.fields[key])) return "preserved" as const;
        }
        return next;
      }
      // 고치던 줄은 실패 목록에 그대로 둔다. 빼 버리면 저장하지 않은 채 확정할 수 있다
      const waiting = retry ? failed.filter(item => dirtyRows.includes(item.id))
        .map(item => ({ ...item, reason: "고치던 줄이에요. 저장하거나 되돌린 뒤 다시 넣어 주세요." })) : [];
      const targets = (retry ? failed.filter(item => !dirtyRows.includes(item.id)) : changes).filter(item => {
        const remaining = pending(item, current.get(item.id));
        if (remaining === "preserved") preserved.add(item.id);
        return !!remaining && remaining !== "preserved";
      });
      const failures = waiting.concat(await saveAssignments(targets, {
        preserved: item => preserved.add(item.id),
        stop: () => stop.current,
        progress: n => setProgress(`${targets.length}줄 중 ${n}줄 저장했어요.`),
        write: async item => {
          const { assessment } = await call<{ assessment: Assessment }>("PATCH", "assessments/" + item.id, {
            ...scope, fields: item.fields, bulkAssignment: true, expectedAssignment: item.expectedAssignment
          });
          update(assessment);
          return assessment;
        },
        reconcile: async item => {
          const row = (await read()).find(r => r.id === item.id);
          return pending(item, row, true);
        }
      }));
      setFailed(failures);
      const changed = targets.filter(t => !preserved.has(t.id) && !failures.some(f => f.id === t.id));
      const count = changed.length;
      if (!failures.length) setValues(NO_VALUES);
      // 다음 평가표의 맡을 사람은 저장한 뒤 가장 많은 줄에 있는 값으로 기억한다. 윗줄에 보이는 값과 같다
      const { owner } = commonAssignment(rows.map(row => {
        const fields = changed.find(t => t.id === row.id)?.fields;
        return fields ? { ...row, fields: { ...row.fields, ...fields } } : row;
      }));
      if (owner && changed.some(t => t.fields.owner === owner)) {
        try { localStorage.setItem(ownerKey(scope.siteId), owner); }
        catch (error) { console.warn("Could not remember site owner", error); }
      }
      setProgress(`${count}줄을 저장했어요.` + (preserved.size ? ` 다른 곳에서 바뀐 ${preserved.size}줄은 그대로 뒀어요.` : "") + (failures.length ? ` ${failures.length}줄은 저장하지 못했어요.` : ""));
      await check();
    } catch (error) {
      setProgress(error instanceof Error ? error.message : "바꿀 줄을 확인하지 못했어요.");
    } finally {
      lock(false); active.current = false; setRunning(false);
    }
  }

  return <>
    <p>{missing.size ? `위험 ${rows.length}개 중 ${rows.length - missing.size}개를 채워 두었어요. ${missing.size}개는 현장에서 보고 적어 주세요.`
      : `위험 ${rows.length}개를 다 채워 두었어요. 다른 것만 바꿔 주세요.`}</p>
    {!confirmed && <section className={styles.block}>
      <div className={styles.bar}>맡을 사람 {summary.owner || "미정"} · 기한 {dayText(summary.due)}
        <button type="button" className={styles.quiet} disabled={busy} aria-expanded={expanded} onClick={() => {
          if (!failed.length) setValues(NO_VALUES);
          expand(!expanded);
        }}>한꺼번에 바꾸기</button>
      </div>
      {expanded && <div className={styles.bar}>
        <small>바꿀 것만 적어 주세요. 비워 둔 칸은 그대로예요.</small>
        <label className={styles.field}>맡을 사람<input disabled={busy || failed.length > 0} maxLength={100} value={values.owner} onChange={e => setValues({ ...values, owner: e.target.value })} /></label>
        <label className={styles.field}>기한<input disabled={busy || failed.length > 0} type="date" value={values.due} onChange={e => setValues({ ...values, due: e.target.value })} /></label>
        <button type="button" disabled={busy || !changes.length || failed.length > 0} onClick={() => void apply(false)}>{changes.length}줄 바꾸기</button>
        {protectedCount > 0 && <small>직접 고친 {protectedCount}줄은 그대로 둬요</small>}
        {Boolean(values.owner.trim() || values.due) && !changes.length && !running && <small>바꿀 줄이 없어요.</small>}
        <small>맡을 사람 {changes.filter(t => t.fields.owner).length}줄 · 기한 {changes.filter(t => t.fields.due).length}줄</small>
      </div>}
      {running && <button type="button" onClick={() => { stop.current = true; }}>저장 멈추기</button>}
      {progress && <p role="status">{progress}</p>}
      {!!failed.length && <details open><summary>저장하지 못한 위험</summary>
        <button type="button" disabled={busy} onClick={() => void apply(true)}>저장하지 못한 {failed.length}줄 다시 넣기</button>
        <button type="button" className={styles.quiet} disabled={busy} onClick={() => { setFailed([]); setValues(NO_VALUES); }}>이 줄은 그대로 두기</button>
        {failed.map(item => <p key={item.id}>{rows.find(r => r.id === item.id)?.fields.hazard} · {item.reason}</p>)}
      </details>}
      {stale && <button type="button" disabled={busy} onClick={() => { lock(true); void check().finally(() => lock(false)); }}>저장은 끝났어요. 남은 것을 다시 불러와 주세요.</button>}
    </section>}
    <WorkGroups keep={dirtyRows} collapse={() => edit(null)} groups={groups} editing={editing?.id} focus={editing}
      summary={({ rows }) => {
        const dirty = rows.filter(row => dirtyRows.includes(row.id)).length;
        const levels = rows.every(row => {
          const spec = scales.find(s => s.id === row.scaleId);
          return spec?.shape === "level" && spec.gradeLabels.length === 3 &&
            ["상", "중", "하"].every(level => spec.gradeLabels.includes(level)) &&
            (!row.scale.riskLevel || spec.gradeLabels.includes(String(row.scale.riskLevel)));
        });
        const pending = rows.filter(row => missing.get(row.id)?.has("RQ-R01")).length;
        return (dirty ? `미저장 ${dirty}개 · ` : "") + (pending || !levels ? "정할 것 " + pending + "개" :
          ["상", "중", "하"].map(level => level + " " + rows.filter(row => row.scale.riskLevel === level).length).join(" · "));
      }}
      render={(row, hidden) => {
        const level = row.scale.riskLevel;
        const open = editing?.id === row.id;
        const i = ordered.indexOf(row);
        return <article hidden={hidden} key={row.id} tabIndex={-1} id={"first-risk-" + row.id}>
          <button type="button" className={styles.rowCard} disabled={busy} aria-expanded={open}
            onClick={() => edit(open ? null : { id: row.id })}>
            <strong>{row.fields.hazard}</strong>
            {dirtyRows.includes(row.id) && <span>미저장</span>}
            <span className={styles.rowCardMeta}>위험성 {String(level || "미정")}{level && row.recommended?.riskLevel === level ? "(추천)" : null} · {row.fields.owner || "미정"} · {dayText(row.fields.due) || "미정"}</span>
            {!confirmed && missing.has(row.id) && <span className={styles.rowCardTags}><span className={styles.rowCardTodo}>정할 것</span></span>}
          </button>
          {(open || dirtyRows.includes(row.id)) && <div hidden={!open}>{confirmed ? <p>{row.fields.controlMeasure}</p> :
            <RowRiskEditor key={editorKey(row)} inline row={row} order={i + 1} scale={scales.find(s => s.id === row.scaleId) ?? null} disabled={busy}
              onDirty={dirty => setDirtyRows(ids => dirty === ids.includes(row.id) ? ids :
                dirty ? [...ids, row.id] : ids.filter(id => id !== row.id))}
              onSave={async data => {
                // 저장하는 동안 다른 곳을 누르거나 옮겨 갔으면 끝난 뒤 다음 줄로 끌고 가지 않는다
                let moved = false;
                const mark = (event: Event) => {
                  if (!(event.target as Node | null)?.parentElement?.closest("#" + CSS.escape("first-risk-" + row.id))) moved = true;
                };
                document.addEventListener("click", mark, true);
                document.addEventListener("focusin", mark, true);
                try {
                  if (!await save(row, data)) return;
                } finally {
                  document.removeEventListener("click", mark, true);
                  document.removeEventListener("focusin", mark, true);
                }
                setDirtyRows(ids => ids.filter(id => id !== row.id));
                if (moved) return;
                const next = ordered[i + 1];
                edit(next ? { id: next.id } : null);
                if (!next) requestAnimationFrame(() => document.getElementById("first-review-finish")?.focus());
              }} />}</div>}
        </article>;
      }} />
  </>;
}
