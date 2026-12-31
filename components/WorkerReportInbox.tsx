"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ProcessingAgreementCard } from "@/components/ProcessingAgreementCard";
import { PROCESSING_AGREEMENT_REQUIRED } from "@/lib/processing-agreement";
import { ApiError, call, memberSession } from "@/lib/risk-v0/ledger-client";
import type { Scope } from "@/lib/risk-v0/ledger-store";
import { REPORT_KINDS, type ReportKind } from "@/lib/risk-v0/report-kinds";
import styles from "./RiskLedgerWorkspace.module.css";

const labels = {
  received: "받음", accepted: "평가표에 넣음", action_done: "조치 완료 · 작업자 확인 대기",
  worker_confirmed: "작업자 확인", dismissed: "반영 안 함", still_dangerous: "아직 위험해요"
};
type Report = {
  id: string; cycleId?: string; status: keyof typeof labels; workerName: string | null; anonymous?: boolean; reportKind?: ReportKind;
  description: string; taskLabel: string; createdAt: string; acceptedAt?: string; actionDoneAt?: string;
  workerConfirmedAt?: string; measure?: string; dueOn?: string; publicResult?: string; declineReason?: string;
};
type Link = { id: string; expires_at: string };

function localTime(time: string) {
  return new Date(time).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
}

