import { useEffect, useRef, useState, type FormEvent } from "react";
import { isResultSharingMethod, RESULT_TOPICS, TBM_LOG_LABEL } from "@/lib/risk-v0/legal-records";
import { tbmTaskLabel } from "@/lib/risk-v0/tbm-snapshot";
import styles from "./RiskLedgerWorkspace.module.css";

type RecordItem = { id: string; method: string; method_detail?: string; shared_at: string; audience: string; audience_count: number | null; note?: string; timing?: string; evidence_refs?: unknown };
type Assessment = { id: string; fields: Record<string, string> };
export type CardRisk = { id: string; task: string; hazard: string };
type Card = { id: string; edition: string; issued_at: string; shownAssessmentIds?: string[]; shownRisks?: CardRisk[] };
type Entry = { artifactId?: string; assessmentId: string; workDate: string; taskLabel: string; hazard: string; facilitator: string; principalCount: number; contractorCount: number; confirmed: boolean; resultConfirmed: boolean };
const kstDay = (date: string) => new Date(date).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

export function TbmCalendar({ month, records }: { month: string; records: RecordItem[] }) {
  if (!month) return null;
  const first = new Date(month + "-01T00:00:00Z");
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const byDate = new Map<string, RecordItem[]>();
  for (const record of records) {
    if (record.method !== "periodic_meeting" || record.method_detail !== TBM_LOG_LABEL) continue;
    const day = kstDay(record.shared_at);
    if (day.slice(0, 7) === month) byDate.set(day, [...(byDate.get(day) ?? []), record]);
  }
  const weeks = Math.ceil((first.getUTCDay() + days) / 7);
  return <>
    <table className={styles.table}>
      <caption>{month} 작업 전 안전회의 달력</caption>
      <thead><tr>{Array.from("일월화수목금토", (day) => <th key={day} scope="col">{day}</th>)}</tr></thead>
      <tbody>{Array.from({ length: weeks }, (_, week) => <tr key={week}>{Array.from({ length: 7 }, (_, weekday) => {
        const day = week * 7 + weekday - first.getUTCDay() + 1;
        const date = `${month}-${String(day).padStart(2, "0")}`;
        const count = byDate.get(date)?.length;
        return <td key={weekday}>{day >= 1 && day <= days && <><time dateTime={date}>{day}</time>{count && <strong> {count}건</strong>}</>}</td>;
      })}</tr>)}</tbody>
    </table>
    {byDate.size ? <ul>{[...byDate.keys()].sort().map((day) => <li key={day}>{day}
      <ul>{byDate.get(day)?.map((r) => <li key={r.id}>{r.note} · {r.audience} · 총 {r.audience_count}명 · {isResultSharingMethod({ ...r, timing: r.timing ?? "after" }) ? "네 항목 모두 공유" : "개별 위험 공유"}</li>)}</ul>
    </li>)}</ul> : <p>이달에 기록한 일지가 없어요.</p>}
  </>;
}

type JournalProps = Parameters<typeof Journal>[0];

/** 새 카드를 받으면 그 카드로 새로 시작한다. 적던 내용이 있으면 저장할 때까지 그대로 둔다 */
export function RiskTbmJournal({ received, onDirty, ...props }: JournalProps) {
  const [held, setHeld] = useState<{ received: JournalProps["received"] } | null>(null);
  const current = held ? held.received : received;
  return <Journal key={current?.id ?? "manual"} {...props} received={current} onDirty={dirty => {
    setHeld(old => dirty ? old ?? { received: current } : null);
    onDirty?.(dirty);
  }} />;
}

