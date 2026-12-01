"use client";
// 「처음 만들어요」 — 쓰던 서식이 없는 사업장이 정해진 질문에 답해 평가표 초안을 만든다(음식점부터).
// 위험마다 한 화면에 한 번 묻고, 여러 일에 걸친 위험은 「어느 일에서요?」로 고른다(261201 재홍님 결정).
// 답은 선택지 코드만 서버로 간다. 위험요인·대책 문장은 라이브러리 원문, 위험성 수준은 사람이 정한다.
import { useMemo, useState } from "react";
import { FIRST_TIME_BUSINESSES, FIRST_TIME_JOBS, type FirstTimeBusinessId, type FirstTimeJobId } from "@/lib/risk-v0/first-time/choices";
import { groupQuestions, presenceFromGroupAnswers, type GroupAnswer, type Presence } from "@/lib/risk-v0/first-time/questions";
import styles from "./RiskLedgerWorkspace.module.css";

type Scope = { organizationId: string; siteId: string };
type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>;
type Workplace = { name: string; address: string; headcount: number | null; band: "under5" | "5to49" | "50plus" | "unknown"; restaurant: boolean };
type PreviewRow = { key: string; job: string; group: string; question: string; hazard: string; controlMeasure: string };
type Step = "biz" | "business" | "jobs" | "presence";

const BAND_TEXT: Record<Workplace["band"], string> = {
  under5: "5명 미만",
  "5to49": "5~49명",
  "50plus": "50명 이상",
  unknown: "인원 모름"
};
const PRESENCE_TEXT: Record<Presence, string> = { yes: "있어요", no: "없어요", unknown: "모르겠어요" };
const LOOKUP_FAIL: Record<string, string> = {
  "no-key": "지금은 조회를 쓸 수 없어요. 아래에서 직접 골라 주세요.",
  upstream: "공단 조회가 잠시 안 돼요. 직접 골라 주세요.",
  none: "그 번호로 등록된 사업장을 찾지 못했어요. 직접 골라 주세요.",
  mismatch: "조회 결과가 번호와 맞지 않아요. 직접 골라 주세요."
};

