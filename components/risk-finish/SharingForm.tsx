import { useId, useState, type FormEvent } from "react";
import { COURSE_LABEL, RESULT_TOPICS, SHARING_METHODS, SHARING_TIMINGS } from "@/lib/risk-v0/legal-records";
import styles from "../RiskLedgerWorkspace.module.css";

export type MaterialReceipt = {
  id: string;
  fileName: string;
  date: string;
  issuedAt?: string;
  course?: keyof typeof COURSE_LABEL;
};

export type SharingInput = {
  timing: string;
  method: string;
  sharedAt: string;
  audience: string;
  audienceCount: number | null;
  forNewOrChangedWorkers: boolean;
  resultConfirmed: boolean;
  methodDetail: string;
  evidenceRefs: string[];
  artifactId?: string;
  materialId?: string;
  course?: keyof typeof COURSE_LABEL;
  instructorRole?: string;
};

type Period = { start?: string | null; end?: string | null };

function SharingForm({ receipt, education, today, busy, onSave, start, end }: Period & {
  education?: boolean;
  receipt?: MaterialReceipt;
  today: string;
  busy: boolean;
  onSave: (input: SharingInput) => Promise<boolean>;
}) {
  const [manualCourse, setManualCourse] = useState<keyof typeof COURSE_LABEL>("regular");
  const course = receipt?.course ?? (education ? manualCourse : undefined);
  const busyHint = useId();
  const [day, setDay] = useState(receipt?.date ?? today);
  const [target, setTarget] = useState("");
  const [count, setCount] = useState("");
  const [instructor, setInstructor] = useState("");
  const [method, setMethod] = useState("posting");
  const [timing, setTiming] = useState("after");
  const [detail, setDetail] = useState("");
  const [resultConfirmed, setResultConfirmed] = useState(false);
  const [newWorkers, setNewWorkers] = useState(false);
  const [evidence, setEvidence] = useState(receipt?.fileName ?? "");


  async function submit(event: FormEvent) {
    event.preventDefault();
    const input: SharingInput = {
      sharedAt: day, audience: target.trim(), audienceCount: count === "" ? null : Number(count),
      timing: receipt ? "after" : timing, method: course ? "safety_education" : method,
      methodDetail: method === "other_explicit" ? detail : "", forNewOrChangedWorkers: timing === "after" && newWorkers,
      resultConfirmed: timing === "after" && resultConfirmed,
      evidenceRefs: evidence.split("\n").map(value => value.trim()).filter(Boolean),
      ...(course ? { course, instructorRole: instructor.trim(), materialId: receipt?.id }
        : receipt ? { artifactId: receipt.id } : {}),
    };
    if (await onSave(input)) {
      setResultConfirmed(false);
      setNewWorkers(false);
      setTarget("");
      setCount("");
    }
  }

  return <form className={styles.finishForm} onSubmit={submit}>
    {receipt && <h4>{course ? "이 교안으로 교육했어요" : "이 자료로 공유했어요"}</h4>}
    {receipt?.course && <p>{COURSE_LABEL[receipt.course]}</p>}
    {education && !receipt && <label className={styles.field}>실시한 교육 종류<select value={manualCourse} onChange={e => setManualCourse(e.target.value as keyof typeof COURSE_LABEL)}>
      {Object.entries(COURSE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>}
    <label className={styles.field}>{course ? "교육한 날" : "공유한 날"}<input type="date" min={timing === "after" ? end ?? start ?? undefined : undefined} max={timing === "before" ? start ?? undefined : undefined} value={day} required onChange={e => setDay(e.target.value)} /></label>
    {!receipt && <label className={styles.field}>공유 시점<select value={timing} onChange={e => { setTiming(e.target.value); setNewWorkers(false); setResultConfirmed(false); }}>
      {SHARING_TIMINGS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
    </select></label>}
    {course ? <label className={styles.field}>교육자 역할<input required maxLength={200} value={instructor} onChange={e => setInstructor(e.target.value)} /></label>
      : <label className={styles.field}>공유한 방법<select value={method} onChange={e => setMethod(e.target.value)}>
        {SHARING_METHODS.filter(item => item.key !== "safety_education").map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select></label>}
    {method === "other_explicit" && <label className={styles.field}>공유 방법 설명<input required value={detail} onChange={e => setDetail(e.target.value)} /></label>}
    <label className={styles.field}>대상(직무·부서)<input required value={target} onChange={e => setTarget(e.target.value)} /></label>
    <label className={styles.field}>대상 인원<input type="number" min={1} required={Boolean(course)} value={count} onChange={e => setCount(e.target.value)} /></label>
    {timing === "before" ? <p>평가를 시작하기 전에 실시 일정을 알린 기록입니다.</p> : <>
      <label><input type="checkbox" required checked={resultConfirmed} onChange={e => setResultConfirmed(e.target.checked)} /> 이번 회차의 {RESULT_TOPICS}를 모두 공유했어요</label>
      <label><input type="checkbox" checked={newWorkers} onChange={e => setNewWorkers(e.target.checked)} /> 새로 오거나 작업이 바뀐 사람에게 작업 시작 전에 결과를 공유했어요</label>
    </>}
    <details><summary aria-label={(course ? "교육" : "결과 공유") + " 기록 증빙 위치 바꾸기"}>증빙 위치 바꾸기</summary><label className={styles.field}>증빙 위치(한 줄에 하나)<textarea value={evidence} onChange={e => setEvidence(e.target.value)} /></label></details>
    {busy && <span id={busyHint}>앞선 요청을 처리하고 있어요.</span>}
    <button type="submit" disabled={busy} aria-describedby={busy ? busyHint : undefined}>{course ? "교육 기록 저장" : "공유 기록 저장"}</button>
  </form>;
}

export function issueTime(stamp: string) {
  return new Date(stamp).toLocaleTimeString("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" });
}

export function SharingRecord({ materials, education, today, busy, onSave, start, end }: Period & {
  materials: MaterialReceipt[];
  education?: boolean;
  today: string;
  busy: boolean;
  onSave: (input: SharingInput) => Promise<boolean>;
}) {
  const ordered = [...materials].sort((a, b) => (Date.parse(b.issuedAt ?? "") || 0) - (Date.parse(a.issuedAt ?? "") || 0));
  const [chosen, setId] = useState<string>();
  const id = chosen ?? ordered[0]?.id ?? "";
  const selected = ordered.find(item => item.id === id);
  return <>
    {materials.length > 0 && <label className={styles.field}>기록에 쓸 자료
      <select value={id} onChange={e => setId(e.target.value)}>
        <option value="">자료 연결 없이 기록</option>
        {ordered.map((item, i) => <option key={item.id} value={item.id}>{item.fileName} · {item.issuedAt ? issueTime(item.issuedAt) : "발행 시각 미상"} · {ordered.length - i}번째</option>)}
      </select>
    </label>}
    <SharingForm key={id} start={start} end={end} education={education} receipt={selected} today={today} busy={busy} onSave={onSave} />
  </>;
}