export function WorkerReportInbox({ scope, cycleId, confirmed, visible, refresh, onDirty, cycles }: {
  scope: Scope; cycleId: string; confirmed: boolean; visible: boolean; refresh: () => Promise<void>;
  onDirty: (dirty: boolean) => void; cycles: readonly { id: string; cycle_label: string }[];
}) {
  const [reports, setReports] = useState<Report[]>();
  const [links, setLinks] = useState<Link[]>([]);
  const [agreementToken, setAgreementToken] = useState<string>();
  const [issued, setIssued] = useState<{ id: string; url: string }>();
  const [copied, setCopied] = useState<{ url: string; text: string }>();
  const address = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState<number>();
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const saves = useRef(0);
  const linkChanges = useRef(0);
  const awaitingConsent = useRef(false);
  const folded = useRef(true);
  const box = useRef<HTMLDetailsElement>(null);
  const sending = useRef<HTMLFormElement>(null);
  const checkDirty = () => {
    // A late reply to a closed inbox must not clear the mark of the one now open.
    if (box.current) onDirty([...box.current.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("form input, form textarea")]
      .some(field => field.form !== sending.current && field.value !== field.defaultValue));
  };
  useEffect(checkDirty, [reports, open, confirmed]);
  useEffect(() => () => onDirty(false), []);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    if (!open) {
      // The count comes with the cycle list. Ask on every visit, since workers report at any time.
      call<{ waitingReports?: number }>("GET", "cycles", undefined, scope).then(listed => {
        if (!active) return;
        setReports(undefined);
        setWaiting(listed.waitingReports);
      }).catch((err: Error) => {
        console.warn("Waiting report count unavailable", err.name);
        if (!active) return;
        setReports(undefined);
        setWaiting(undefined);
      });
      return () => { active = false; };
    }
    async function load(): Promise<void> {
      const seen = saves.current;
      const list = await call<{ reports: Report[] }>("GET", "worker-reports", undefined, scope);
      if (!active) return;
      if (!Array.isArray(list?.reports)) throw new Error("제보 목록을 불러오지 못했어요.");
      // A list requested before a save here would undo it. Ask again.
      if (seen !== saves.current) return load();
      setReports(list.reports);
      const seenLinks = linkChanges.current;
      const available = await call<{ links: Link[] }>("GET", "report-links", undefined, scope);
      if (!Array.isArray(available?.links)) throw new Error("참여 링크를 불러오지 못했어요.");
      if (!active) return;
      if (seenLinks !== linkChanges.current) return load();
      setLinks(available.links);
    }
    setError("");
    void load().catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [scope, visible, open, version]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.code === PROCESSING_AGREEMENT_REQUIRED) {
        const token = (await memberSession().catch((error: unknown) => {
          console.error("Agreement session unavailable", error);
          return null;
        }))?.access_token;
        if (token) {
          awaitingConsent.current = true;
          setAgreementToken(token);
          return;
        }
      }
      setError(err instanceof Error ? err.message : "처리하지 못했습니다. 다시 불러와 주세요.");
    } finally {
      setBusy(false);
    }
  }

  async function issue() {
    // This request makes the link, so a consent still being saved must not make another.
    awaitingConsent.current = false;
    const link = await call<{ id: string; token: string; expiresAt: string }>("POST", "report-links", scope);
    linkChanges.current++;
    setAgreementToken(undefined);
    setIssued({ id: link.id, url: window.location.origin + "/participate#" + link.token });
    setLinks(items => [{ id: link.id, expires_at: link.expiresAt }, ...items.filter(item => item.id !== link.id)]);
  }

  async function copy() {
    if (!issued) return;
    // Emptied first, so a second copy is announced too.
    setCopied(undefined);
    let done = true;
    try {
      await navigator.clipboard.writeText(issued.url);
    } catch (err) {
      console.warn("Could not copy the report link", err);
      done = false;
    }
    // Replaced or revoked meanwhile: say nothing about the old link.
    if (address.current?.value !== issued.url) return;
    if (done) setCopied({ url: issued.url, text: "복사했어요. 작업자에게 보내 주세요." });
    else {
      address.current.focus();
      address.current.select();
      setCopied({ url: issued.url, text: "자동으로 복사하지 못했어요. 선택된 링크를 직접 복사해 주세요." });
    }
  }

  async function revoke(id: string) {
    await call("DELETE", "report-links/" + id, undefined, scope);
    linkChanges.current++;
    setLinks(items => items.filter(l => l.id !== id));
    if (issued?.id === id) setIssued(undefined);
  }

  function save(e: FormEvent<HTMLFormElement>, row: Report, action: "accept" | "dismiss" | "action_done") {
    e.preventDefault();
    const fields = { action, ...Object.fromEntries(new FormData(e.currentTarget)) };
    // On its way, so do not ask about this form. Other half-written forms still count.
    sending.current = e.currentTarget;
    checkDirty();
    void run(async () => {
      const { report } = await call<{ report: Report }>("POST", "worker-reports/" + row.id, { ...scope, cycleId, ...fields });
      saves.current++;
      // Folded meanwhile: the count was read before this save.
      if (folded.current) setVersion(v => v + 1);
      setReports(items => items?.map(r => r.id === row.id ? report : r));
      await refresh();
    }).finally(() => {
      sending.current = null;
      checkDirty();
    });
  }

  const count = reports?.filter(r => r.status === "received" || r.status === "still_dangerous").length ?? waiting;
  return <section className={styles.finishConfirm + " " + styles.reportInbox}>
    <div className={styles.finishRowHead}>
      <h3>작업자에게 위험을 물어보세요</h3>
      <button type="button" disabled={busy} onClick={() => run(issue)}>참여 링크 만들기</button>
    </div>
    <p>링크를 받은 작업자가 휴대폰으로 위험을 알려요.</p>
    {agreementToken && <ProcessingAgreementCard token={agreementToken} organizationId={scope.organizationId}
      onAgreed={() => { setAgreementToken(undefined); if (awaitingConsent.current) void run(issue); }} />}
    {issued && <div className={styles.copyRow}>
      <label className={styles.field}>지금 복사할 참여 링크
        <input ref={address} readOnly value={issued.url} onFocus={e => e.currentTarget.select()} />
      </label>
      <button type="button" className={styles.finishPrimary} onClick={() => void copy()}>링크 복사</button>
    </div>}
    <p role="status">{copied && copied.url === issued?.url ? copied.text : ""}</p>
    {error && <p role="alert">{error}</p>}
    <details data-today="worker_reports" ref={box} onInput={checkDirty} onToggle={e => {
    folded.current = !e.currentTarget.open;
    setOpen(e.currentTarget.open);
  }}>
    <summary>받은 위험 {count !== undefined && <span className={styles.finishBadge}>{count}</span>} · 근로자 참여 링크</summary>
    <div className={styles.bar}>
      <button type="button" disabled={busy} onClick={() => run(async () => {
        setVersion(v => v + 1);
        await refresh();
      })}>제보 새로고침</button>
    </div>
    <p>링크는 90일 동안 쓸 수 있고, 폐기하면 작업자가 그 링크로 제보를 다시 불러올 수 없어요.</p>
    {links.map(link => <div className={styles.bar} key={link.id}>
      <span>{issued?.id === link.id ? "새 링크" : "참여 링크"} · {localTime(link.expires_at)}까지</span>
      <button type="button" disabled={busy} onClick={() => run(() => revoke(link.id))}>링크 폐기</button>
    </div>)}
    {open && reports?.map(row => <article className={styles.block} key={row.id}>
      <h4>{row.taskLabel} · {labels[row.status]}</h4>
      <p>{row.description}</p>
      <p>{REPORT_KINDS[row.reportKind ?? "hazard"]} · {row.anonymous ? "익명 제보" : "제보자 " + row.workerName} · {localTime(row.createdAt)}</p>
      {row.acceptedAt && <p>평가표 반영 {localTime(row.acceptedAt)} · {row.measure} ({row.dueOn}까지)</p>}
      {row.actionDoneAt && <p>조치 완료 {localTime(row.actionDoneAt)} · {row.publicResult}</p>}
      {row.declineReason && <p>반영하지 않은 사유 · {row.declineReason}</p>}
      {row.status === "still_dangerous" && <p>작업자가 아직 위험하다고 답했어요. 현장을 다시 보고, 평가표의 조치를 「재조치」로 바꿔 주세요.</p>}
      {row.status === "still_dangerous" && row.cycleId && row.cycleId !== cycleId && <p>그 조치는 {cycles.find(c => c.id === row.cycleId)?.cycle_label ?? "다른"} 평가표에 있어요.</p>}
      {row.workerConfirmedAt && <p>작업자 확인 {localTime(row.workerConfirmedAt)}</p>}
      {row.status === "received" && (confirmed ? <p>초안 회차를 열어 평가표에 넣어 주세요.</p> :
        <form className={styles.finishForm} onSubmit={e => save(e, row, "accept")}>
          <label className={styles.field} style={{ flexBasis: "100%" }}>평가표에 넣을 위험<textarea style={{ width: "100%" }} name="hazard" required maxLength={500} rows={2} defaultValue={row.description} /></label>
          <p>이 문장은 평가표와 회의·교육 자료에 그대로 실려요. 사람 이름이 있으면 지워 주세요.</p>
          <label className={styles.field}>조치 내용<input name="measure" required maxLength={1000} /></label>
          <label className={styles.field}>기한<input name="dueOn" required type="date" /></label>
          <button disabled={busy}>평가표에 넣기</button>
        </form>)}
      {row.status === "received" && <details>
        <summary>반영 안 함</summary>
        <form className={styles.finishForm} onSubmit={e => save(e, row, "dismiss")}>
          <label className={styles.field}>작업자에게 보일 사유<input name="reason" required maxLength={500} /></label>
          <button disabled={busy}>반영 안 함으로 남기기</button>
        </form>
      </details>}
      {row.status === "accepted" && (row.cycleId && row.cycleId !== cycleId ? <p>평가표에 넣은 회차에서 조치 결과를 등록하세요.</p> :
        <form className={styles.finishForm} onSubmit={e => save(e, row, "action_done")}>
          <label className={styles.field}>작업자에게 보일 이행 결과<input name="publicResult" required maxLength={500} /></label>
          <button disabled={busy}>조치 완료 등록</button>
        </form>)}
    </article>)}
    </details>
  </section>;
}