export function RiskFirstTimeFlow({ scope, api, busy, onCreated }: { scope: Scope; api: Api; busy: boolean; onCreated: (cycleId: string, summary: string) => Promise<void> }) {
  const [step, setStep] = useState<Step>("biz");
  const [bizNo, setBizNo] = useState("");
  const [found, setFound] = useState<Workplace[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [business, setBusiness] = useState<FirstTimeBusinessId | null>(null);
  const [jobs, setJobs] = useState<FirstTimeJobId[]>([]);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, GroupAnswer>>({});
  const [qIndex, setQIndex] = useState(0);
  // 「있어요」를 누른 뒤 「어느 일에서요?」를 고르는 중인 묶음
  const [picking, setPicking] = useState<string[] | null>(null);
  // 이미 평가한 회차가 있으면 최초가 아니다 — 정기(기본)·수시를 고른다
  const [earlier, setEarlier] = useState(false);
  const [kind, setKind] = useState<"regular" | "ad_hoc">("regular");
  const [working, setWorking] = useState(false);
  const disabled = busy || working;

  async function guarded(fn: () => Promise<void>) {
    setWorking(true);
    setNote(null);
    try {
      await fn();
    } catch (error) {
      setNote((error as Error)?.message || "처리하지 못했어요. 다시 해 주세요.");
    } finally {
      setWorking(false);
    }
  }

  const lookup = () =>
    guarded(async () => {
      const res = await api<{ ok: boolean; reason?: string; rows?: Workplace[] }>("POST", "workplace", { bizNo });
      if (!res.ok || !res.rows) {
        setFound(null);
        setNote(LOOKUP_FAIL[res.reason ?? ""] ?? LOOKUP_FAIL.upstream);
        return;
      }
      setFound(res.rows);
    });

  const pickWorkplace = (w: Workplace) => {
    setNote(w.restaurant ? null : "공단 업종이 음식점이 아니에요. 지금은 음식점 질문만 있어요 — 음식점이 맞으면 다음에서 골라 주세요.");
    setStep("business");
  };

  const loadPreview = () =>
    guarded(async () => {
      if (!business) return;
      const res = await api<{ rows: PreviewRow[]; hasEarlierCycles?: boolean }>("POST", "first-time-preview", { ...scope, answers: { business, jobs } });
      setRows(res.rows);
      setEarlier(Boolean(res.hasEarlierCycles));
      setAnswers({});
      setQIndex(0);
      setPicking(null);
      setStep("presence");
    });

  const create = () =>
    guarded(async () => {
      if (!business) return;
      const res = await api<{ cycleId: string; cycleLabel: string; rowCount: number; needsCheck: number; excluded: number }>("POST", "first-time", {
        ...scope,
        answers: { business, jobs, presence: presenceFromGroupAnswers(questions, answers) },
        ...(earlier ? { assessmentType: kind } : {})
      });
      const check = res.needsCheck ? ` · 현장에서 확인할 위험 ${res.needsCheck}개` : "";
      await onCreated(res.cycleId, `「${res.cycleLabel}」 초안을 만들었어요 — 위험 ${res.rowCount}개${check}. 위험성 수준과 담당·기한을 채워 주세요.`);
    });

  const questions = useMemo(() => groupQuestions(rows ?? []), [rows]);
  const current = qIndex < questions.length ? questions[qIndex] : null;
  const answered = questions.filter((q) => answers[q.group]).length;

  const answer = (p: Presence) => {
    if (!current) return;
    if (p === "yes" && current.items.length > 1) {
      setPicking(answers[current.group]?.keys ?? current.items.map((i) => i.key));
      return;
    }
    setAnswers((all) => ({ ...all, [current.group]: { presence: p } }));
    setQIndex((i) => i + 1);
  };
  const confirmPick = () => {
    if (!current || !picking) return;
    setAnswers((all) => ({ ...all, [current.group]: { presence: "yes", keys: picking } }));
    setPicking(null);
    setQIndex((i) => i + 1);
  };

  return (
    <section className={styles.block} data-testid="risk-first-time">
      {note ? <p className={styles.notice} role="status">{note}</p> : null}

      {step === "biz" ? (
        <div>
          <h3>사업자등록번호가 있으면 넣어 주세요</h3>
          <p className={styles.muted}>근로복지공단 공개 정보로 업종과 인원을 미리 채워요. 번호는 저장하지 않아요.</p>
          <div className={styles.bar}>
            <label className={styles.field}>
              <span>사업자등록번호</span>
              <input inputMode="numeric" value={bizNo} onChange={(e) => setBizNo(e.target.value)} placeholder="000-00-00000" disabled={disabled} />
            </label>
            <button type="button" onClick={lookup} disabled={disabled || bizNo.replace(/\D/g, "").length !== 10}>조회</button>
            <button type="button" onClick={() => setStep("business")} disabled={disabled}>건너뛰기</button>
          </div>
          {found ? (
            <ul>
              {found.map((w) => (
                <li key={`${w.name}|${w.address}`}>
                  <button type="button" onClick={() => pickWorkplace(w)} disabled={disabled}>
                    {w.name} · {w.address} · 공단 기준 {w.headcount ?? "?"}명({BAND_TEXT[w.band]})
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {found ? <p className={styles.muted}>공단 보험 기준 인원이라 근로기준법 상시근로자 수와 다를 수 있어요.</p> : null}
        </div>
      ) : null}

      {step === "business" ? (
        <div>
          <h3>어떤 음식점인가요?</h3>
          <div className={styles.bar}>
            {FIRST_TIME_BUSINESSES.map((b) => (
              <button key={b.id} type="button" aria-pressed={business === b.id} onClick={() => setBusiness(b.id)} disabled={disabled}>{b.label}</button>
            ))}
          </div>
          <p className={styles.muted}>음식점이 아니면 지금은 「쓰던 서식이 있어요」로 올려 점검받을 수 있어요.</p>
          <div className={styles.bar}>
            <button type="button" onClick={() => setStep("biz")} disabled={disabled}>이전</button>
            <button type="button" onClick={() => setStep("jobs")} disabled={disabled || !business}>다음</button>
          </div>
        </div>
      ) : null}

      {step === "jobs" ? (
        <div>
          <h3>가게에서 하는 일을 모두 골라 주세요</h3>
          <div className={styles.bar}>
            {FIRST_TIME_JOBS.map((j) => (
              <label key={j.id} className={styles.check}>
                <input
                  type="checkbox"
                  checked={jobs.includes(j.id)}
                  onChange={(e) => setJobs((all) => (e.target.checked ? [...all, j.id] : all.filter((x) => x !== j.id)))}
                  disabled={disabled}
                />
                <span>{j.label}</span>
              </label>
            ))}
          </div>
          <p className={styles.muted}>잘 모르겠으면 하나도 고르지 않고 다음을 누르세요 — 일곱 가지 전부로 만들어요.</p>
          <div className={styles.bar}>
            <button type="button" onClick={() => setStep("business")} disabled={disabled}>이전</button>
            <button type="button" onClick={loadPreview} disabled={disabled}>다음</button>
          </div>
        </div>
      ) : null}

      {step === "presence" && rows ? (
        <div>
          <p className={styles.muted} data-testid="first-time-progress">
            질문 {Math.min(qIndex + 1, questions.length)} / {questions.length} · {answered}개 답함
          </p>
          {current && !picking ? (
            <div>
              <h3>우리 가게에 이런 위험이 있나요?</h3>
              <p>{current.text}</p>
              <p className={styles.muted}>이 위험이 나오는 일: {current.items.map((i) => i.job).join(" · ")}</p>
              <div className={styles.bar} role="group" aria-label={current.text}>
                {(Object.keys(PRESENCE_TEXT) as Presence[]).map((p) => (
                  <button key={p} type="button" aria-pressed={answers[current.group]?.presence === p} onClick={() => answer(p)} disabled={disabled}>
                    {PRESENCE_TEXT[p]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {current && picking ? (
            <div>
              <h3>어느 일에서요?</h3>
              <p>{current.text}</p>
              <div className={styles.bar}>
                {current.items.map((i) => (
                  <label key={i.key} className={styles.check}>
                    <input
                      type="checkbox"
                      checked={picking.includes(i.key)}
                      onChange={(e) => setPicking((all) => (all ? (e.target.checked ? [...all, i.key] : all.filter((k) => k !== i.key)) : all))}
                      disabled={disabled}
                    />
                    <span>{i.job}</span>
                  </label>
                ))}
              </div>
              <p className={styles.muted}>하나도 고르지 않으면 모든 일에 있다고 넣어요.</p>
              <div className={styles.bar}>
                <button type="button" onClick={() => setPicking(null)} disabled={disabled}>취소</button>
                <button type="button" onClick={confirmPick} disabled={disabled}>다음</button>
              </div>
            </div>
          ) : null}
          {!current ? (
            <div>
              <h3>질문을 다 봤어요</h3>
              <p className={styles.muted}>답하지 않은 위험은 「모르겠어요」로 넣고, 점검에서 현장 확인할 곳으로 다시 알려 드려요.</p>
            </div>
          ) : null}
          {earlier && !current ? (
            <div>
              <p className={styles.muted}>이 사업장은 전에 위험성평가를 한 적이 있어요. 이번 평가의 종류를 골라 주세요.</p>
              <div className={styles.bar}>
                <button type="button" aria-pressed={kind === "regular"} onClick={() => setKind("regular")} disabled={disabled}>정기 평가</button>
                <button type="button" aria-pressed={kind === "ad_hoc"} onClick={() => setKind("ad_hoc")} disabled={disabled}>수시 평가(작업·설비가 바뀌었을 때)</button>
              </div>
            </div>
          ) : null}
          <div className={styles.bar}>
            <button type="button" onClick={() => (picking ? setPicking(null) : qIndex > 0 ? setQIndex((i) => i - 1) : setStep("jobs"))} disabled={disabled}>이전</button>
            {current ? (
              <button type="button" onClick={() => (earlier ? setQIndex(questions.length) : create())} disabled={disabled || rows.length === 0}>
                남은 질문은 「모르겠어요」로 두고 바로 만들기
              </button>
            ) : (
              <button type="button" onClick={create} disabled={disabled || rows.length === 0} data-testid="first-time-create">평가표 만들기</button>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
