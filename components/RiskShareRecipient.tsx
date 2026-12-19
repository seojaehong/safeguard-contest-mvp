"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { ShareLoopContent } from "@/lib/risk-v0/share-loop";
import styles from "./RiskShare.module.css";

const unavailable = "링크가 만료됐거나 올바르지 않아요. 새 링크를 요청해 주세요.";
const retry = "잠시 뒤에 다시 시도해 주세요.";

export function RiskShareRecipient() {
  const [token, setToken] = useState("");
  useEffect(() => {
    const read = () => setToken(location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return <main className={styles.worker}>
    <div className={styles.brand}><span aria-hidden="true">✓</span> SafeClaw</div>
    <Confirmation key={token} token={token} />
  </main>;
}

function Confirmation({ token }: { token: string }) {
  const [content, setContent] = useState<ShareLoopContent>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  useEffect(() => {
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setError(unavailable);
      return;
    }
    let active = true;
    async function load() {
      const res = await fetch("/api/risk-v0/share", { headers: { "x-share-token": token }, cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 404 ? unavailable : retry);
      const body = await res.json() as { content: ShareLoopContent };
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
      const key = "safeclaw:ack:" + Array.from(new Uint8Array(hash)).join("-");
      if (!active) return;
      setReceipt(key);
      setContent(body.content);
      try { setSaved(localStorage.getItem(key) === "1"); }
      catch { console.warn("Local confirmation receipt unavailable"); }
    }
    void load().catch((e: unknown) => {
      if (active) setError(e instanceof Error && e.message === unavailable ? unavailable : retry);
    });
    return () => { active = false; };
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/risk-v0/share", {
        method: "POST", headers: { "content-type": "application/json", "x-share-token": token },
        body: JSON.stringify({ displayName: form.get("name"), hazardNote: form.get("note"), newOrChanged: form.has("changed") }),
      });
      if (!res.ok) {
        if (res.status === 404) setContent(undefined);
        setError(res.status === 400 ? (await res.json()).errors?.[0]?.message ?? retry : res.status === 404 ? unavailable : retry);
        return;
      }
      setSaved(true);
      try { localStorage.setItem(receipt, "1"); }
      catch { console.warn("Local confirmation receipt could not be saved"); }
    } catch {
      setError(retry);
    } finally {
      setBusy(false);
    }
  }

  if (!content) return <p role="status">{error || "공유 내용을 불러오고 있어요."}</p>;
  if (saved) return <section className={styles.done}><h1>확인됐어요</h1><p>{content.siteName}에 확인 기록을 남겼어요.</p></section>;
  return <>
    <header>
      <p>{content.siteName} · {content.cycleLabel}</p>
      <h1>{content.timing === "before" ? "평가 일정을 확인해 주세요" : "작업 전 꼭 확인해 주세요"}</h1>
    </header>
    {content.timing === "before" ? <section className={styles.item}><strong>실시 일정</strong><p>{content.scheduleText}</p></section>
      : <section aria-label="위험성평가 결과">
        {!content.items.length && <p>등록된 위험요인이 없어요.</p>}
        {content.items.map((item, index) => <article key={index} className={styles.item}>
          <div className={styles.row}><strong>{item.hazard}</strong><span className={styles.level}>위험 수준 · {item.riskLevel}</span></div>
          <p>개선대책 · {item.controls}</p>
          <p>이행 결과 · {item.result}</p>
        </article>)}
      </section>}
    <form onSubmit={submit}>
      <label>이름<input name="name" required autoComplete="name" placeholder="이름을 적어 주세요" /></label>
      <label>이것도 위험해요 <span>(선택)</span><textarea name="note" rows={2} placeholder="위험한 곳이나 작업을 알려 주세요" /></label>
      <label className={styles.check}><input type="checkbox" name="changed" />이번에 새로 왔거나 일이 바뀌었어요</label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} type="submit">{busy ? "보내고 있어요" : "확인했어요"}</button>
    </form>
  </>;
}
