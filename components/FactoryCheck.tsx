"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { FACTORY_CHECK_AREAS, FACTORY_CHECK_SOURCE_URL, type FactoryCheckItem } from "@/lib/factory-check/content";
import { EMPTY_STATE, parseState, periodNotice, summarize, type Answer, type FactoryCheckState } from "@/lib/factory-check/result";
import { LAUNCH_HOME } from "@/lib/launch-home";

import styles from "./FactoryCheck.module.css";

const STORAGE_KEY = "safeclaw:factory-check";
const CHOICES: { value: Answer; label: string }[] = [
  { value: "yes", label: "괜찮아요" },
  { value: "no", label: "고쳐야 해요" },
  { value: "unsure", label: "모르겠어요" },
];

// 저장을 막아 둔 브라우저에서도 점검은 되어야 한다
function storage(action: (store: Storage) => void) {
  try {
    action(window.localStorage);
  } catch {
    // 저장하지 못해도 화면의 답은 그대로 있다
  }
}

function lawText(item: FactoryCheckItem) {
  // 한 문항의 조문은 모두 같은 법령에 있다
  return `${item.laws[0]?.law ?? "산업안전보건기준에 관한 규칙"} ${item.laws.map((law) => `${law.article}(${law.title})`).join(", ")}`;
}

