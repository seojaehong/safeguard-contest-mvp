import { useEffect, useRef, useState } from "react";
import type { Assessment, Quality } from "../RiskLedgerWorkspace";
import { PARTICIPATION_METHODS } from "@/lib/risk-v0/legal-records";
import { stripGuide } from "@/lib/risk-v0/first-time/review";
import { remainingReason } from "@/lib/risk-v0/first-time/finish";
import { dayText, type FocusRisk } from "./Review";
import styles from "../RiskLedgerWorkspace.module.css";

type RecordDraft = { conductedFrom: string; personInCharge: string; conductedTo: string };
type JoinDraft = { heldAt: string; method: string; methodDetail: string; walkthroughExceptionReason: string; participantCount: string };
const fields = [
  ["RQ-R01", "위험성", "위험성 정하기"], ["RQ-R02", "대책", "대책 적기"],
  ["RQ-R03", "맡을 사람", "맡을 사람 적기"], ["RQ-R04", "기한", "기한 적기"]
] as const;

export function Finish({ rows, quality, busy, confirmed, record, changeRecord, join, changeJoin, joined,
  name, changeName, date, changeDate, onReasonChange, save, go, edit }: {
  rows: Assessment[]; quality: Quality; busy: boolean; confirmed: boolean;
  record: RecordDraft; changeRecord: (value: RecordDraft) => void;
  join: JoinDraft; changeJoin: (value: Partial<JoinDraft>) => void; joined: boolean;
  onReasonChange?: (dirty: boolean) => void;
  name: string; changeName: (name: string) => void; date: string; changeDate: (date: string) => void;
  save: () => void; go: (draft: boolean, reason?: string) => void; edit: (focus: FocusRisk) => void;
}) {
  const [who, setWho] = useState(false);
  const [how, setHow] = useState(false);
  const [showReason, setShowReason] = useState(false);
  const [customReason, setCustomReason] = useState<string>();
  const count = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const joinFields = useRef<HTMLFieldSetElement>(null);
  const dayNotice = useRef<HTMLParagraphElement>(null);
  const more = useRef<HTMLDetailsElement>(null);
  const missing = quality.findings.filter(item => item.level === "required" && item.target.kind !== "cycle");
  const ids = new Set(missing.map(f => f.target.kind !== "cycle" && f.target.assessmentId));
  const fieldRows = rows.filter(row => stripGuide(row.fields.hazard) !== row.fields.hazard);
  const people = !joined && !(Number(join.participantCount) > 0);
  const details = !record.conductedFrom || !record.personInCharge.trim();
  const left = ids.size || people || details;
  const reversed = Boolean(record.conductedFrom && record.conductedTo && record.conductedTo < record.conductedFrom);
  const blocked = left && quality.policy === "block";
  const suggested = remainingReason(ids.size, people, details);
  const reason = customReason ?? suggested;
  const asked = showReason && left;
  // 남은 것을 다 채우면 이유 칸이 사라진다. 그때는 적다 만 이유로 세지 않는다
  const reasonTyped = Boolean(left) && customReason !== undefined;
  useEffect(() => onReasonChange?.(reasonTyped), [reasonTyped, onReasonChange]);
  const method = join.method === "site_walkthrough" ? "현장을 함께 둘러봤어요"
    : PARTICIPATION_METHODS.find(item => item.key === join.method)?.label;
  const recommended = quality.findings.filter(f => f.ruleId === "RQ-R16").length;

  function first() {
    setShowReason(false);
    const target = missing[0];
    if (target && target.target.kind !== "cycle") {
      edit({ id: target.target.assessmentId, field: fields.find(([key]) => key === target.ruleId)?.[1] });
    } else if (people) count.current?.focus();
    else setWho(true);
  }

  function submit() {
    if (confirmed) return go(false);
    if (!name.trim() || !date) return;
    if (reversed) {
      setWho(true);
      requestAnimationFrame(() => {
        if (more.current) more.current.open = true;
        dayNotice.current?.scrollIntoView({ block: "center" });
      });
      return;
    }
    if (!count.current?.reportValidity()) return;
    if (Number(join.participantCount) > 0 && (!join.heldAt || (join.method === "other" && !join.methodDetail.trim()))) {
      setHow(true);
      // 빈칸만 적은 설명은 비워야 브라우저가 그 칸을 알려 준다
      if (!join.methodDetail.trim()) changeJoin({ methodDetail: "" });
      requestAnimationFrame(() => joinFields.current?.querySelector<HTMLInputElement>("input:invalid")?.reportValidity());
      return;
    }
    if (left && !asked) {
      setShowReason(true);
      requestAnimationFrame(() => question.current?.scrollIntoView({ block: "center" }));
      return;
    }
    if (!blocked) {
      setShowReason(true);
      go(false, left ? reason.trim() : undefined);
    }
  }

  return <>
    {confirmed ? <p>평가를 확정했어요.</p> : <>
      <section className={styles.finishConfirm}>
        <h3>직원과 함께 봤나요?</h3>
        {joined && <p>직원과 함께 본 기록을 저장했어요.</p>}
        <label className={styles.field}>함께 본 직원 수
          <input ref={count} disabled={busy} type="number" inputMode="numeric" min={0} step={1} value={join.participantCount}
            onChange={e => changeJoin({ participantCount: e.target.value })} />
        </label>
        {Number(join.participantCount) > 0 && <div className={styles.bar}>{dayText(join.heldAt)} · {method}
          <button type="button" className={styles.link} aria-label="참여 방법 바꾸기" aria-expanded={how} disabled={busy} onClick={() => setHow(!how)}>바꾸기</button>
        </div>}
        {Number(join.participantCount) > 0 && how && <fieldset ref={joinFields} className={styles.inlineFields} disabled={busy}>
          <label className={styles.field}>참여한 날<input type="date" required value={join.heldAt} onChange={e => changeJoin({ heldAt: e.target.value })} /></label>
          <label className={styles.field}>방법<select value={join.method} onChange={e => changeJoin({ method: e.target.value, methodDetail: "", walkthroughExceptionReason: "" })}>
            {PARTICIPATION_METHODS.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select></label>
          {join.method === "other" && <label className={styles.field}>참여 방법 설명<input required value={join.methodDetail} onChange={e => changeJoin({ methodDetail: e.target.value })} /></label>}
        </fieldset>}
      </section>
      <section className={styles.finishConfirm}>
        <div className={styles.bar}>{dayText(record.conductedFrom) || "날짜 미정"} {record.personInCharge || "평가자 미정"}
          {name && name === record.personInCharge ? " 님이 평가하고 확정해요" : ` 평가 · ${name || "확정자 미정"} 확정`}
          <button type="button" className={styles.link} aria-label="평가 기록 바꾸기" aria-expanded={who} disabled={busy} onClick={() => setWho(!who)}>바꾸기</button>
        </div>
        {reversed && <p role="alert" ref={dayNotice}>평가를 마친 날이 평가한 날보다 앞이에요. 날짜를 고쳐 주세요.</p>}
        {who && <fieldset className={styles.inlineFields} disabled={busy}>
          <label className={styles.field}>평가한 날<input type="date" value={record.conductedFrom} onChange={e => changeRecord({ ...record, conductedFrom: e.target.value })} /></label>
          <label className={styles.field}>평가한 사람<input maxLength={100} value={record.personInCharge} onChange={e => changeRecord({ ...record, personInCharge: e.target.value })} /></label>
          <details ref={more}><summary>자세히 적기(선택)</summary>
            <label className={styles.field}>평가를 마친 날<input type="date" value={record.conductedTo} onChange={e => changeRecord({ ...record, conductedTo: e.target.value })} /></label>
          </details>
          <button type="button" onClick={save}>저장</button>
        </fieldset>}
      </section>
      {!!fieldRows.length && <p>현장에서 문장을 적을 위험이 {fieldRows.length}줄 있어요.
        <button type="button" disabled={busy} onClick={() => edit({ id: fieldRows[0].id, field: "위험요인 문장" })}>문장 적기</button></p>}
      {asked && <div role="status" ref={question} className={styles.finishConfirm}>
        <strong>{ids.size ? `현장에서 적을 위험 ${ids.size}개가 남았어요.` : people ? "함께 본 직원 수가 비어 있어요." : "평가한 날이나 사람이 비어 있어요."}
          {blocked ? " 남은 것을 채우면 확정할 수 있어요." : " 이대로 확정할까요?"}</strong>
        {!blocked && <label className={styles.field}>남은 것을 채우지 못한 이유(확정 사유로 기록돼요)
          <textarea value={reason ?? ""} disabled={busy} maxLength={2000} onChange={e => {
            const custom = e.target.value !== suggested;
            setCustomReason(custom ? e.target.value : undefined);
          }} /></label>}
        <button type="button" className={styles.quiet} disabled={busy} onClick={first}>먼저 적기</button>
      </div>}
    </>}
    {!confirmed && <fieldset className={styles.inlineFields + " " + styles.finishConfirm} disabled={busy}>
      <div><label className={styles.field}>확정한 사람<input required value={name} onChange={e => changeName(e.target.value)} /></label>
      <small>대신 작성할 때는 확정한 분의 이름을 적어 주세요.</small></div>
      <label className={styles.field}>개선대책 수립 완료일<input type="date" required value={date} onChange={e => changeDate(e.target.value)} /></label>
      {(!date || !name.trim()) && <p role="alert">확정한 사람과 개선대책 수립 완료일을 적어 주세요.</p>}
    </fieldset>}
    <div className={styles.finishActions}>
      {!confirmed && <button type="button" className={styles.quiet} disabled={busy} onClick={() => go(true)}>초안 엑셀 받기</button>}
      {(confirmed || !asked || !blocked) && <button type="button" disabled={busy || Boolean(!confirmed && asked && !reason?.trim())} onClick={submit}>
        {confirmed ? "엑셀 받기" : asked ? "이대로 확정하고 받기" : "확정하고 엑셀 받기"}
      </button>}
    </div>
    <details><summary>남은 것 자세히 보기</summary>
      {!!recommended && <p>추천값 그대로인 위험 {recommended}줄은 확정하면 우리 사업장이 정한 값으로 남아요.</p>}
      {!confirmed && fields.map(([id, field, label]) => {
        const found = missing.filter(f => f.ruleId === id);
        const target = found[0]?.target;
        return target && target.kind !== "cycle" && <p key={id}>{field} 칸이 비어 있는 위험이 {found.length}줄 있어요.
          <button type="button" disabled={busy} onClick={() => edit({ id: target.assessmentId, field })}>{label}</button></p>;
      })}
      {quality.findings.filter(f => f.level === "warning").map((f, i) => <p key={i}>{f.message}</p>)}
    </details>
  </>;
}
