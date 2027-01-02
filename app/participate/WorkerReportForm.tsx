"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { REPORT_KINDS, type ReportKind } from "@/lib/risk-v0/report-kinds";
import styles from "./participate.module.css";

type Worksite = { siteName: string; tasks: { key: string; label: string }[] };
type Ticket = { reportId: string; receipt: string; status?: Report["status"] };
type Report = {
  id: string; taskLabel: string; description: string; status: keyof typeof labels; reportKind?: ReportKind;
  publicResult?: string; measure?: string; dueOn?: string; declineReason?: string;
};
const isAnswered = (status?: Report["status"]) => status === "worker_confirmed" || status === "still_dangerous";
const labels = {
  received: "접수했어요", accepted: "평가표에 넣었어요", action_done: "조치 결과가 왔어요",
  worker_confirmed: "확인을 마쳤어요", dismissed: "반영하지 않았어요", still_dangerous: "아직 위험하다고 다시 알렸어요"
};

const questions: Record<ReportKind, string> = {
  hazard: "어떤 위험이 있나요?", near_miss: "어떤 일이 있었나요?", suggestion: "무엇을 바꾸면 좋을까요?"
};

const api = "/api/risk-v0/participate";

class ReportChanged extends Error {
  constructor(message: string, readonly reportId?: string) { super(message); }
}
class SessionRequired extends Error {}

function savedTickets(key: string): Ticket[] {
  // Keep legacy lists readable. New receipts use separate keys so tabs never replace each other's writes.
  const saved = new Map<string, Ticket>();
  const legacy: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (Array.isArray(legacy)) {
    for (const t of legacy) {
      if (typeof t?.reportId === "string" && typeof t.receipt === "string") saved.set(t.reportId, t);
    }
  }
  for (const name of Object.keys(localStorage)) {
    if (!name.startsWith(key + ":")) continue;
    const reportId = name.slice(key.length + 1);
    if (reportId === "pending") continue;
    const receipt = localStorage.getItem(name);
    if (receipt) saved.set(reportId, { reportId, receipt });
  }
  return [...saved.values()];
}

type Attempt = { requestId: string; receipt: string };

/** A report sent without a reply yet. Reopening the page must retry it, not send a second one. */
function savedAttempt(key: string): Attempt | null {
  const saved = JSON.parse(localStorage.getItem(key + ":pending") ?? "null");
  return typeof saved?.requestId === "string" && typeof saved.receipt === "string" ? saved : null;
}

