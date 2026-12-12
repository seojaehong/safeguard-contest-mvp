import { useRef, useState, type FormEvent } from "react";
import { COURSE_LABEL, SHARING_METHODS, SHARING_TIMINGS } from "@/lib/risk-v0/legal-records";
import styles from "../RiskLedgerWorkspace.module.css";

export type MaterialReceipt = {
  id: string;
  fileName: string;
  date: string;
  course?: keyof typeof COURSE_LABEL;
};

export type SharingInput = {
  timing: string;
  method: string;
  sharedAt: string;
  audience: string;
  audienceCount: number | null;
  forNewOrChangedWorkers: boolean;
  methodDetail: string;
  evidenceRefs: string[];
  requestId?: string;
  artifactId?: string;
  materialId?: string;
  course?: keyof typeof COURSE_LABEL;
  instructorRole?: string;
};

function SharingForm({ receipt, today, busy, onSave }: {
  receipt?: MaterialReceipt;
  today: string;
  busy: boolean;
  onSave: (input: SharingInput) => Promise<void>;
}) {
  const course = receipt?.course;
  const [day, setDay] = useState(receipt?.date ?? today);
  const [target, setTarget] = useState("");
  const [count, setCount] = useState("");
  const [instructor, setInstructor] = useState("");
  const [method, setMethod] = useState("posting");
  const [timing, setTiming] = useState("after");
  const [detail, setDetail] = useState("");
  const [newWorkers, setNewWorkers] = useState(false);
  const [evidence, setEvidence] = useState(receipt?.fileName ?? "");

  const submission = useRef({ signature: "", requestId: "" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input: SharingInput = {
      sharedAt: day, audience: target.trim(), audienceCount: count === "" ? null : Number(count),
      timing: receipt ? "after" : timing, method: course ? "safety_education" : method,
      methodDetail: method === "other_explicit" ? detail : "", forNewOrChangedWorkers: newWorkers,
      evidenceRefs: evidence.split("\n").map(value => value.trim()).filter(Boolean),
      ...(course ? { course, instructorRole: instructor.trim(), materialId: receipt?.id }
        : receipt ? { artifactId: receipt.id } : {}),
    };
    if (!receipt) {
      const signature = JSON.stringify(input);
      if (signature !== submission.current.signature) submission.current = { signature, requestId: crypto.randomUUID() };
      input.requestId = submission.current.requestId;
    }
    await onSave(input);
  }

  return <form className={styles.finishForm} onSubmit={submit}>
    {receipt && <h4>{course ? "이 교안으로 교육했어요" : "이 자료로 공유했어요"}</h4>}
    {course && <p>{COURSE_LABEL[course]}</p>}
    <label className={styles.field}>{course ? "교육한 날" : "공유한 날"}<input type="date" value={day} required onChange={e => setDay(e.target.value)} /></label>
    {!receipt && <label className={styles.field}>공유 시점<select value={timing} onChange={e => setTiming(e.target.value)}>
      {SHARING_TIMINGS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
    </select></label>}
    {course ? <label className={styles.field}>교육자 역할<input required maxLength={200} value={instructor} onChange={e => setInstructor(e.target.value)} /></label>
      : <label className={styles.field}>공유한 방법<select value={method} onChange={e => setMethod(e.target.value)}>
        {SHARING_METHODS.filter(item => item.key !== "safety_education").map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select></label>}
    {method === "other_explicit" && <label className={styles.field}>공유 방법 설명<input required value={detail} onChange={e => setDetail(e.target.value)} /></label>}
    <label className={styles.field}>대상(직무·부서)<input required value={target} onChange={e => setTarget(e.target.value)} /></label>
    <label className={styles.field}>대상 인원<input type="number" min={course ? 1 : 0} required={Boolean(course)} value={count} onChange={e => setCount(e.target.value)} /></label>
    <label><input type="checkbox" checked={newWorkers} onChange={e => setNewWorkers(e.target.checked)} /> 새로 오거나 작업이 바뀐 사람에게 공유했어요</label>
    <details><summary>증빙 위치 바꾸기</summary><label className={styles.field}>증빙 위치(한 줄에 하나)<textarea value={evidence} onChange={e => setEvidence(e.target.value)} /></label></details>
    <button type="submit" disabled={busy}>{course ? "교육 기록 저장" : "공유 기록 저장"}</button>
  </form>;
}

export function SharingRecord({ materials, education, today, busy, onSave }: {
  materials: MaterialReceipt[];
  education?: boolean;
  today: string;
  busy: boolean;
  onSave: (input: SharingInput) => Promise<void>;
}) {
  const [id, setId] = useState(materials[0]?.id ?? "");
  const selected = materials.find(item => item.id === id);
  return <>
    {materials.length > (education ? 1 : 0) && <label className={styles.field}>기록에 쓸 자료
      <select value={id} onChange={e => setId(e.target.value)}>
        {!education && <option value="">자료 연결 없이 기록</option>}
        {materials.map(item => <option key={item.id} value={item.id}>{item.fileName}</option>)}
      </select>
    </label>}
    {education && !selected ? <p>교안을 받으면 교육한 날과 참석 대상을 기록할 수 있어요.</p>
      : <SharingForm key={id} receipt={selected} today={today} busy={busy} onSave={onSave} />}
  </>;
}