export function FactoryCheck() {
  const [state, setState] = useState<FactoryCheckState>(EMPTY_STATE);
  const [step, setStep] = useState<"pick" | "result" | number>("pick");
  const [today, setToday] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setToday(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date()));
    storage((store) => setState(parseState(store.getItem(STORAGE_KEY))));
  }, []);

  const save = (next: FactoryCheckState) => {
    setState(next);
    storage((store) => store.setItem(STORAGE_KEY, JSON.stringify(next)));
  };
  const go = (next: typeof step) => {
    setStep(next);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  };
  const reset = () => {
    setState(EMPTY_STATE);
    storage((store) => store.removeItem(STORAGE_KEY));
    go("pick");
  };

  const areas = FACTORY_CHECK_AREAS.filter((area) => state.areas.includes(area.id));
  const area = typeof step === "number" ? areas[step] : undefined;

  if (step === "pick") {
    return (
      <section className={styles.wrap}>
        {today ? <p className={styles.notice}>{periodNotice(today)}</p> : null}
        <h2 ref={heading} tabIndex={-1} className={styles.title}>우리 공장에 있는 일을 모두 골라 주세요</h2>
        <ul className={styles.list}>
          {FACTORY_CHECK_AREAS.map((item) => (
            <li key={item.id}>
              <label className={styles.pick}>
                <input
                  type="checkbox"
                  checked={state.areas.includes(item.id)}
                  onChange={(event) =>
                    save({
                      ...state,
                      areas: event.target.checked ? [...state.areas, item.id] : state.areas.filter((id) => id !== item.id),
                    })
                  }
                />
                <span>
                  <strong>{item.label}</strong>
                  <span className={styles.sub}>{item.pick}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className={styles.sub}>기계가 한 대라도 있으면 「멈추고 잠그기」도 골라 주세요.</p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={areas.length === 0} onClick={() => go(0)}>점검 시작</button>
          {Object.keys(state.answers).length > 0 ? <button type="button" className={styles.secondary} onClick={reset}>지난 답 지우기</button> : null}
        </div>
        <p className={styles.sub}>답은 이 브라우저에만 남고 SafeClaw로 보내지 않아요.</p>
        <Source />
      </section>
    );
  }

  if (area && typeof step === "number") {
    const last = step === areas.length - 1;
    return (
      <section className={styles.wrap}>
        <p className={styles.sub}>{step + 1} / {areas.length}</p>
        <h2 ref={heading} tabIndex={-1} className={styles.title}>{area.label}</h2>
        <ol className={styles.list}>
          {area.items.map((item) => (
            <li key={item.id} className={styles.card}>
              <h3 id={`q-${item.id}`} className={styles.question}>{item.question}</h3>
              <p id={`how-${item.id}`} className={styles.text}>{item.how}</p>
              <div role="radiogroup" aria-labelledby={`q-${item.id}`} aria-describedby={`how-${item.id}`} className={styles.choices}>
                {CHOICES.map((choice) => (
                  <label key={choice.value} className={styles.choice}>
                    <input
                      type="radio"
                      name={item.id}
                      value={choice.value}
                      checked={state.answers[item.id] === choice.value}
                      onChange={() => save({ ...state, answers: { ...state.answers, [item.id]: choice.value } })}
                    />
                    {choice.label}
                  </label>
                ))}
              </div>
              <div aria-live="polite">
                {state.answers[item.id] === "no" ? <p className={styles.today}><strong>오늘 할 일</strong> {item.today}</p> : null}
              </div>
            </li>
          ))}
        </ol>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => go(last ? "result" : step + 1)}>{last ? "결과 보기" : "다음"}</button>
          <button type="button" className={styles.secondary} onClick={() => go(step === 0 ? "pick" : step - 1)}>이전</button>
        </div>
      </section>
    );
  }

  const result = summarize(state);
  const headline =
    result.todo.length > 0
      ? `고칠 것이 ${result.todo.length}가지 있어요`
      : result.complete && result.unsure.length === 0
        ? "답한 내용에서는 고칠 것이 없어요"
        : "아직 확인할 것이 남았어요";
  return (
    <section className={styles.wrap}>
      <h2 ref={heading} tabIndex={-1} className={styles.title}>{headline}</h2>
      <p className={styles.text}>
        {result.total}개 중 {result.answered}개에 답했고, {result.yes}개는 괜찮다고 했어요.{today ? ` 점검한 날 ${today}` : ""}
      </p>
      {result.todo.length > 0 ? (
        <ol className={styles.list}>
          {result.todo.map((item) => (
            <li key={item.id} className={styles.card}>
              <h3 className={styles.question}>{item.question}</h3>
              <dl className={styles.detail}>
                <dt>오늘 할 일</dt><dd>{item.today}</dd>
                <dt>제대로 고치기</dt><dd>{item.fix}</dd>
                <dt>남길 기록</dt><dd>{item.proof}</dd>
                <dt>관련 조문</dt><dd>{lawText(item)}</dd>
              </dl>
              <p className={styles.blank}>담당자 ______________ 끝낸 날 ______________</p>
            </li>
          ))}
        </ol>
      ) : null}
      <Remaining title="모르겠다고 답한 것" showHow items={result.unsure} />
      <Remaining title="아직 답하지 않은 것" items={result.unanswered} />
      <div className={styles.actions}>
        {result.answered > 0 ? <button type="button" className={styles.primary} onClick={() => window.print()}>인쇄하기</button> : null}
        <Link prefetch={false} className={styles.secondary} href={LAUNCH_HOME}>위험성평가표 만들기</Link>
        <button type="button" className={styles.secondary} onClick={() => go(0)}>답 고치기</button>
        <button type="button" className={styles.secondary} onClick={reset}>지우고 처음부터</button>
      </div>
      <Source />
    </section>
  );
}

function Remaining({ title, showHow, items }: { title: string; showHow?: boolean; items: FactoryCheckItem[] }) {
  if (items.length === 0) return null;
  return (
    <>
      <h3 className={styles.subtitle}>{title} {items.length}개</h3>
      {showHow ? <p className={styles.sub}>현장에서 이렇게 확인해 보세요.</p> : null}
      <ul className={styles.plain}>
        {items.map((item) => <li key={item.id}>{item.question}{showHow ? <span className={styles.sub}>{item.how}</span> : null}</li>)}
      </ul>
    </>
  );
}

function Source() {
  return (
    <p className={styles.source}>
      <a href={FACTORY_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">노동부 자료</a>를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아니에요. 노동부 자료는 2026년 12월 28일에 나왔어요.
    </p>
  );
}