// The session cookie is HttpOnly. linkId names this tab's link in case another tab opened a different one.
async function request<T>(path: string, body?: object, receipt?: string, linkId?: string): Promise<T> {
  const response = await fetch(api + path, {
    method: body ? "POST" : "GET", cache: "no-store", credentials: "same-origin",
    headers: {
      "content-type": "application/json", ...(receipt && { "x-report-receipt": receipt }), ...(linkId && { "x-report-link": linkId })
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (response.status === 401 && data.code === "SESSION_REQUIRED") throw new SessionRequired(data.message);
  if (!response.ok && data.code === "REPORT_CONTENT_CHANGED") throw new ReportChanged(data.message, data.reportId);
  if (!response.ok) throw new Error(data.message || "링크를 확인하거나 잠시 후 다시 시도해 주세요.");
  return data;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "연결을 확인해 주세요.";
}

// The token stays in the URL fragment, which is never sent, and is posted once per session.
export function WorkerReportForm() {
  const [token, setToken] = useState<string>();
  const [cleared, setCleared] = useState(0);
  useEffect(() => {
    const read = () => setToken(window.location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  if (token === undefined) return <main className={styles.page}>
    <header><img src="/brand/Wordmark.svg?v=20270102" alt="safeclaw" width={1394} height={286} /><h1>위험 알리기</h1></header>
    <p role="status">작업 목록을 불러오고 있어요.</p>
  </main>;
  return <LinkedReportForm key={cleared + ":" + token} token={token} onForget={() => setCleared(n => n + 1)} />;
}

function LinkedReportForm({ token, onForget }: { token: string; onForget: () => void }) {
  const key = useRef("");
  const linked = useRef<Promise<string>>(undefined);
  const [site, setSite] = useState<Worksite>();
  const [reports, setReports] = useState<Report[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const tickets = useRef(new Map<string, Ticket>());
  const [partial, setPartial] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [kind, setKind] = useState<ReportKind>("hazard");
  const pending = useRef<Attempt | null>(null);

  function open(renew = false) {
    if (renew || !linked.current) {
      const opening = request<{ linkId: string }>("/session", { token }).then(session => session.linkId);
      linked.current = opening;
      opening.catch(() => { if (linked.current === opening) linked.current = undefined; });
    }
    return linked.current;
  }

  // A session lasts an hour. Renew it once from the token when the server asks.
  async function call<T>(path: string, body?: object, receipt?: string): Promise<T> {
    const linkId = await open();
    try {
      return await request<T>(path, body, receipt, linkId);
    } catch (err) {
      if (!(err instanceof SessionRequired)) throw err;
      return request<T>(path, body, receipt, await open(true));
    }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      if (!token) throw new Error("받은 참여 링크를 다시 눌러 열어 주세요.");
      const current = await call<Worksite>("");
      if (!active) return;
      setSite(current);
      key.current = "safeclaw:report:" + await open();
      for (const ticket of savedTickets(key.current)) tickets.current.set(ticket.reportId, ticket);
      pending.current ??= savedAttempt(key.current);
      // Includes receipts this device could not store. They last until the page closes.
      const saved = [...tickets.current.values()].map(({ reportId, receipt }) => ({ reportId, receipt }));
      let incomplete = false;
      // 100 UUID/receipt pairs fit the public 16 KiB body limit.
      for (let offset = 0; offset < saved.length; offset += 100) {
        const group = saved.slice(offset, offset + 100);
        try {
          const { reports: rows } = group.length === 1
            ? await call<{ reports: Report[] }>("/mine?reportId=" + encodeURIComponent(group[0].reportId), undefined, group[0].receipt)
            : await call<{ reports: Report[] }>("/mine", { tickets: group });
          if (!active) return;
          if (rows.length < group.length) incomplete = true;
          setReports(items => {
            const merged = new Map(items.map(item => [item.id, item]));
            for (const row of rows) {
              const previous = merged.get(row.id);
              merged.set(row.id, previous && isAnswered(previous.status)
                ? { ...previous, ...row, publicResult: row.publicResult || previous.publicResult, status: previous.status }
                : row);
            }
            return [...merged.values()];
          });
        } catch (error) {
          if (!active) return;
          console.warn("Report history batch unavailable", (error as Error).name);
          incomplete = true;
        }
      }
      if (active) setPartial(incomplete);
    }
    setError("");
    void load().catch(err => { if (active) setError(message(err)); });
    return () => { active = false; };
  }, [token, reload]);

  function remember(ticket: Ticket) {
    tickets.current.set(ticket.reportId, ticket);
    try {
      localStorage.setItem(key.current + ":" + ticket.reportId, ticket.receipt);
    } catch {
      setUnsaved(true);
    }
  }

  function settle() {
    try {
      // Another tab may have its own report on the way.
      if (savedAttempt(key.current)?.requestId === pending.current?.requestId) localStorage.removeItem(key.current + ":pending");
    } catch (err) {
      console.warn("Could not clear the sent report", (err as Error).name);
    }
    pending.current = null;
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    setBusy(true);
    setError("");
    try {
      // Keep the same random credential on a retry even if the first reply was lost.
      const attempt = pending.current ??= {
        requestId: crypto.randomUUID(),
        receipt: "pr_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("")
      };
      try {
        localStorage.setItem(key.current + ":pending", JSON.stringify(attempt));
      } catch (err) {
        console.warn("Could not keep the report for a retry", (err as Error).name);
      }
      const ticket = await call<Ticket>("/reports", {
        requestId: attempt.requestId, ...(hidden ? { anonymous: true } : { workerName: input.get("workerName") }), taskKey: input.get("taskKey"),
        reportKind: kind, description: input.get("description")
      }, attempt.receipt);
      remember({ reportId: ticket.reportId, receipt: ticket.receipt });
      form.reset();
      // A retry after a lost reply may find the report already handled. Show what the server holds.
      const status = ticket.status ?? "received";
      setReports(items => [{
        id: ticket.reportId, taskLabel: site?.tasks.find(t => t.key === input.get("taskKey"))?.label ?? "",
        description: String(input.get("description")), status, reportKind: kind
      }, ...items.filter(item => item.id !== ticket.reportId)]);
      setKind("hazard");
      if (status !== "received") setReload(n => n + 1);
      settle();
    } catch (err) {
      setError(message(err));
      if (err instanceof ReportChanged && pending.current) {
        if (err.reportId) remember({ reportId: err.reportId, receipt: pending.current.receipt });
        settle();
      }
    } finally {
      setBusy(false);
    }
  }

  // A shared phone or tablet would show these reports to the next person.
  // Starting over also drops any reply still on its way.
  function forget() {
    try {
      for (const name of Object.keys(localStorage)) if (name === key.current || name.startsWith(key.current + ":")) localStorage.removeItem(name);
    } catch (err) {
      setError("이 기기에서 지우지 못했어요. 브라우저의 방문 기록과 사이트 자료를 지워 주세요.");
      console.warn("Could not forget the reports", (err as Error).name);
      return;
    }
    onForget();
  }

  async function respond(reportId: string, response: "confirmed" | "still_dangerous") {
    const ticket = tickets.current.get(reportId);
    if (busy || !ticket) return;
    setBusy(true);
    setError("");
    try {
      await call("/responses", { reportId, response }, ticket.receipt);
      const status = response === "confirmed" ? "worker_confirmed" : response;
      setReports(items => items.map(r => r.id === reportId ? { ...r, status } : r));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return <main className={styles.page}>
    <header>
      <img src="/brand/Wordmark.svg?v=20270102" alt="safeclaw" width={1394} height={286} />
      {site && <strong>{site.siteName}</strong>}
      <h1>위험 알리기</h1>
    </header>
    {error && <p role="alert">{error}</p>}
    {unsaved && <p role="alert">보냈지만 이 기기에 접수 내역을 저장하지 못했어요. 창을 닫으면 다시 확인하기 어렵습니다.</p>}
    {!site && !error && <p role="status">작업 목록을 불러오고 있어요.</p>}
    {(partial || reports.length > 0) && <section aria-live="polite">
      <h2>내가 보낸 위험</h2>
      {partial && <p role="status">일부 접수 내역을 불러오지 못했어요. 결과를 다시 불러와 주세요.</p>}
      {reports.map(r => <article key={r.id}>
        <strong>{labels[r.status]}</strong>
        <p>{REPORT_KINDS[r.reportKind ?? "hazard"]} · {r.taskLabel} · {r.description}</p>
        {r.measure && <p>조치 계획 · {r.measure} ({r.dueOn}까지)</p>}
        {r.publicResult && <p>조치 결과 · {r.publicResult}</p>}
        {r.declineReason && <p>사유 · {r.declineReason}</p>}
        {r.status === "action_done" && r.publicResult?.trim() && <div className={styles.answers}>
          <button disabled={busy} onClick={() => respond(r.id, "confirmed")}>확인했어요</button>
          <button className={styles.refresh} disabled={busy} onClick={() => respond(r.id, "still_dangerous")}>아직 위험해요</button>
        </div>}
        {r.status === "still_dangerous" && <p>회사가 다시 확인할 수 있게 남겼어요. 급하면 담당자에게 바로 말해 주세요.</p>}
      </article>)}
      <button className={styles.refresh} disabled={busy} onClick={() => setReload(n => n + 1)}>결과 새로고침</button>
    </section>}
    {site && (site.tasks.length ? <form onSubmit={send} autoComplete="off">
      {!hidden && <label>이름<input name="workerName" required maxLength={50} placeholder="본인 이름" /></label>}
      <label className={styles.check}>
        <input type="checkbox" checked={hidden} onChange={e => setHidden(e.currentTarget.checked)} />이름 숨기고 보내기
      </label>
      <p>{hidden ? "이름 없이 보냅니다. 회사 기록에는 익명 참여로 남습니다." : "이름은 회사의 위험성평가 기록에 남습니다."}</p>
      <label>작업<select name="taskKey" required defaultValue="">
        <option value="" disabled>하는 일을 골라 주세요</option>
        {site.tasks.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
      </select></label>
      <label>종류<select name="reportKind" value={kind} onChange={e => setKind(e.currentTarget.value as ReportKind)}>
        {Object.entries(REPORT_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>{questions[kind]}<textarea name="description" rows={3} required maxLength={500} placeholder="예) 하역장 발판이 깨져 있어요" /></label>
      <p>{hidden ? "이름을 숨기려면 설명에도 이름을 적지 마세요" : "설명에는 이름을 쓰지 마세요."}</p>
      <p>보낸 뒤 이 기기에서 같은 링크를 열면 조치 결과를 볼 수 있어요.</p>
      <button type="submit" disabled={busy}>보내기</button>
    </form> : <p>지금은 선택할 작업이 없어요. 회사 담당자에게 알려 주세요.</p>)}
    {site && <section>
      <p>여럿이 쓰는 기기라면 보낸 내역을 다음 사람이 볼 수 있어요. 지우면 이 링크로 보낸 위험의 조치 결과도 다시 볼 수 없어요.</p>
      <button className={styles.refresh} disabled={busy} onClick={forget}>이 기기에서 내역 지우기</button>
    </section>}
  </main>;
}