function Journal({ rows, records, cards, received, today, busy, onSave, onDirty }: {
  onDirty?: (dirty: boolean) => void;
  received?: { id: string; date: string; shownAssessmentIds?: string[]; shownRisks?: CardRisk[] };
  rows: Assessment[]; records: RecordItem[]; cards: Card[]; today: string; busy: boolean; onSave: (entry: Entry) => Promise<boolean>;
}) {
  const [month, setMonth] = useState((received?.date ?? today).slice(0, 7));
  const [date, setDate] = useState(received?.date ?? today);
  const [selected, setSelected] = useState("");
  const [chosenCard, setCardId] = useState<string | undefined>(received?.id);
  const cardsOn = (day: string) => cards.filter(card => (card.id === received?.id && received.date === day) || card.edition.endsWith(` TBM 카드 ${day}`))
    .sort((a, b) => Date.parse(b.issued_at) - Date.parse(a.issued_at));
  const datedCards = cardsOn(date);
  const cardId = chosenCard ?? datedCards[0]?.id ?? "";
  const [role, setRole] = useState("");
  const [principal, setPrincipal] = useState("");
  const [contractor, setContractor] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [resultConfirmed, setResultConfirmed] = useState(false);
  // 저장하지 않은 입력이 있으면 사업장을 바꾸지 못하게 알린다. 저장한 뒤 남는 역할과 인원은 저장된 값이다
  const values = JSON.stringify([date, selected, role, principal, contractor, confirmed, resultConfirmed]);
  // 카드만 바꾼 것은 적은 내용이 아니라 세지 않는다
  const start = useRef<string | null>(null);
  useEffect(() => {
    start.current ??= values;
    onDirty?.(values !== start.current);
  }, [values, onDirty]);
  const selectedCard = cards.find(card => card.id === cardId);
  const receipt = cardId && received?.id === cardId ? received : selectedCard;
  const shown = receipt?.shownAssessmentIds;
  const currentChoices = rows.filter(row => !shown || shown.includes(row.id)).map((row) => ({ id: row.id, task: tbmTaskLabel(row.fields.process ?? "", row.fields.task ?? "", row.fields.taskDetail ?? "") || "작업 미기재", hazard: row.fields.hazard?.trim() }))
    .filter((row) => row.task && row.hazard);
  const currentById = new Map(currentChoices.map(item => [item.id, item]));
  const choices = receipt?.shownRisks?.map(printed => {
    const current = currentById.get(printed.id);
    return { ...printed, changed: printed.task !== current?.task || printed.hazard !== current?.hazard };
  }) ?? currentChoices.map(item => ({ ...item, changed: false }));
  const row = choices.find(item => item.id === selected && !item.changed);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!row?.hazard || !confirmed) return;
    if (await onSave({ ...(cardId ? { artifactId: cardId } : {}), workDate: date, assessmentId: row.id, taskLabel: row.task, hazard: row.hazard, facilitator: role,
      principalCount: Number(principal), contractorCount: Number(contractor), confirmed, resultConfirmed })) {
      start.current = JSON.stringify([date, "", role, principal, contractor, false, false]);
      setMonth(date.slice(0, 7));
      setConfirmed(false);
      setResultConfirmed(false);
      setSelected("");
    }
  }
  return <details className={styles.block}>
    <summary>작업 전 점검 기록 {records.filter(item => item.method === "periodic_meeting" && item.method_detail === TBM_LOG_LABEL).length}건</summary>
    <form onSubmit={save} onChange={() => {
      setConfirmed(false);
      setResultConfirmed(false);
      // 적기 시작하면 지금 보이는 카드로 정한다. 뒤에 받은 카드가 저절로 붙지 않는다
      setCardId(id => id ?? cardId);
    }}>
      <fieldset disabled={busy}><legend>작업 전에 공유한 평가 결과</legend>
        <label className={styles.field}>작업일<input type="date" value={date} required onChange={(e) => { setDate(e.target.value); setCardId(cardsOn(e.target.value)[0]?.id ?? ""); setSelected(""); }} /></label>
        <label className={styles.field}>공유한 작업과 위험<select value={selected} required onChange={(e) => setSelected(e.target.value)}>
          <option value="">평가표에서 선택</option>{choices.map((r) => <option key={r.id} value={r.id} disabled={r.changed}>{r.task} — {r.hazard}{r.changed && " (평가표가 바뀌었어요)"}</option>)}
        </select></label>
        <label className={styles.field}>사용한 카드<select value={cardId} onChange={(e) => { setCardId(e.target.value); setSelected(""); }}>
          <option value="">카드 연결 안 함</option>
          {datedCards.map((card, i) => <option key={card.id} value={card.id}>
            {card.edition} · {new Date(card.issued_at).toLocaleTimeString("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" })} 발행 · {datedCards.length - i}번째
          </option>)}
        </select></label>
        {choices.some(item => item.changed) && <p>카드를 받은 뒤 평가표가 바뀌었어요. 바뀐 위험을 공유하려면 새 카드를 받아 주세요.</p>}
        {cardId && !shown && <p>이전에 받은 카드예요. 원본 카드를 열어 실제로 함께 본 위험을 골라 주세요.</p>}
        <label className={styles.field}>진행 역할<input value={role} required maxLength={100} placeholder="예: 현장 반장" onChange={(e) => setRole(e.target.value)} /></label>
        <label className={styles.field}>도급인 참석 인원<input type="number" min={0} required value={principal} onChange={(e) => setPrincipal(e.target.value)} /></label>
        <label className={styles.field}>수급인 참석 인원<input type="number" min={0} required value={contractor} onChange={(e) => setContractor(e.target.value)} /></label>
        <label><input type="checkbox" required checked={confirmed} onChange={(e) => { e.stopPropagation(); setConfirmed(e.target.checked); }} /> 표시한 위험을 참석자에게 공유했어요</label>
        <label><input type="checkbox" checked={resultConfirmed} onChange={e => { e.stopPropagation(); setResultConfirmed(e.target.checked); }} /> 이번 회차의 {RESULT_TOPICS}를 모두 알렸어요</label>
        <p id="tbm-save-hint">{busy ? "앞선 요청을 처리하고 있어요." : "위험과 진행 역할, 참석 인원을 적고 실제로 공유했는지 확인해 주세요."}</p>
        <button type="submit" aria-describedby="tbm-save-hint" disabled={!confirmed || !row || !role.trim() || Number(principal) + Number(contractor) < 1}>일지 저장</button>
      </fieldset>
    </form>
    <label className={styles.field}>달력에서 볼 달<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
    <TbmCalendar month={month} records={records} />
  </details>;
}
