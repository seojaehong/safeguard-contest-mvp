"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./participate.module.css";

type Worksite = { siteName: string; tasks: { key: string; label: string }[] };
type Ticket = { reportId: string; receipt: string };
type Report = {
  id: string; taskLabel: string; description: string; status: keyof typeof labels;
  publicResult?: string; measure?: string; dueOn?: string;
};
const labels = {
  received: "접수했어요", accepted: "평가표에 넣었어요", action_done: "조치 결과가 왔어요",
  worker_confirmed: "확인을 마쳤어요", dismissed: "반영하지 않았어요", still_dangerous: "다시 알렸어요"
};

class ReportChanged extends Error {
  constructor(message: string, readonly reportId?: string) { super(message); }
}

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
    const receipt = localStorage.getItem(name);
    if (receipt) saved.set(reportId, { reportId, receipt });
  }
  return [...saved.values()];
}

async function request<T>(url: string, receipt?: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET", cache: "no-store", credentials: "omit",
    headers: { "content-type": "application/json", ...(receipt && { "x-report-receipt": receipt }) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok && data.code === "REPORT_CONTENT_CHANGED") throw new ReportChanged(data.message, data.reportId);
  if (!response.ok) throw new Error(data.message || "링크를 확인하거나 잠시 후 다시 시도해 주세요.");
  return data;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "연결을 확인해 주세요.";
}

export function WorkerReportForm({ token }: { token: string }) {
  const api = "/api/risk-v0/participate/" + encodeURIComponent(token);
  const key = "safeclaw:report:" + token.slice(0, 16);
  const [site, setSite] = useState<Worksite>();
  const [reports, setReports] = useState<Report[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const tickets = useRef(new Map<string, Ticket>());
  const [partial, setPartial] = useState(false);
  const pending = useRef<{ requestId: string; receipt: string } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const current = await request<Worksite>(api);
      if (!active) return;
      setSite(current);
      const saved = savedTickets(key);
      for (const ticket of saved) tickets.current.set(ticket.reportId, ticket);
      let incomplete = false;
      // 100 UUID/receipt pairs fit the public 16 KiB body limit.
      for (let offset = 0; offset < saved.length; offset += 100) {
        const group = saved.slice(offset, offset + 100);
        try {
          const { reports: rows } = group.length === 1
            ? await request<{ reports: Report[] }>(api + "/mine?reportId=" + encodeURIComponent(group[0].reportId), group[0].receipt)
            : await request<{ reports: Report[] }>(api + "/mine", undefined, { tickets: group });
          if (!active) return;
          if (rows.length < group.length) incomplete = true;
          setReports(items => {
            const merged = new Map(items.map(item => [item.id, item]));
            for (const row of rows) {
              if (merged.get(row.id)?.status !== "worker_confirmed") merged.set(row.id, row);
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
  }, [api, key, reload]);

  function remember(ticket: Ticket) {
    tickets.current.set(ticket.reportId, ticket);
    try {
      localStorage.setItem(key + ":" + ticket.reportId, ticket.receipt);
    } catch {
      setError("보냈지만 이 기기에 접수 내역을 저장하지 못했어요. 창을 닫으면 다시 확인하기 어렵습니다.");
    }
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
        receipt: Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("")
      };
      const ticket = await request<Ticket>(api + "/reports", attempt.receipt, {
        requestId: attempt.requestId, workerName: input.get("workerName"), taskKey: input.get("taskKey"),
        reportKind: "hazard", description: input.get("description")
      });
      remember(ticket);
      form.reset();
      setReports(items => [{
        id: ticket.reportId, taskLabel: site?.tasks.find(t => t.key === input.get("taskKey"))?.label ?? "",
        description: String(input.get("description")), status: "received"
      }, ...items]);
      pending.current = null;
    } catch (err) {
      setError(message(err));
      if (err instanceof ReportChanged && pending.current) {
        if (err.reportId) remember({ reportId: err.reportId, receipt: pending.current.receipt });
        pending.current = null;
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirm(reportId: string) {
    const ticket = tickets.current.get(reportId);
    if (busy || !ticket) return;
    setBusy(true);
    setError("");
    try {
      await request(api + "/responses", ticket.receipt, { reportId, response: "confirmed" });
      setReports(items => items.map(r => r.id === reportId ? { ...r, status: "worker_confirmed" } : r));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return <main className={styles.page}>
    <header>
      <strong>{site?.siteName ?? "SafeClaw"}</strong>
      <h1>위험 알리기</h1>
    </header>
    {error && <p role="alert">{error}</p>}
    {!site && !error && <p role="status">작업 목록을 불러오고 있어요.</p>}
    {(partial || reports.length > 0) && <section aria-live="polite">
      <h2>내가 보낸 위험</h2>
      {partial && <p role="status">일부 접수 내역을 불러오지 못했어요. 결과를 다시 불러와 주세요.</p>}
      {reports.map(r => <article key={r.id}>
        <strong>{labels[r.status]}</strong>
        <p>{r.taskLabel} · {r.description}</p>
        {r.measure && <p>조치 계획 · {r.measure} ({r.dueOn}까지)</p>}
        {r.publicResult && <p>조치 결과 · {r.publicResult}</p>}
        {r.status === "action_done" && <button disabled={busy} onClick={() => confirm(r.id)}>확인했어요</button>}
      </article>)}
      <button className={styles.refresh} disabled={busy} onClick={() => setReload(n => n + 1)}>결과 새로고침</button>
    </section>}
    {site && (site.tasks.length ? <form onSubmit={send} autoComplete="off">
      <label>이름<input name="workerName" required maxLength={50} placeholder="본인 이름" /></label>
      <p>이름은 회사의 위험성평가 기록에 남습니다.</p>
      <label>작업<select name="taskKey" required defaultValue="">
        <option value="" disabled>하는 일을 골라 주세요</option>
        {site.tasks.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
      </select></label>
      <label>종류<select name="reportKind"><option value="hazard">위험요인</option></select></label>
      <label>어떤 위험이 있나요?<textarea name="description" rows={3} required maxLength={500} placeholder="예) 하역장 발판이 깨져 있어요" /></label>
      <p>설명에는 이름을 쓰지 마세요. 보낸 뒤 이 기기에서 같은 링크를 열면 조치 결과를 볼 수 있어요.</p>
      <button type="submit" disabled={busy}>보내기</button>
    </form> : <p>지금은 선택할 작업이 없어요. 회사 담당자에게 알려 주세요.</p>)}
  </main>;
}
