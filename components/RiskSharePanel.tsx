"use client";

import { useState } from "react";
import { ProcessingAgreementCard } from "./ProcessingAgreementCard";
import { ApiError, call, memberSession } from "@/lib/risk-v0/ledger-client";
import { PROCESSING_AGREEMENT_REQUIRED } from "@/lib/processing-agreement";
import type { ShareLoopTiming } from "@/lib/risk-v0/share-loop";
import type { AckRow, ShareLink } from "@/lib/risk-v0/share-loop-store";
import styles from "./RiskShare.module.css";

type Scope = { organizationId: string; siteId: string; cycleId: string };
const time = (iso: string) => new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const timingName = (timing: ShareLoopTiming) => timing === "before" ? "실시 전 일정" : "실시 후 결과";
const href = (link: ShareLink) => location.origin + "/share/risk#" + link.token;

export function RiskSharePanel({ scope, refresh }: { scope: Scope; refresh: () => Promise<unknown> }) {
  const [tab, setTab] = useState<"send" | "acks" | "opinions">();
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [rows, setRows] = useState<AckRow[]>([]);
  const [pending, setPending] = useState<{ token: string; timing: ShareLoopTiming }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setManual("");
    setError("");
    try { await task(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "다시 시도해 주세요."); }
    finally { setBusy(false); }
  }

  function open(next: NonNullable<typeof tab>) {
    setTab(next);
    setRows([]);
    setPending(undefined);
    void run(async () => {
      const data = await call<{ links: ShareLink[] }>("GET", "share-links", undefined, scope);
      setLinks(data.links);
      if (next === "send") return;
      const result = await call<{ acks: AckRow[]; opinions: AckRow[] }>("GET", "share-" + next, undefined, scope);
      setRows(next === "acks" ? result.acks : result.opinions);
      await refresh();
    });
  }

  function create(timing: ShareLoopTiming) {
    setPending(undefined);
    void run(async () => {
      try {
        const { link } = await call<{ link: ShareLink }>("POST", "share-links", { ...scope, timing });
        setLinks(previous => [link, ...previous]);
        setMessage("링크를 만들었어요. 복사해서 근로자에게 보내 주세요.");
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409 && e.code === PROCESSING_AGREEMENT_REQUIRED)) throw e;
        const token = (await memberSession())?.access_token;
        if (!token) throw new ApiError(401, "LOGIN_REQUIRED", "다시 로그인해 주세요.");
        setPending({ token, timing });
      }
    });
  }

  async function copy(link: ShareLink) {
    setManual("");
    try {
      await navigator.clipboard.writeText(href(link));
      setMessage("링크를 복사했어요. 카톡이나 문자에 붙여 넣으세요.");
    } catch {
      setMessage("아래 주소를 길게 눌러 복사해 주세요.");
      setManual(href(link));
    }
  }

  function nominate(id: string) {
    void run(async () => {
      await call("POST", "share-candidates", { ...scope, ackId: id });
      setRows(all => all.map(row => row.id === id ? { ...row, candidate: true } : row));
      setMessage("다음 회차에서 검토할 수 있어요.");
    });
  }

  return <section className={styles.panel} aria-label="근로자와 공유">
    <div className={styles.tabs}>
      {(["send", "acks", "opinions"] as const).map((key, index) =>
        <button key={key} type="button" aria-pressed={tab === key} disabled={busy} onClick={() => open(key)}>
          {["근로자에게 보내기", "확인한 사람", "근로자 의견"][index]}
        </button>)}
    </div>
    {tab === "send" && (pending
      ? <ProcessingAgreementCard token={pending.token} organizationId={scope.organizationId} onAgreed={() => create(pending.timing)} />
      : <>
        <h3>무엇을 보낼까요?</h3>
        <div className={styles.tabs}>
          {(["before", "after"] as const).map(timing =>
            <button key={timing} type="button" disabled={busy} onClick={() => create(timing)}>{timingName(timing)}</button>)}
        </div>
        <p>링크를 가진 사람은 7일 동안 볼 수 있어요. 함께 일하는 분에게만 보내 주세요.</p>
        {links.filter(link => link.status === "active" && Date.parse(link.expiresAt) > Date.now()).map(link =>
          <div className={styles.row} key={link.id}>
            <div><strong>{timingName(link.timing)}</strong><p>{time(link.expiresAt)}까지</p></div>
            <button type="button" onClick={() => void copy(link)}>링크 복사</button>
          </div>)}
      </>)}
    {(tab === "acks" || tab === "opinions") && <>
      {!busy && !error && !rows.length && <p>{tab === "acks" ? "아직 확인한 사람이 없어요." : "아직 받은 의견이 없어요."}</p>}
      {tab === "opinions" && rows.length > 0 && <p>추가한 의견은 다음 회차에서 후보로 검토할 수 있어요.</p>}
      {rows.map(row => {
        const link = links.find(item => row.linkId === item.id);
        return <div className={styles.row} key={row.id}>
          <div>
            <strong>{tab === "opinions" ? row.hazardNote : row.displayName}</strong>
            <p>{tab === "opinions" && row.displayName + " · "}{time(row.ackedAt)}{link && " · " + timingName(link.timing)}</p>
          </div>
          {tab === "opinions" && (row.candidate ? <span>다음 회차 후보</span>
            : <button disabled={busy} type="button" onClick={() => nominate(row.id)}>위험요인으로 추가</button>)}
        </div>;
      })}
    </>}
    {busy && <p role="status">잠시만 기다려 주세요.</p>}
    {message && <p role="status">{message}</p>}
    {manual && <input aria-label="공유 주소" readOnly value={manual} onFocus={event => event.target.select()} />}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function ShareCandidates({ scope, existing, disabled, onAdd }: {
  scope: Scope; existing: (string | undefined)[]; disabled: boolean; onAdd: (hazard: string) => Promise<void>;
}) {
  const [rows, setRows] = useState<{ id: string; hazard: string }[]>();
  const [error, setError] = useState(false);
  async function load() {
    setError(false);
    try {
      const data = await call<{ candidates: typeof rows }>("GET", "share-candidates", undefined, scope);
      setRows(data.candidates);
    } catch { setError(true); }
  }
  return <details className={styles.panel} onToggle={event => { if (event.currentTarget.open) void load(); }}>
    <summary>지난 회차 근로자 의견에서 고르기</summary>
    {error && <p role="alert">의견을 가져오지 못했어요. 다시 열어 주세요.</p>}
    {rows?.length === 0 && <p>지난 회차에서 고른 후보가 없어요.</p>}
    {rows?.map(row => <div key={row.id} className={styles.row}>
      <strong>{row.hazard}</strong>
      {existing.includes(row.hazard) ? <span>평가표에 있어요</span>
        : <button type="button" disabled={disabled} onClick={() => void onAdd(row.hazard)}>이번 평가표에 추가</button>}
    </div>)}
  </details>;
}
